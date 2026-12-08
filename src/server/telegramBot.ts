import crypto from 'node:crypto';
import {
  ETHIOPIAN_CITIES,
  formatEtbCents,
  maskAccountNumber,
  normalizeCbeAccountNumber,
  normalizeEthiopianPhoneToE164,
} from '../shared/ethiopia.ts';
import type { InlineKeyboardButton } from '../types/platform.ts';
export type { InlineKeyboardButton };

export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: {
      id: number;
      is_bot?: boolean;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    chat: {
      id: number;
      type: string;
    };
    text?: string;
  };
  callback_query?: {
    id: string;
    from: {
      id: number;
      first_name?: string;
      username?: string;
    };
    message?: {
      chat: { id: number };
    };
    data?: string;
  };
}

export interface BotReplyPayload {
  chatId: number;
  text: string;
  replyMarkup?: {
    inline_keyboard: InlineKeyboardButton[][];
  };
}

interface BotSessionState {
  step:
    | 'idle'
    | 'awaiting_consent'
    | 'awaiting_full_name'
    | 'awaiting_city'
    | 'awaiting_phone'
    | 'awaiting_cbe'
    | 'registered';
  termsAccepted?: boolean;
  privacyAccepted?: boolean;
  fullName?: string;
  city?: string;
  phoneE164?: string;
  cbeAccountNumber?: string;
  referralCodeUsed?: string;
  participantId?: string;
  telegramUsername?: string;
  balanceCents: number;
  pendingCents: number;
}

const processedUpdates = new Set<number>();
const processedUpdateQueue: number[] = [];
const botSessions = new Map<number, BotSessionState>();

export function verifyWebhookSecretHeader(headerValue: string | undefined): boolean {
  const configuredSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!configuredSecret) {
    // Allow local simulation/unconfigured dev only when secret env var is unset
    return true;
  }
  if (!headerValue) return false;
  const a = Buffer.from(headerValue);
  const b = Buffer.from(configuredSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function recordProcessedUpdate(updateId: number): boolean {
  if (processedUpdates.has(updateId)) {
    return false;
  }
  processedUpdates.add(updateId);
  processedUpdateQueue.push(updateId);
  if (processedUpdateQueue.length > 5000) {
    const oldest = processedUpdateQueue.shift();
    if (oldest !== undefined) processedUpdates.delete(oldest);
  }
  return true;
}

function getOrInitSession(telegramUserId: number, username?: string): BotSessionState {
  const existing = botSessions.get(telegramUserId);
  if (existing) {
    if (username && !existing.telegramUsername) {
      existing.telegramUsername = username;
    }
    return existing;
  }
  const initial: BotSessionState = {
    step: 'idle',
    telegramUsername: username || '',
    balanceCents: 0,
    pendingCents: 0,
  };
  botSessions.set(telegramUserId, initial);
  return initial;
}

function buildMainMenuKeyboard(appUrl: string): InlineKeyboardButton[][] {
  return [
    [
      { text: 'Available Tasks', callback_data: 'cmd:tasks' },
      { text: 'My Wallet', callback_data: 'cmd:wallet' },
    ],
    [
      { text: 'My Profile', callback_data: 'cmd:profile' },
      { text: 'Referrals', callback_data: 'cmd:referral' },
    ],
    [
      { text: 'Open Web Dashboard', url: appUrl },
      { text: 'Support', callback_data: 'cmd:support' },
    ],
  ];
}

export async function verifyTelegramChannelMembership(
  channelUsername: string,
  telegramUserId: string,
): Promise<{
  verified: boolean;
  configured: boolean;
  status: string;
  message: string;
}> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      verified: false,
      configured: false,
      status: 'unconfigured',
      message:
        'TELEGRAM_BOT_TOKEN is not configured on the server. Live getChatMember verification requires a valid bot token with channel admin permissions.',
    };
  }

  const normalizedChat = channelUsername.startsWith('@')
    ? channelUsername
    : `@${channelUsername.replace(/^https?:\/\/t\.me\//i, '')}`;

  const numericUserId = Number(telegramUserId);
  if (!Number.isInteger(numericUserId) || numericUserId <= 0) {
    return {
      verified: false,
      configured: true,
      status: 'invalid_user_id',
      message: 'Telegram User ID must be a valid numeric Telegram ID.',
    };
  }

  const url = new URL(`https://api.telegram.org/bot${botToken}/getChatMember`);
  url.searchParams.set('chat_id', normalizedChat);
  url.searchParams.set('user_id', String(numericUserId));

  try {
    const response = await fetch(url.toString(), { method: 'GET' });
    const data = (await response.json()) as {
      ok: boolean;
      description?: string;
      result?: { status?: string };
    };

    if (!data.ok || !data.result) {
      return {
        verified: false,
        configured: true,
        status: 'api_error',
        message: data.description || 'Telegram API rejected getChatMember request.',
      };
    }

    const memberStatus = data.result.status || 'left';
    const isMember = ['creator', 'administrator', 'member'].includes(memberStatus);
    return {
      verified: isMember,
      configured: true,
      status: memberStatus,
      message: isMember
        ? `Verified active membership (${memberStatus}) in ${normalizedChat}.`
        : `User status in ${normalizedChat} is "${memberStatus}". Please join the channel first.`,
    };
  } catch (err) {
    return {
      verified: false,
      configured: true,
      status: 'network_error',
      message: err instanceof Error ? err.message : 'Failed to reach Telegram Bot API.',
    };
  }
}

export async function sendTelegramReply(reply: BotReplyPayload): Promise<boolean> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) return false;

  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: reply.chatId,
        text: reply.text,
        reply_markup: reply.replyMarkup,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export function processTelegramUpdate(
  update: TelegramUpdate,
  appUrl: string,
): { deduplicated: boolean; replies: BotReplyPayload[]; session?: BotSessionState } {
  if (!recordProcessedUpdate(update.update_id)) {
    return { deduplicated: true, replies: [] };
  }

  const replies: BotReplyPayload[] = [];

  if (update.callback_query) {
    const cb = update.callback_query;
    const userId = cb.from.id;
    const chatId = cb.message?.chat.id ?? userId;
    const session = getOrInitSession(userId, cb.from.username);
    const data = cb.data || '';

    if (data === 'consent:accept') {
      session.termsAccepted = true;
      session.privacyAccepted = true;
      session.step = 'awaiting_full_name';
      replies.push({
        chatId,
        text:
          'Terms & Conditions and Privacy Notice accepted.\n\nStep 1 of 3: Please reply with your full legal name (for example: Abebe Kebede).',
      });
    } else if (data === 'consent:decline') {
      session.step = 'idle';
      replies.push({
        chatId,
        text:
          'Registration cancelled. KenFen-Tech requires acceptance of both Terms and Privacy Notice before creating a permanent participant account. Send /start anytime to begin again.',
      });
    } else if (data.startsWith('city:')) {
      const city = data.slice(5);
      session.city = city;
      session.step = 'awaiting_phone';
      replies.push({
        chatId,
        text:
          `City set to ${city}.\n\nStep 3 of 4: Please send your Ethiopian contact phone number (e.g. +251911234567 or 0911234567). No SMS verification is required.`,
      });
    } else if (data.startsWith('cmd:')) {
      const command = data.slice(4);
      const simulated = handleCommand(`/${command}`, userId, chatId, session, appUrl);
      replies.push(...simulated);
    }

    return { deduplicated: false, replies, session };
  }

  if (update.message?.text && update.message.from) {
    const userId = update.message.from.id;
    const chatId = update.message.chat.id;
    const text = update.message.text.trim();
    const session = getOrInitSession(userId, update.message.from.username);

    // Handle active onboarding steps unless a slash command overrides
    if (!text.startsWith('/') && session.step !== 'idle' && session.step !== 'registered') {
      if (session.step === 'awaiting_full_name') {
        if (text.length < 2 || text.length > 100) {
          replies.push({
            chatId,
            text: 'Please provide a valid full legal name between 2 and 100 characters.',
          });
        } else {
          session.fullName = text;
          session.step = 'awaiting_city';
          replies.push({
            chatId,
            text: `Thank you, ${text}.\n\nStep 2 of 3: Select your city in Ethiopia (or type any Ethiopian city name):`,
            replyMarkup: {
              inline_keyboard: [
                ETHIOPIAN_CITIES.slice(0, 3).map((c) => ({ text: c, callback_data: `city:${c}` })),
                ETHIOPIAN_CITIES.slice(3, 6).map((c) => ({ text: c, callback_data: `city:${c}` })),
              ],
            },
          });
        }
        return { deduplicated: false, replies, session };
      }

      if (session.step === 'awaiting_city') {
        session.city = text.slice(0, 60);
        session.step = 'awaiting_phone';
        replies.push({
          chatId,
          text:
            `City set to ${session.city}.\n\nStep 3 of 4: Please enter your Ethiopian contact phone number (e.g. +251911234567 or 0911234567). No verification needed.`,
        });
        return { deduplicated: false, replies, session };
      }

      if (session.step === 'awaiting_phone') {
        const e164 = normalizeEthiopianPhoneToE164(text);
        if (!e164) {
          replies.push({
            chatId,
            text: 'Invalid Ethiopian phone number. Please enter a number starting with +2519, +2517, 09, or 07.',
          });
          return { deduplicated: false, replies, session };
        }
        session.phoneE164 = e164;
        session.step = 'awaiting_cbe';
        replies.push({
          chatId,
          text:
            `Contact phone saved (${e164}).\n\nStep 4 of 4: Please enter your Commercial Bank of Ethiopia (CBE) account number (10 to 16 digits, e.g. 1000123456789).`,
        });
        return { deduplicated: false, replies, session };
      }

      if (session.step === 'awaiting_cbe') {
        const cbeAccount = normalizeCbeAccountNumber(text);
        if (!cbeAccount) {
          replies.push({
            chatId,
            text: 'Invalid CBE account number. Please enter 10 to 16 digits (for example: 1000123456789).',
          });
          return { deduplicated: false, replies, session };
        }
        session.cbeAccountNumber = cbeAccount;
        session.participantId = `KF-ET-${String(userId).slice(-6).padStart(6, '0')}`;
        session.step = 'registered';
        replies.push({
          chatId,
          text:
            `Permanent KenFen-Tech Profile Created!\n\n` +
            `Participant ID: ${session.participantId}\n` +
            `Name: ${session.fullName}\n` +
            `City: ${session.city}\n` +
            `Phone: ${session.phoneE164}\n` +
            `CBE Account: ${maskAccountNumber(cbeAccount)}\n\n` +
            `Sign in to the KenFen-Tech Web Portal to share your device Location, complete your camera face/ear/profile photo check, browse ETB tasks, and track withdrawals.`,
          replyMarkup: { inline_keyboard: buildMainMenuKeyboard(appUrl) },
        });
        return { deduplicated: false, replies, session };
      }
    }

    const commandReplies = handleCommand(text, userId, chatId, session, appUrl);
    replies.push(...commandReplies);
    return { deduplicated: false, replies, session };
  }

  return { deduplicated: false, replies };
}

function handleCommand(
  rawText: string,
  userId: number,
  chatId: number,
  session: BotSessionState,
  appUrl: string,
): BotReplyPayload[] {
  const [rawCmd, arg] = rawText.split(/\s+/);
  const cmd = rawCmd.toLowerCase();

  switch (cmd) {
    case '/start': {
      if (arg) session.referralCodeUsed = arg.trim();
      if (session.step === 'registered') {
        return [
          {
            chatId,
            text:
              `Welcome back to KenFen-Tech, ${session.fullName} (${session.participantId}).\n` +
              `Choose an action below:`,
            replyMarkup: { inline_keyboard: buildMainMenuKeyboard(appUrl) },
          },
        ];
      }
      if (session.step !== 'idle') {
        return [
          {
            chatId,
            text: `Resuming your KenFen-Tech registration (current step: ${session.step.replace('_', ' ')}).`,
          },
        ];
      }
      session.step = 'awaiting_consent';
      return [
        {
          chatId,
          text:
            `Welcome to KenFen-Tech Rewards & Community Platform!\n\n` +
            `KenFen-Tech connects Ethiopia's tech community with verified promotional challenges and real Ethiopian Birr (ETB) rewards.\n\n` +
            `Before registering your permanent participant account:\n` +
            `1. Terms & Conditions (v2026.1): One permanent profile per person; fraudulent proofs or self-referrals forfeit rewards.\n` +
            `2. Privacy Notice (v2026.1): Your CBE payout account, location, verification photos, and consent history are stored privately and never exposed in public analytics.\n\n` +
            `Do you accept both the Terms & Conditions and Privacy Notice?`,
          replyMarkup: {
            inline_keyboard: [
              [
                { text: 'I Accept Terms & Privacy', callback_data: 'consent:accept' },
                { text: 'Decline', callback_data: 'consent:decline' },
              ],
            ],
          },
        },
      ];
    }

    case '/help':
      return [
        {
          chatId,
          text:
            `KenFen-Tech Bot Commands:\n` +
            `/start - Begin or resume permanent registration\n` +
            `/profile - View your permanent participant profile\n` +
            `/tasks - Browse active ETB promotional tasks\n` +
            `/wallet - Check available & pending ETB balances\n` +
            `/withdraw - Request Telebirr or CBE Birr payout\n` +
            `/history - View recent task & payout activity\n` +
            `/referral - Get your personal referral link\n` +
            `/support - Contact KenFen-Tech support`,
          replyMarkup: { inline_keyboard: buildMainMenuKeyboard(appUrl) },
        },
      ];

    case '/profile':
      if (session.step !== 'registered') {
        return [{ chatId, text: 'You have not completed registration yet. Send /start to register.' }];
      }
      return [
        {
          chatId,
          text:
            `Permanent Profile\n` +
            `ID: ${session.participantId}\n` +
            `Name: ${session.fullName}\n` +
            `City: ${session.city}\n` +
            `Phone: ${session.phoneE164 || 'Not set'}\n` +
            `CBE Account: ${session.cbeAccountNumber ? maskAccountNumber(session.cbeAccountNumber) : 'Not set'}`,
          replyMarkup: { inline_keyboard: buildMainMenuKeyboard(appUrl) },
        },
      ];

    case '/tasks':
      return [
        {
          chatId,
          text:
            `Active KenFen-Tech Challenges & Tasks\n\n` +
            `Open the Participant Web Dashboard to filter tasks by category, run live Telegram channel verification, and submit proof securely.`,
          replyMarkup: {
            inline_keyboard: [[{ text: 'Open Tasks in Web Portal', url: appUrl }]],
          },
        },
      ];

    case '/wallet':
      return [
        {
          chatId,
          text:
            `KenFen-Tech Wallet Summary\n` +
            `Available Balance: ${formatEtbCents(session.balanceCents)}\n` +
            `Pending Rewards: ${formatEtbCents(session.pendingCents)}\n\n` +
            `All ledger credits and Telebirr / CBE Birr withdrawals are synchronized in the Web Portal.`,
          replyMarkup: {
            inline_keyboard: [[{ text: 'Open Wallet & Withdraw', url: appUrl }]],
          },
        },
      ];

    case '/withdraw':
      return [
        {
          chatId,
          text:
            `Withdrawals (Telebirr & CBE Birr)\n\n` +
            `To protect your financial security, withdrawal requests are linked to your CBE account and submitted inside the authenticated Web Portal.`,
          replyMarkup: {
            inline_keyboard: [[{ text: 'Request Withdrawal', url: appUrl }]],
          },
        },
      ];

    case '/history':
      return [
        {
          chatId,
          text: `View your complete immutable task and transaction history in the Participant Portal:`,
          replyMarkup: {
            inline_keyboard: [[{ text: 'View History', url: appUrl }]],
          },
        },
      ];

    case '/referral': {
      const botUser = process.env.TELEGRAM_BOT_USERNAME || 'KenFenTechBot';
      const code = session.participantId ? session.participantId.replace('KF-ET-', 'KF') : `KF${String(userId).slice(-6)}`;
      return [
        {
          chatId,
          text:
            `Your KenFen-Tech Referral Link:\n` +
            `https://t.me/${botUser}?start=${code}\n\n` +
            `Share with friends in Ethiopia. Rewards are credited once referred participants register their permanent profile and complete qualifying tasks.`,
        },
      ];
    }

    case '/support':
      return [
        {
          chatId,
          text:
            `KenFen-Tech Support\n\n` +
            `Open a support ticket or appeal a rejected submission directly from the Support tab in the Web Portal.`,
          replyMarkup: {
            inline_keyboard: [[{ text: 'Open Support Center', url: appUrl }]],
          },
        },
      ];

    default:
      return [
        {
          chatId,
          text: 'Unrecognized command. Send /help to view available participant commands.',
        },
      ];
  }
}

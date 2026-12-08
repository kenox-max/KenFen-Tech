import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json' with { type: 'json' };
import {
  getSmsGatewayStatus,
  requestPhoneVerificationChallenge,
  verifyPhoneChallenge,
} from './src/server/phoneVerification.ts';
import {
  processTelegramUpdate,
  sendTelegramReply,
  TelegramUpdate,
  verifyTelegramChannelMembership,
  verifyWebhookSecretHeader,
} from './src/server/telegramBot.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

if (!getApps().length) {
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

const adminAuth = getAuth();

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip || 'unknown'}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || bucket.resetAt < now) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({ error: 'Rate limit exceeded. Please wait before retrying.' });
    }
    bucket.count += 1;
    return next();
  };
}

async function requireAuth(req: AuthRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing bearer token.' });
  }
  const token = authHeader.slice(7).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    return next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized: Invalid or expired Firebase token.' });
  }
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;
  const appUrl = process.env.APP_URL || `http://localhost:${PORT}`;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '256kb' }));

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Health check endpoint
  app.get('/api/health', (_req, res) => {
    const smsStatus = getSmsGatewayStatus();
    res.json({
      status: 'ok',
      service: 'kenfen-tech-platform',
      timestamp: new Date().toISOString(),
      telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      smsMode: smsStatus.mode,
    });
  });

  // Bot & integration configuration status (never leaks secret values)
  app.get('/api/telegram/status', (_req, res) => {
    const smsStatus = getSmsGatewayStatus();
    res.json({
      botConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      webhookSecretConfigured: Boolean(process.env.TELEGRAM_WEBHOOK_SECRET?.trim()),
      botUsername: process.env.TELEGRAM_BOT_USERNAME || 'KenFenTechBot',
      smsMode: smsStatus.mode,
      smsProductionConfigured: smsStatus.productionConfigured,
      webhookEndpoint: `${appUrl}/api/telegram/webhook`,
    });
  });

  // Telegram Webhook Endpoint (validates secret token header & processes idempotently)
  app.post('/api/telegram/webhook', rateLimit(120, 60_000), async (req, res) => {
    const secretHeader = req.header('X-Telegram-Bot-Api-Secret-Token');
    if (!verifyWebhookSecretHeader(secretHeader)) {
      return res.status(403).json({ error: 'Forbidden: Invalid Telegram webhook secret.' });
    }

    const update = req.body as TelegramUpdate;
    if (!update || typeof update.update_id !== 'number') {
      return res.status(400).json({ error: 'Invalid Telegram update payload.' });
    }

    const result = processTelegramUpdate(update, appUrl);
    if (!result.deduplicated) {
      for (const reply of result.replies) {
        await sendTelegramReply(reply);
      }
    }

    return res.json({
      ok: true,
      deduplicated: result.deduplicated,
      repliesSent: result.replies.length,
    });
  });

  // Authenticated Bot Simulator endpoint for testing /start, /tasks, /wallet, etc.
  app.post('/api/telegram/simulate', rateLimit(60, 60_000), requireAuth, (req: AuthRequest, res) => {
    const { text, callbackData, telegramUserId } = req.body as {
      text?: string;
      callbackData?: string;
      telegramUserId?: number;
    };

    const numericId = Number(telegramUserId) || 900100200;
    const updateId = Math.floor(Date.now() * 10 + Math.random() * 10);

    const update: TelegramUpdate = callbackData
      ? {
          update_id: updateId,
          callback_query: {
            id: `sim_${updateId}`,
            from: {
              id: numericId,
              first_name: req.user?.name || 'Participant',
              username: req.user?.email?.split('@')[0] || 'participant',
            },
            message: { chat: { id: numericId } },
            data: callbackData,
          },
        }
      : {
          update_id: updateId,
          message: {
            message_id: updateId,
            from: {
              id: numericId,
              first_name: req.user?.name || 'Participant',
              username: req.user?.email?.split('@')[0] || 'participant',
            },
            chat: { id: numericId, type: 'private' },
            text: (text || '/start').slice(0, 300),
          },
        };

    const result = processTelegramUpdate(update, appUrl);
    return res.json({
      ok: true,
      replies: result.replies,
      session: result.session,
    });
  });

  // Authenticated Telegram Channel Membership Verification (getChatMember)
  app.post('/api/telegram/verify-membership', rateLimit(30, 60_000), requireAuth, async (req: AuthRequest, res) => {
    const { channelUsername, telegramUserId } = req.body as {
      channelUsername?: string;
      telegramUserId?: string;
    };
    if (!channelUsername || !telegramUserId) {
      return res.status(400).json({ error: 'channelUsername and telegramUserId are required.' });
    }
    const result = await verifyTelegramChannelMembership(channelUsername, telegramUserId);
    return res.json(result);
  });

  // Authenticated Ethiopian E.164 Phone OTP Request
  app.post('/api/verification/phone/request', rateLimit(10, 60_000), requireAuth, async (req: AuthRequest, res) => {
    const { phone } = req.body as { phone?: string };
    const result = await requestPhoneVerificationChallenge(req.user!.uid, phone || '');
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.json(result);
  });

  // Authenticated Ethiopian E.164 Phone OTP Confirm
  app.post('/api/verification/phone/confirm', rateLimit(15, 60_000), requireAuth, (req: AuthRequest, res) => {
    const { challengeToken, code } = req.body as { challengeToken?: string; code?: string };
    const result = verifyPhoneChallenge(req.user!.uid, challengeToken || '', code || '');
    if (!result.ok) {
      return res.status(400).json(result);
    }
    return res.json(result);
  });

  // Vite middleware in development, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KenFen-Tech server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();

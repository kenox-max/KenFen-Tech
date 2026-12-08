import React, { useEffect, useState } from 'react';
import { User } from 'firebase/auth';
import { Bot, Send } from 'lucide-react';
import type { InlineKeyboardButton } from '../types/platform.ts';

interface BotMessage {
  id: string;
  sender: 'user' | 'bot';
  text: string;
  keyboard?: InlineKeyboardButton[][];
}

interface BotStatus {
  botConfigured: boolean;
  webhookSecretConfigured: boolean;
  botUsername: string;
  smsMode: string;
  webhookEndpoint: string;
}

export function TelegramBotSimulator({
  user,
  defaultTelegramId,
}: {
  user: User;
  defaultTelegramId?: string;
}) {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [messages, setMessages] = useState<BotMessage[]>([
    {
      id: 'init',
      sender: 'bot',
      text: 'KenFen-Tech Telegram Bot Interactive Console ready. Click /start or type any command (/help, /profile, /tasks, /wallet, /withdraw, /referral, /support).',
    },
  ]);
  const [input, setInput] = useState('/start');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    fetch('/api/telegram/status')
      .then((r) => r.json())
      .then((d) => setStatus(d as BotStatus))
      .catch(() => {});
  }, []);

  async function sendToBot(payload: { text?: string; callbackData?: string }) {
    setSending(true);
    const userLabel = payload.callbackData ? `[Button: ${payload.callbackData}]` : payload.text || '/start';
    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, sender: 'user', text: userLabel },
    ]);

    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/telegram/simulate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...payload,
          telegramUserId: Number(defaultTelegramId) || 900100200,
        }),
      });
      const data = await res.json();
      if (data.replies && Array.isArray(data.replies)) {
        const botMsgs: BotMessage[] = data.replies.map(
          (r: { text: string; replyMarkup?: { inline_keyboard: InlineKeyboardButton[][] } }, i: number) => ({
            id: `b_${Date.now()}_${i}`,
            sender: 'bot',
            text: r.text,
            keyboard: r.replyMarkup?.inline_keyboard,
          }),
        );
        setMessages((prev) => [...prev, ...botMsgs]);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `err_${Date.now()}`, sender: 'bot', text: 'Failed to reach /api/telegram/simulate endpoint.' },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!input.trim() || sending) return;
    const text = input.trim();
    setInput('');
    void sendToBot({ text });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[560px]">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Bot className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                @{status?.botUsername || 'KenFenTechBot'} · Live Webhook Simulator
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Executes directly against the Express bot state machine and inline keyboard router.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {['/start', '/tasks', '/wallet', '/referral', '/help'].map((cmd) => (
              <button
                key={cmd}
                type="button"
                onClick={() => void sendToBot({ text: cmd })}
                className="px-2.5 py-1 text-xs font-mono rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {cmd}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50 dark:bg-slate-950">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex flex-col ${m.sender === 'user' ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-lg rounded-lg px-4 py-3 text-sm whitespace-pre-wrap ${
                  m.sender === 'user'
                    ? 'bg-emerald-600 text-white'
                    : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200'
                }`}
              >
                {m.text}
              </div>
              {m.keyboard && (
                <div className="mt-2 space-y-1.5 max-w-lg w-full">
                  {m.keyboard.map((row, ri) => (
                    <div key={ri} className="flex flex-wrap gap-1.5">
                      {row.map((btn, bi) =>
                        btn.callback_data ? (
                          <button
                            key={bi}
                            type="button"
                            onClick={() => void sendToBot({ callbackData: btn.callback_data })}
                            className="px-3 py-1.5 text-xs font-medium rounded-md border border-emerald-600/30 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors"
                          >
                            {btn.text}
                          </button>
                        ) : (
                          <span
                            key={bi}
                            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400"
                          >
                            {btn.text} (Web Link)
                          </span>
                        ),
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Send message or command (e.g. /start, /wallet, Abebe Kebede)..."
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={sending}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            <span>Send</span>
          </button>
        </form>
      </div>

      <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Telegram Webhook &amp; Gateway Status
        </h3>
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">Bot Token Configured</span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {status?.botConfigured ? 'Configured' : 'Not Configured'}
            </span>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">Webhook Secret Header</span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {status?.webhookSecretConfigured ? 'Enforced' : 'Dev Open'}
            </span>
          </div>
          <div className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-slate-500 dark:text-slate-400">SMS Gateway Mode</span>
            <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
              {status?.smsMode || 'development_otp'}
            </span>
          </div>
          <div className="space-y-1 pt-1">
            <span className="text-slate-500 dark:text-slate-400">Webhook Endpoint</span>
            <p className="font-mono text-[11px] break-all p-2 rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
              {status?.webhookEndpoint || '/api/telegram/webhook'}
            </p>
          </div>
          <p className="text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
            To connect a live Telegram bot, configure <span className="font-mono">TELEGRAM_BOT_TOKEN</span> and <span className="font-mono">TELEGRAM_WEBHOOK_SECRET</span> in Secrets and register the webhook URL via Bot API <span className="font-mono">setWebhook</span>.
          </p>
        </div>
      </div>
    </div>
  );
}

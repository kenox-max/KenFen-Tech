# API Reference — KenFen-Tech Backend (`server.ts`)

All authenticated routes require `Authorization: Bearer <Firebase_ID_Token>` verified via `firebase-admin/auth`.

## Endpoints

### `GET /api/health`
Public health check returning `{ status: "ok", service, timestamp, telegramConfigured, smsMode }`.

### `GET /api/telegram/status`
Returns non-secret integration readiness (`botConfigured`, `webhookSecretConfigured`, `botUsername`, `smsMode`, `webhookEndpoint`).

### `POST /api/telegram/webhook`
Public Telegram Bot API webhook receiver.
- Validates `X-Telegram-Bot-Api-Secret-Token` using constant-time comparison when `TELEGRAM_WEBHOOK_SECRET` is set.
- Deduplicates `update_id` values idempotently.
- Processes `/start`, `/help`, `/profile`, `/tasks`, `/wallet`, `/withdraw`, `/history`, `/referral`, `/support`, and inline keyboard callbacks.

### `POST /api/telegram/simulate` (Authenticated)
Executes a simulated Telegram message or callback query against the real bot state machine for interactive testing in the web portal.

### `POST /api/telegram/verify-membership` (Authenticated)
Body: `{ "channelUsername": "@KenFenTech", "telegramUserId": "512904321" }`
- Calls Telegram `getChatMember` when `TELEGRAM_BOT_TOKEN` is configured.
- Returns `{ verified, configured, status, message }`.

### `POST /api/verification/phone/request` (Authenticated)
Body: `{ "phone": "+251911234567" }`
- Normalizes Ethiopian mobile number to E.164 (`+2519...` or `+2517...`).
- Issues an HMAC-SHA256 signed 6-digit challenge (10-minute TTL). In `development` mode, returns `smsSent: false` and `devCode`.

### `POST /api/verification/phone/confirm` (Authenticated)
Body: `{ "challengeToken": "...", "code": "123456" }`
- Verifies signature, UID binding, expiration, and single-use nonce before marking phone verified.

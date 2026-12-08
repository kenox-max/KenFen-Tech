# Deployment Guide — KenFen-Tech Platform

## 1. Environment Variables
Configure the following variables in your hosting provider's Secrets / Environment panel (never commit secrets to git):

- `APP_URL`: Public HTTPS URL of the deployed service.
- `TELEGRAM_BOT_TOKEN`: Token from `@BotFather` (required for live Telegram replies and `getChatMember` channel checks).
- `TELEGRAM_BOT_USERNAME`: Your bot handle without `@` (e.g. `KenFenTechBot`).
- `TELEGRAM_WEBHOOK_SECRET`: Random 32+ character string sent by Telegram in `X-Telegram-Bot-Api-Secret-Token`.
- `SMS_PROVIDER`: `development` (default) or a configured paid SMS provider.
- `SMS_PROVIDER_API_KEY`: API key for production SMS delivery.
- `OTP_SIGNING_SECRET`: Random 32+ character secret for signing stateless OTP challenges.

## 2. Build & Start Commands
- Build frontend bundle: `npm run build`
- Start full-stack server (Express + static `dist/`): `npm start`
- Health check endpoint: `GET /api/health`

## 3. Configuring the Telegram Webhook
Once deployed over HTTPS, register your webhook with Telegram:
```bash
curl -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://YOUR_DEPLOYED_DOMAIN/api/telegram/webhook",
    "secret_token": "YOUR_TELEGRAM_WEBHOOK_SECRET",
    "allowed_updates": ["message", "callback_query"]
  }'
```
Ensure the bot is added as an **Administrator** (with read access) in any Telegram channel where you want `getChatMember` verification to work.

## 4. Free-Tier Limitations & Backups
- Free-tier cloud web instances may sleep after periods of inactivity, introducing a cold-start delay on the first Telegram webhook or web request.
- Free-tier Firestore quotas reset daily at midnight Pacific (50k read units, 40k write units). Use bounded queries (`limit`) and schedule periodic Firestore exports via `gcloud firestore export` when upgrading to Blaze.

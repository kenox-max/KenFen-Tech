# KenFen-Tech Reward & Community Management Platform

A production-oriented promotional task, Ethiopian Birr (ETB) reward ledger, Telegram bot workflow, Community CRM, anti-fraud, and analytics platform built for **KenFen-Tech** (Ethiopia).

## Architecture Overview

- **Frontend (`src/`)**: React 19 + TypeScript + Tailwind CSS v4 (Dual Light/Dark mode, English + Amharic key labels, tabular numerals).
  - **Participant Portal**: Permanent onboarding wizard, task & challenge browser, live Telegram channel membership checks, Telebirr / CBE Birr withdrawal requests, immutable transaction ledger, referral deep-link tracking, notifications, and support tickets.
  - **Admin Console**: Role-based console (`super_admin`, `task_reviewer`, `payment_manager`, `community_manager`) with real-time KPIs, Participant Management CRM, Community Analytics & privacy-safe CSV export, Campaign & Task lifecycle management, Submission Review Queue, Manual Payout disbursement tracking, Explainable Anti-Fraud Review Queue, and Immutable Admin Audit Logs.
- **Backend (`server.ts`, `src/server/`)**: Express + TypeScript server verifying Firebase ID tokens (`firebase-admin/auth`), serving the Vite SPA, and hosting:
  - Telegram Bot webhook (`/api/telegram/webhook`) with `X-Telegram-Bot-Api-Secret-Token` validation, idempotent `update_id` deduplication, and interactive simulator (`/api/telegram/simulate`).
  - Live Telegram `getChatMember` membership check (`/api/telegram/verify-membership`).
  - Honest Ethiopian E.164 phone verification gateway (`/api/verification/phone/request` & `/confirm`) with documented Development OTP Mode when no paid SMS provider key is configured.
- **Database & Security (`firebase-blueprint.json`, `firestore.rules`)**: Firebase Auth + Firestore with hardened Eight-Pillars security rules, isolated PII subcollections (`/participants/{uid}/private/contact`), integer-cents financial arithmetic, atomic Firestore transactions, and immutable audit/ledger logs.

## Quickstart (Local Development)

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and review optional settings:
   - Leave `SMS_PROVIDER=development` unless you have a paid SMS gateway configured.
   - Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` when connecting a live Telegram bot.
3. Run the full-stack development server on port `3000`:
   ```bash
   npm run dev
   ```
4. Run automated tests, TypeScript check, and Firestore rules lint:
   ```bash
   npm test
   npm run lint
   npm run lint:rules
   ```

## Honesty & Free-Tier Disclosures

- **Phone Verification**: When `SMS_PROVIDER_API_KEY` is unconfigured, the server explicitly runs in **Development Verification Mode**, displays the HMAC challenge code in the response/UI, and informs the user that no real SMS was sent. Production SMS delivery stays disabled until a real SMS provider adapter is configured.
- **Manual Payouts**: Telebirr and CBE Birr disbursements are processed manually by Finance staff (`Payment Manager`), who record the real payment reference and actual payment date. The system never claims automated mobile-money settlement.
- **External Social Verification**: Only Telegram channel/group membership supports live API verification (`getChatMember`). External platforms (LinkedIn, X, TikTok, etc.) use manual proof review with explainable anti-fraud checks.

## Documentation

- [Deployment Guide](docs/DEPLOYMENT.md)
- [API Reference](docs/API.md)
- [Security Architecture](docs/SECURITY.md)
- [Security Specification](security_spec.md)

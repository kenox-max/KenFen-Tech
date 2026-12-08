# Security Architecture — KenFen-Tech Platform

1. **Authentication & RBAC**:
   - Users authenticate via Firebase Auth (`email_verified == true` enforced in `firestore.rules`).
   - Public admin self-registration is impossible. Admin privileges are verified against `/admins/{uid}` (`status == 'active'`) or the bootstrapped Super Admin email.
   - Granular roles (`super_admin`, `task_reviewer`, `payment_manager`, `community_manager`) restrict operational mutations.

2. **PII Isolation**:
   - Raw E.164 phone numbers, email addresses, consent timestamps, and internal moderation notes are isolated in `/participants/{uid}/private/contact`, accessible only to the owner, Super Admin, or Payment Manager.
   - CSV analytics exports explicitly strip phone numbers and emails.

3. **Financial Ledger Integrity**:
   - All monetary values use integer ETB cents (`amountCents`)—no floating-point arithmetic.
   - Participants cannot mutate their own `availableBalanceCents`, `pendingBalanceCents`, `lifetimeEarningsCents`, or `riskScore`.
   - Submission approvals and withdrawal payouts run inside atomic Firestore `runTransaction` blocks with status-gate locking to prevent duplicate credits or negative balances.
   - `/walletTransactions` and `/adminAuditLogs` are strictly append-only (`allow update, delete: if false`).

4. **Anti-Fraud & Human Review**:
   - Explainable 0–100 risk scores monitor duplicate proof hashes, rapid bursts, repeated rejections, and referral spikes.
   - Risk scores never automatically ban accounts permanently; human review is required.

5. **Transport, Rate Limiting & Webhook Hardening**:
   - Express endpoints enforce sliding-window rate limits, `X-Content-Type-Options: nosniff`, and constant-time secret comparison for Telegram webhook headers and OTP hashes.

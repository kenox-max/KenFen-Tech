# KenFen-Tech Firestore Security Specification

## 1. Data Invariants
1. **Identity Isolation**: A participant document `/participants/{uid}` can only be created when `request.auth.uid == uid` and `request.auth.token.email_verified == true`. Initial financial balances (`availableBalanceCents`, `pendingBalanceCents`, `lifetimeEarningsCents`) and `riskScore` must equal `0`, and `accountStatus` must equal `'active'`.
2. **Wallet Integrity**: Participants can NEVER modify `availableBalanceCents`, `pendingBalanceCents`, `lifetimeEarningsCents`, `riskScore`, `riskLevel`, `participantId`, or `tasksCompletedCount` on their own profile. Only authorized admins (`super_admin`, `task_reviewer` for rewards, `payment_manager` for payouts) may mutate financial fields, and `walletTransactions` records are strictly immutable (`allow update, delete: if false`).
3. **PII & Photo Vault Isolation**: Full CBE bank account numbers, tracked GPS coordinates, email addresses, consent timestamps, and internal moderation notes live exclusively in `/participants/{uid}/private/contact`, readable only by the owner (`uid == request.auth.uid`), Super Admins, or Payment Managers. Captured multi-angle camera verification photos (front face, left ear, right ear, and portrait) live in `/participants/{uid}/private/photos`, readable only by the owner and authorized active KenFen-Tech staff admins.
4. **Submission Integrity & Terminal State Locking**: Participants can only create submissions with `status == 'pending'`, `rewardCents` matching the parent task's `rewardCents` via `get()`, and `reviewedByUid == ''`. Once a submission reaches `'approved'`, non-admin updates are blocked and even admin re-approvals are prevented by transaction idempotency checks.
5. **Immutable Audit Trail**: `/adminAuditLogs/{logId}` records can only be created by verified active admins with `actorUid == request.auth.uid` and `createdAt == request.time`, and can never be updated or deleted.
6. **Self-Referral & Duplicate Prevention**: Referrals enforce `referrerUid != referredUid`, and `/telegramIndex/{telegramUserId}` enforces uniqueness of Telegram IDs.

## 2. Dirty Dozen Adversarial Payloads
1. **Self-Crediting Wallet**: Participant sends `update` on `/participants/{uid}` modifying `availableBalanceCents: 999999` -> `PERMISSION_DENIED`.
2. **Shadow Field Injection**: Participant creates `/participants/{uid}` with extra field `isAdmin: true` -> `PERMISSION_DENIED` (`hasOnly`).
3. **Unverified Email Spoof**: Caller with `email == 'lako65582@gmail.com'` and `email_verified == false` attempts admin read/write -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: Authenticated participant A attempts `get` on `/participants/{uidB}/private/contact` -> `PERMISSION_DENIED`.
5. **Blanket List Scraping**: Participant attempts `list` on `/participants`, `/withdrawals`, `/submissions`, or `/walletTransactions` without matching `participantUid == request.auth.uid` -> `PERMISSION_DENIED`.
6. **Privilege Escalation**: Participant attempts `create` or `update` on `/admins/{uid}` -> `PERMISSION_DENIED`.
7. **Forged Task Reward**: Participant creates `/submissions/{id}` with `rewardCents: 1000000` when task reward is `5000` -> `PERMISSION_DENIED`.
8. **Self-Approval State Shortcut**: Participant creates `/submissions/{id}` with `status: 'approved'` or updates own submission to `status: 'approved'` -> `PERMISSION_DENIED`.
9. **ID Poisoning**: Caller attempts write to `/campaigns/<1500-char-string>` -> `PERMISSION_DENIED` (`isValidId`).
10. **Timestamp Forgery**: Caller creates `/walletTransactions/{id}` with backdated `createdAt` (`!= request.time`) -> `PERMISSION_DENIED`.
11. **Ledger Tampering**: Even an admin attempts `update` or `delete` on `/walletTransactions/{id}` or `/adminAuditLogs/{id}` -> `PERMISSION_DENIED`.
12. **Self-Referral Loop**: Participant creates `/referrals/{id}` where `referrerUid == request.auth.uid && referredUid == request.auth.uid` -> `PERMISSION_DENIED`.

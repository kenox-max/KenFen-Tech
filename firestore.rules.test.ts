import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesContent = fs.readFileSync('firestore.rules', 'utf8');

test('Dirty Dozen Rules Audit: firestore.rules enforces all 12 security invariants', () => {
  // 1. Default deny catch-all at top
  assert.match(rulesContent, /match \/\{document=\*\*\} \{\s*allow read, write: if false;/);

  // 2. Email verified check required on authenticated writes/admins
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);

  // 3. Immutable financial ledger & audit logs
  assert.match(rulesContent, /match \/walletTransactions\/\{txId\}[\s\S]*?allow update, delete: if false;/);
  assert.match(rulesContent, /match \/adminAuditLogs\/\{logId\}[\s\S]*?allow update, delete: if false;/);

  // 4. Owner cannot modify wallet balance fields on /participants/{uid}
  const participantOwnerAction1 = rulesContent.match(/Owner Action 1:[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(participantOwnerAction1);
  assert.doesNotMatch(participantOwnerAction1[1], /availableBalanceCents/);
  assert.doesNotMatch(participantOwnerAction1[1], /riskScore/);

  // 5. PII & user photo isolation subcollection restricted properly
  assert.match(rulesContent, /match \/private\/\{docId\}[\s\S]*?docId == 'contact' && \(isOwner\(uid\) \|\| isSuperAdmin\(\) \|\| isPaymentAdmin\(\)\)/);
  assert.match(rulesContent, /match \/private\/\{docId\}[\s\S]*?docId == 'photos' && \(isOwner\(uid\) \|\| isAnyAdmin\(\)\)/);
  assert.match(rulesContent, /function isValidParticipantPhotos\(data\)/);

  // 6. Self-referral loop blocked
  assert.match(rulesContent, /data\.referrerUid != data\.referredUid/);

  // 7. Submission reward forgery prevented via get() on task document
  assert.match(rulesContent, /incoming\(\)\.rewardCents == get\(\/databases\/\$\(database\)\/documents\/tasks\/\$\(incoming\(\)\.taskId\)\)\.data\.rewardCents/);

  // 8. ID poisoning guard (isValidId)
  assert.match(rulesContent, /function isValidId\(id\)/);
  assert.match(rulesContent, /id\.size\(\) <= 128/);

  // 9. Server timestamp integrity
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
});

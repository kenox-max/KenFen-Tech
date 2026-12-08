import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ETHIOPIAN_CITIES,
  formatEtbCents,
  maskAccountNumber,
  maskPhoneNumber,
  normalizeCbeAccountNumber,
  normalizeEthiopianPhoneToE164,
  parseEtbToCents,
} from '../src/shared/ethiopia.ts';
import { evaluateParticipantRisk } from '../src/shared/fraudEngine.ts';
import { buildPrivacySafeAnalyticsCsv, classifyParticipantActivity } from '../src/shared/analyticsEngine.ts';
import { requestPhoneVerificationChallenge, verifyPhoneChallenge } from '../src/server/phoneVerification.ts';
import { processTelegramUpdate, verifyWebhookSecretHeader } from '../src/server/telegramBot.ts';

test('Ethiopian E.164 phone normalization validates Ethio Telecom and Safaricom numbers', () => {
  assert.equal(normalizeEthiopianPhoneToE164('0911234567'), '+251911234567');
  assert.equal(normalizeEthiopianPhoneToE164('+251 711-223-344'), '+251711223344');
  assert.equal(normalizeEthiopianPhoneToE164('251912345678'), '+251912345678');
  assert.equal(normalizeEthiopianPhoneToE164('0811234567'), null);
  assert.equal(normalizeEthiopianPhoneToE164('12345'), null);
  assert.equal(maskPhoneNumber('+251911234567'), '+25191 •••• 567');
  assert.equal(maskAccountNumber('1000456789'), '•••• 6789');
  assert.equal(normalizeCbeAccountNumber('1000 1234 56789'), '1000123456789');
  assert.equal(normalizeCbeAccountNumber('1000-123456-789'), '1000123456789');
  assert.equal(normalizeCbeAccountNumber('12345'), null);
  assert.equal(normalizeCbeAccountNumber('1000ABC456789'), null);
  assert.ok(ETHIOPIAN_CITIES.includes('Ziway / Batu'));
  assert.ok(ETHIOPIAN_CITIES.length >= 80);
});

test('ETB currency formatting and parsing operate strictly in integer cents', () => {
  assert.equal(parseEtbToCents('150.25'), 15025);
  assert.equal(parseEtbToCents('0.99'), 99);
  assert.equal(parseEtbToCents('12.345'), null);
  assert.equal(formatEtbCents(15025), 'ETB 150.25');
  assert.equal(formatEtbCents(15025, 'am'), '150.25 ብር');
});

test('Phone verification challenge enforces UID binding, valid OTP, and single-use replay protection', async () => {
  const req = await requestPhoneVerificationChallenge('user_123', '0911234567');
  assert.equal(req.ok, true);
  assert.equal(req.mode, 'development_otp');
  assert.equal(req.smsSent, false);
  assert.ok(req.challengeToken && req.devCode);

  const wrongUser = verifyPhoneChallenge('user_other', req.challengeToken!, req.devCode!);
  assert.equal(wrongUser.ok, false);

  const wrongCode = verifyPhoneChallenge('user_123', req.challengeToken!, '000000');
  assert.equal(wrongCode.ok, false);

  const valid = verifyPhoneChallenge('user_123', req.challengeToken!, req.devCode!);
  assert.equal(valid.ok, true);
  assert.equal(valid.phoneE164, '+251911234567');

  const replay = verifyPhoneChallenge('user_123', req.challengeToken!, req.devCode!);
  assert.equal(replay.ok, false);
});

test('Telegram bot registration flow handles consent, profile steps, and idempotent updates', () => {
  const tgId = 88001122;
  const appUrl = 'https://kenfen.example.com';

  const startRes = processTelegramUpdate(
    {
      update_id: 1001,
      message: {
        message_id: 1,
        from: { id: tgId, first_name: 'Abebe', username: 'abebe_et' },
        chat: { id: tgId, type: 'private' },
        text: '/start',
      },
    },
    appUrl,
  );
  assert.equal(startRes.deduplicated, false);
  assert.match(startRes.replies[0].text, /Terms & Conditions/);

  // Duplicate update_id must be ignored idempotently
  const dupRes = processTelegramUpdate(
    {
      update_id: 1001,
      message: {
        message_id: 1,
        from: { id: tgId, first_name: 'Abebe' },
        chat: { id: tgId, type: 'private' },
        text: '/start',
      },
    },
    appUrl,
  );
  assert.equal(dupRes.deduplicated, true);
  assert.equal(dupRes.replies.length, 0);

  // Accept consent
  const acceptRes = processTelegramUpdate(
    {
      update_id: 1002,
      callback_query: {
        id: 'cb1',
        from: { id: tgId, username: 'abebe_et' },
        message: { chat: { id: tgId } },
        data: 'consent:accept',
      },
    },
    appUrl,
  );
  assert.equal(acceptRes.session?.step, 'awaiting_full_name');

  // Full name
  const nameRes = processTelegramUpdate(
    {
      update_id: 1003,
      message: { message_id: 2, from: { id: tgId }, chat: { id: tgId, type: 'private' }, text: 'Abebe Kebede' },
    },
    appUrl,
  );
  assert.equal(nameRes.session?.step, 'awaiting_city');

  // City callback
  const cityRes = processTelegramUpdate(
    {
      update_id: 1004,
      callback_query: {
        id: 'cb2',
        from: { id: tgId },
        message: { chat: { id: tgId } },
        data: 'city:Hawassa',
      },
    },
    appUrl,
  );
  assert.equal(cityRes.session?.step, 'awaiting_phone');

  // Invalid phone stays on awaiting_phone
  const badPhoneRes = processTelegramUpdate(
    {
      update_id: 1005,
      message: { message_id: 3, from: { id: tgId }, chat: { id: tgId, type: 'private' }, text: '12345' },
    },
    appUrl,
  );
  assert.equal(badPhoneRes.session?.step, 'awaiting_phone');

  // Valid contact phone advances to awaiting_cbe (no SMS verification needed)
  const phoneRes = processTelegramUpdate(
    {
      update_id: 1006,
      message: { message_id: 4, from: { id: tgId }, chat: { id: tgId, type: 'private' }, text: '0911223344' },
    },
    appUrl,
  );
  assert.equal(phoneRes.session?.step, 'awaiting_cbe');
  assert.equal(phoneRes.session?.phoneE164, '+251911223344');

  // Invalid CBE account stays on awaiting_cbe
  const badCbeRes = processTelegramUpdate(
    {
      update_id: 1007,
      message: { message_id: 5, from: { id: tgId }, chat: { id: tgId, type: 'private' }, text: 'invalid-cbe' },
    },
    appUrl,
  );
  assert.equal(badCbeRes.session?.step, 'awaiting_cbe');

  // CBE account completion
  const cbeRes = processTelegramUpdate(
    {
      update_id: 1008,
      message: { message_id: 6, from: { id: tgId }, chat: { id: tgId, type: 'private' }, text: '1000 1234 56789' },
    },
    appUrl,
  );
  assert.equal(cbeRes.session?.step, 'registered');
  assert.equal(cbeRes.session?.cbeAccountNumber, '1000123456789');
  assert.ok(cbeRes.session?.participantId?.startsWith('KF-ET-'));
});

test('Telegram webhook secret header verification validates secret when configured', () => {
  process.env.TELEGRAM_WEBHOOK_SECRET = 'super_secret_token_123';
  assert.equal(verifyWebhookSecretHeader('super_secret_token_123'), true);
  assert.equal(verifyWebhookSecretHeader('wrong_secret'), false);
  assert.equal(verifyWebhookSecretHeader(undefined), false);
  delete process.env.TELEGRAM_WEBHOOK_SECRET;
});

test('Anti-fraud risk engine produces explainable scores and never outputs automated permanent bans', () => {
  const low = evaluateParticipantRisk({
    duplicateProofMatches: 0,
    submissionsLast10Minutes: 1,
    rejectedCount: 0,
    referralSpikeCount: 0,
    unverifiedPhoneWithdrawalAttempt: false,
    membershipMismatchCount: 0,
  });
  assert.equal(low.score, 0);
  assert.equal(low.riskLevel, 'low');

  const high = evaluateParticipantRisk({
    duplicateProofMatches: 1,
    submissionsLast10Minutes: 4,
    rejectedCount: 2,
    referralSpikeCount: 0,
    unverifiedPhoneWithdrawalAttempt: false,
    membershipMismatchCount: 0,
  });
  assert.equal(high.score, 75);
  assert.equal(high.riskLevel, 'high');
  assert.ok(high.indicators.includes('Duplicate Proof Hash'));
  assert.match(high.recommendedAction, /human verification/i);
});

test('Activity classification and privacy-safe CSV export omit PII', () => {
  const now = Date.now();
  const thresholds = { activeDaysThreshold: 30, highlyActiveTasksThreshold: 5, dormantDaysThreshold: 60 };

  const highlyActive = classifyParticipantActivity(
    {
      participantId: 'KF-ET-100001',
      fullName: 'Abebe',
      city: 'Addis Ababa',
      telegramUsername: 'abebe',
      accountStatus: 'active',
      kycPhotoStatus: 'approved',
      tasksCompletedCount: 6,
      challengesJoinedCount: 2,
      lifetimeEarningsCents: 30000,
      riskScore: 0,
      lastActivityAtMs: now - 2 * 86400_000,
      createdAtMs: now - 20 * 86400_000,
    },
    thresholds,
    now,
  );
  assert.equal(highlyActive, 'highly_active');

  const dormant = classifyParticipantActivity(
    {
      participantId: 'KF-ET-100002',
      fullName: 'Sara',
      city: 'Adama',
      telegramUsername: 'sara',
      accountStatus: 'active',
      kycPhotoStatus: 'pending_review',
      tasksCompletedCount: 1,
      challengesJoinedCount: 1,
      lifetimeEarningsCents: 5000,
      riskScore: 0,
      lastActivityAtMs: now - 75 * 86400_000,
      createdAtMs: now - 90 * 86400_000,
    },
    thresholds,
    now,
  );
  assert.equal(dormant, 'dormant');

  const csv = buildPrivacySafeAnalyticsCsv([
    {
      participantId: 'KF-ET-100001',
      city: 'Addis Ababa',
      accountStatus: 'active',
      activityStatus: 'highly_active',
      kycPhotoStatus: 'approved',
      challengesJoinedCount: 2,
      tasksCompletedCount: 6,
      lifetimeEarningsEtb: '300.00',
      riskScore: 0,
    },
  ]);
  assert.doesNotMatch(csv, /\+251/);
  assert.doesNotMatch(csv, /@/);
  assert.match(csv, /KF-ET-100001,Addis Ababa/);
});

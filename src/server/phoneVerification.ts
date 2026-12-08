import crypto from 'node:crypto';
import { normalizeEthiopianPhoneToE164 } from '../shared/ethiopia.ts';

const OTP_SECRET =
  process.env.OTP_SIGNING_SECRET && process.env.OTP_SIGNING_SECRET.length >= 16
    ? process.env.OTP_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

interface ChallengePayload {
  uid: string;
  phoneE164: string;
  codeHash: string;
  exp: number;
  nonce: string;
}

const usedNonces = new Map<string, number>();

function pruneExpiredNonces(now: number): void {
  for (const [nonce, exp] of usedNonces.entries()) {
    if (exp < now) usedNonces.delete(nonce);
  }
}

function signPayload(data: string): string {
  return crypto.createHmac('sha256', OTP_SECRET).update(data).digest('base64url');
}

function hashCode(uid: string, phoneE164: string, code: string, nonce: string): string {
  return crypto
    .createHmac('sha256', OTP_SECRET)
    .update(`${uid}:${phoneE164}:${code}:${nonce}`)
    .digest('hex');
}

export function getSmsGatewayStatus(): {
  mode: 'development_otp' | 'sms_provider';
  provider: string;
  productionConfigured: boolean;
} {
  const provider = (process.env.SMS_PROVIDER || 'development').trim().toLowerCase();
  const hasKey = Boolean(process.env.SMS_PROVIDER_API_KEY && process.env.SMS_PROVIDER_API_KEY.trim().length > 0);
  if (provider !== 'development' && hasKey) {
    return { mode: 'sms_provider', provider, productionConfigured: true };
  }
  return { mode: 'development_otp', provider: 'development', productionConfigured: false };
}

export async function requestPhoneVerificationChallenge(uid: string, rawPhone: string): Promise<{
  ok: boolean;
  error?: string;
  phoneE164?: string;
  mode?: 'development_otp' | 'sms_provider';
  smsSent?: boolean;
  challengeToken?: string;
  devCode?: string;
  expiresInSeconds?: number;
  notice?: string;
}> {
  const phoneE164 = normalizeEthiopianPhoneToE164(rawPhone);
  if (!phoneE164) {
    return {
      ok: false,
      error: 'Please enter a valid Ethiopian mobile number (e.g. +251 911 234 567 or 0911234567).',
    };
  }

  const gateway = getSmsGatewayStatus();
  const code = String(crypto.randomInt(100000, 1000000));
  const nonce = crypto.randomBytes(12).toString('hex');
  const exp = Date.now() + 10 * 60 * 1000;

  const payload: ChallengePayload = {
    uid,
    phoneE164,
    codeHash: hashCode(uid, phoneE164, code, nonce),
    exp,
    nonce,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded);
  const challengeToken = `${encoded}.${sig}`;

  if (gateway.mode === 'sms_provider') {
    // Isolated provider interface: requires configured SMS_PROVIDER_API_KEY
    // Real providers (e.g. AfroMessage / Twilio) should be invoked here when configured.
    return {
      ok: false,
      error: `SMS provider "${gateway.provider}" adapter is not connected in this runtime. Switch SMS_PROVIDER=development or attach a live provider webhook.`,
    };
  }

  return {
    ok: true,
    phoneE164,
    mode: 'development_otp',
    smsSent: false,
    challengeToken,
    devCode: code,
    expiresInSeconds: 600,
    notice:
      'Development verification mode active: No real SMS was sent. Production SMS delivery remains disabled until SMS_PROVIDER_API_KEY is configured.',
  };
}

export function verifyPhoneChallenge(
  uid: string,
  challengeToken: string,
  submittedCode: string,
): { ok: boolean; phoneE164?: string; mode?: 'development_otp' | 'sms_provider'; error?: string } {
  const now = Date.now();
  pruneExpiredNonces(now);

  if (!challengeToken || !submittedCode) {
    return { ok: false, error: 'Missing verification challenge token or code.' };
  }

  const parts = challengeToken.split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Malformed verification token.' };
  }

  const [encoded, sig] = parts;
  const expectedSig = signPayload(encoded);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { ok: false, error: 'Invalid verification signature.' };
  }

  let payload: ChallengePayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ChallengePayload;
  } catch {
    return { ok: false, error: 'Corrupted verification payload.' };
  }

  if (payload.uid !== uid) {
    return { ok: false, error: 'Verification challenge does not match the signed-in user.' };
  }

  if (payload.exp < now) {
    return { ok: false, error: 'Verification code has expired. Please request a new code.' };
  }

  if (usedNonces.has(payload.nonce)) {
    return { ok: false, error: 'This verification challenge has already been used.' };
  }

  const candidateHash = hashCode(uid, payload.phoneE164, submittedCode.trim(), payload.nonce);
  const candBuf = Buffer.from(candidateHash, 'hex');
  const targetBuf = Buffer.from(payload.codeHash, 'hex');
  if (candBuf.length !== targetBuf.length || !crypto.timingSafeEqual(candBuf, targetBuf)) {
    return { ok: false, error: 'Incorrect 6-digit verification code.' };
  }

  usedNonces.set(payload.nonce, payload.exp);
  return {
    ok: true,
    phoneE164: payload.phoneE164,
    mode: getSmsGatewayStatus().mode,
  };
}

import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { CheckCircle2, PhoneCall, Shield } from 'lucide-react';
import { ETHIOPIAN_CITIES, normalizeEthiopianPhoneToE164 } from '../shared/ethiopia.ts';
import { completePhoneVerification, registerPermanentParticipant } from '../services/platformService.ts';
import { Participant, PlatformSettings } from '../types/platform.ts';
import { useToast } from './ToastProvider.tsx';

interface RegistrationWizardProps {
  user: User;
  settings: PlatformSettings;
  onRegistered: (participant: Participant) => void;
  onSignOut: () => void;
}

export function RegistrationWizard({
  user,
  settings,
  onRegistered,
  onSignOut,
}: RegistrationWizardProps) {
  const { pushToast } = useToast();
  const [step, setStep] = useState<'consent' | 'profile' | 'verify'>('consent');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);

  const [fullName, setFullName] = useState(user.displayName || '');
  const [city, setCity] = useState<string>('Addis Ababa');
  const [telegramUserId, setTelegramUserId] = useState('');
  const [telegramUsername, setTelegramUsername] = useState('');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [referralCodeUsed, setReferralCodeUsed] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [createdParticipant, setCreatedParticipant] = useState<Participant | null>(null);

  const [challengeToken, setChallengeToken] = useState('');
  const [devNotice, setDevNotice] = useState('');
  const [devCodeHint, setDevCodeHint] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [verifyingPhone, setVerifyingPhone] = useState(false);

  async function handleCreateProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim() || fullName.trim().length < 2) {
      pushToast({ type: 'error', title: 'Full legal name is required' });
      return;
    }
    const e164 = normalizeEthiopianPhoneToE164(phoneRaw);
    if (!e164) {
      pushToast({
        type: 'error',
        title: 'Invalid Ethiopian mobile number',
        description: 'Enter +2519XXXXXXXX, +2517XXXXXXXX, 09XXXXXXXX, or 07XXXXXXXX.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const participant = await registerPermanentParticipant({
        uid: user.uid,
        email: user.email || '',
        fullName,
        city,
        telegramUserId,
        telegramUsername,
        phoneRaw: e164,
        referralCodeUsed,
        termsVersion: settings.termsVersion,
        privacyVersion: settings.privacyVersion,
      });
      setCreatedParticipant(participant);
      setStep('verify');
      pushToast({
        type: 'success',
        title: 'Permanent Profile Created',
        description: `Assigned Participant ID ${participant.participantId}. Complete phone verification below.`,
      });

      // Automatically request initial verification challenge
      await requestOtp(e164);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Registration failed',
        description: err instanceof Error ? err.message : 'Unable to save participant profile.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function requestOtp(targetPhone?: string) {
    setVerifyingPhone(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/verification/phone/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ phone: targetPhone || phoneRaw }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not issue verification challenge.');
      }
      setChallengeToken(data.challengeToken);
      setDevNotice(data.notice || '');
      setDevCodeHint(data.devCode || '');
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Verification request error',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setVerifyingPhone(false);
    }
  }

  async function confirmOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!createdParticipant) return;
    setVerifyingPhone(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/verification/phone/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ challengeToken, code: otpInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Verification code rejected.');
      }

      await completePhoneVerification(user.uid, data.phoneE164, data.mode);
      pushToast({
        type: 'success',
        title: 'Phone Verified',
        description: 'Your permanent KenFen-Tech account is ready.',
      });
      onRegistered({
        ...createdParticipant,
        phoneVerified: true,
        phoneVerificationMode: data.mode,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Verification failed',
        description: err instanceof Error ? err.message : 'Invalid code.',
      });
    } finally {
      setVerifyingPhone(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10 px-4 sm:px-6 flex items-center justify-center">
      <div className="max-w-2xl w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="space-y-1">
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              Permanent Registration · Step {step === 'consent' ? '1 of 3' : step === 'profile' ? '2 of 3' : '3 of 3'}
            </p>
            <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100">
              KenFen-Tech Participant Onboarding
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Signed in as {user.email}. Your single permanent account spans all current and future challenges.
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
          >
            Sign Out
          </button>
        </div>

        {step === 'consent' && (
          <div className="space-y-5">
            <div className="space-y-3 text-sm text-slate-700 dark:text-slate-300">
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
                <h2 className="font-semibold text-slate-900 dark:text-slate-100">
                  Terms &amp; Conditions ({settings.termsVersion})
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Each individual may maintain only one permanent KenFen-Tech participant account. Promotional tasks require genuine completion; duplicate proofs, automated manipulation, or self-referrals void eligibility. Rewards are denominated in Ethiopian Birr (ETB) and processed manually via Telebirr or CBE Birr upon verification.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
                <h2 className="font-semibold text-slate-900 dark:text-slate-100">
                  Privacy Notice ({settings.privacyVersion})
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  We collect your full legal name, Ethiopian mobile number (stored in E.164 format inside an isolated private vault), city, Telegram User ID, and consent timestamps solely for participant verification, fraud prevention, and ETB payouts. Phone numbers are never included in public exports. You may request account deletion from your Profile at any time.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <label className="flex items-start gap-3 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  I have read and explicitly accept the KenFen-Tech Terms &amp; Conditions ({settings.termsVersion}).
                </span>
              </label>

              <label className="flex items-start gap-3 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  checked={acceptedPrivacy}
                  onChange={(e) => setAcceptedPrivacy(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                />
                <span className="text-slate-700 dark:text-slate-300">
                  I have read and explicitly accept the KenFen-Tech Privacy Notice ({settings.privacyVersion}).
                </span>
              </label>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={onSignOut}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                Decline &amp; Exit
              </button>
              <button
                type="button"
                disabled={!acceptedTerms || !acceptedPrivacy}
                onClick={() => setStep('profile')}
                className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition-colors"
              >
                Continue to Profile Details
              </button>
            </div>
          </div>
        )}

        {step === 'profile' && (
          <form onSubmit={handleCreateProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Full Legal Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Abebe Kebede Tadesse"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Ethiopian Mobile Number (E.164 / Local) *
                </label>
                <input
                  type="tel"
                  required
                  value={phoneRaw}
                  onChange={(e) => setPhoneRaw(e.target.value)}
                  placeholder="+251 911 234 567"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  City *
                </label>
                <select
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                >
                  {ETHIOPIAN_CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Numeric Telegram User ID *
                </label>
                <input
                  type="text"
                  required
                  pattern="[0-9]{4,20}"
                  value={telegramUserId}
                  onChange={(e) => setTelegramUserId(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="e.g. 512904321"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Telegram Username (Optional)
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={telegramUsername}
                  onChange={(e) => setTelegramUsername(e.target.value)}
                  placeholder="@username"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Referral Code (Optional)
                </label>
                <input
                  type="text"
                  maxLength={16}
                  value={referralCodeUsed}
                  onChange={(e) => setReferralCodeUsed(e.target.value.toUpperCase())}
                  placeholder="KFXXXXXX"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-3">
              <button
                type="button"
                onClick={() => setStep('consent')}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {submitting ? 'Creating Permanent ID...' : 'Create Permanent Profile'}
              </button>
            </div>
          </form>
        )}

        {step === 'verify' && createdParticipant && (
          <form onSubmit={confirmOtp} className="space-y-5">
            <div className="rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-medium text-slate-900 dark:text-slate-100">
                  Permanent ID Issued: <span className="font-mono">{createdParticipant.participantId}</span>
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Now verify your mobile number ({createdParticipant.phoneNumberMasked}) to unlock payouts.
                </p>
              </div>
            </div>

            {devNotice && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2 text-xs text-amber-900 dark:text-amber-200">
                <div className="flex items-center gap-2 font-semibold">
                  <Shield className="w-4 h-4" />
                  <span>Documented Development Verification Mode</span>
                </div>
                <p>{devNotice}</p>
                {devCodeHint && (
                  <p className="font-mono text-sm font-semibold">
                    Development Challenge Code: {devCodeHint}
                  </p>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Enter 6-Digit Verification Code
              </label>
              <div className="flex items-center gap-3">
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="6-digit code"
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={verifyingPhone}
                  onClick={() => requestOtp()}
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Re-issue Challenge
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => onRegistered(createdParticipant)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Verify Later in Profile
              </button>
              <button
                type="submit"
                disabled={verifyingPhone || otpInput.length < 6}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                <PhoneCall className="w-4 h-4" />
                <span>{verifyingPhone ? 'Verifying...' : 'Confirm Phone Verification'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

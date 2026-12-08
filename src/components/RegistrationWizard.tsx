import React, { useState } from 'react';
import { User } from 'firebase/auth';
import { ETHIOPIAN_CITIES, normalizeCbeAccountNumber } from '../shared/ethiopia.ts';
import { registerPermanentParticipant } from '../services/platformService.ts';
import { Participant, PlatformSettings } from '../types/platform.ts';
import { CameraPoseCapture, CapturedKycPhotosPayload } from './CameraPoseCapture.tsx';
import { CapturedLocationPayload, LocationTrackerCard } from './LocationTrackerCard.tsx';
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
  const [step, setStep] = useState<'consent' | 'profile' | 'camera'>('consent');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [acceptedPrivacy, setAcceptedPrivacy] = useState(false);

  const [fullName, setFullName] = useState(user.displayName || '');
  const [cbeAccountRaw, setCbeAccountRaw] = useState('');
  const [phoneRaw, setPhoneRaw] = useState('');
  const [city, setCity] = useState<string>('Addis Ababa');
  const [telegramUserId, setTelegramUserId] = useState('');
  const [telegramUsername, setTelegramUsername] = useState('');
  const [referralCodeUsed, setReferralCodeUsed] = useState('');
  const [capturedLocation, setCapturedLocation] = useState<CapturedLocationPayload | null>(null);

  const [submitting, setSubmitting] = useState(false);

  function handleContinueToCamera(e: React.FormEvent) {
    e.preventDefault();
    if (!fullName.trim() || fullName.trim().length < 2) {
      pushToast({ type: 'error', title: 'Full legal name is required' });
      return;
    }
    if (!normalizeCbeAccountNumber(cbeAccountRaw)) {
      pushToast({
        type: 'error',
        title: 'Valid CBE account number required',
        description: 'Enter your 10 to 16 digit Commercial Bank of Ethiopia (CBE) account number.',
      });
      return;
    }
    const cleanTgId = telegramUserId.replace(/[^0-9]/g, '').trim();
    if (!/^[0-9]{4,20}$/.test(cleanTgId)) {
      pushToast({
        type: 'error',
        title: 'Valid Telegram User ID required',
        description: 'Enter your 4 to 20 digit numeric Telegram ID.',
      });
      return;
    }
    setStep('camera');
  }

  async function handleFinishWithPhotos(photos: CapturedKycPhotosPayload) {
    setSubmitting(true);
    try {
      const participant = await registerPermanentParticipant({
        uid: user.uid,
        email: user.email || '',
        fullName,
        city,
        telegramUserId,
        telegramUsername,
        phoneRaw,
        cbeAccountRaw,
        location: capturedLocation
          ? capturedLocation
          : { lat: 0, lng: 0, accuracyMeters: 0, capturedAt: '', status: 'disabled' },
        photos,
        referralCodeUsed,
        termsVersion: settings.termsVersion,
        privacyVersion: settings.privacyVersion,
      });
      pushToast({
        type: 'success',
        title: 'Permanent Profile Created',
        description: `Assigned Participant ID ${participant.participantId}. Your profile & verification photos are saved.`,
      });
      onRegistered(participant);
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
                  Each individual may maintain only one permanent KenFen-Tech participant account. Promotional tasks require genuine completion; duplicate proofs, automated manipulation, or self-referrals void eligibility. Rewards are denominated in Ethiopian Birr (ETB) and processed manually to your Commercial Bank of Ethiopia (CBE) or Telebirr payout account.
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
                <h2 className="font-semibold text-slate-900 dark:text-slate-100">
                  Privacy Notice ({settings.privacyVersion})
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  We collect your full legal name, CBE bank account number, city, Telegram User ID, device location (when enabled), and live camera identity photos (face, left ear, right ear, and portrait) inside an isolated private vault accessible only to you and authorized KenFen-Tech staff for verification and ETB payouts. You may request account deletion from your Profile at any time.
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
                Continue to Profile &amp; CBE Details
              </button>
            </div>
          </div>
        )}

        {step === 'profile' && (
          <form onSubmit={handleContinueToCamera} className="space-y-4">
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
                  CBE Bank Account Number *
                </label>
                <input
                  type="text"
                  required
                  value={cbeAccountRaw}
                  onChange={(e) => setCbeAccountRaw(e.target.value.replace(/[^0-9\s\-]/g, ''))}
                  placeholder="1000123456789"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  Commercial Bank of Ethiopia account for ETB payouts.
                </p>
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

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Contact Phone (Optional, No Verification)
                </label>
                <input
                  type="tel"
                  value={phoneRaw}
                  onChange={(e) => setPhoneRaw(e.target.value)}
                  placeholder="+251 911 234 567"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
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

            <LocationTrackerCard
              initialLocation={capturedLocation}
              autoCapture={true}
              onLocationCaptured={(loc) => setCapturedLocation(loc)}
              onLocationClosed={(status) =>
                setCapturedLocation({ lat: 0, lng: 0, accuracyMeters: 0, capturedAt: '', status })
              }
            />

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
                className="px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
              >
                Continue to Camera Verification
              </button>
            </div>
          </form>
        )}

        {step === 'camera' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-600 dark:text-slate-400">
              Please stand in front of your camera and capture your <strong className="text-slate-900 dark:text-slate-100">front face</strong>,{' '}
              <strong className="text-slate-900 dark:text-slate-100">left ear</strong>,{' '}
              <strong className="text-slate-900 dark:text-slate-100">right ear</strong>, and{' '}
              <strong className="text-slate-900 dark:text-slate-100">profile portrait</strong>. These photos become your permanent profile and are accessible to KenFen-Tech admins for identity review.
            </div>

            <CameraPoseCapture
              onSavePhotos={handleFinishWithPhotos}
              saving={submitting}
              submitLabel="Complete Registration & Save Photos"
            />

            <div className="flex items-center justify-start pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep('profile')}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
              >
                Back to Details
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

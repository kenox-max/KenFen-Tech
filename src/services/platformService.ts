import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase.ts';
import {
  maskAccountNumber,
  maskPhoneNumber,
  normalizeCbeAccountNumber,
  normalizeEthiopianPhoneToE164,
} from '../shared/ethiopia.ts';
import { evaluateParticipantRisk } from '../shared/fraudEngine.ts';
import {
  AccountStatus,
  ActivityEvent,
  AdminAuditLog,
  AdminRole,
  AdminUser,
  Campaign,
  CampaignStatus,
  CbeAccountStatus,
  DEFAULT_PLATFORM_SETTINGS,
  FraudAlert,
  KycPhotoStatus,
  LocationStatus,
  NotificationItem,
  Participant,
  ParticipantPhotos,
  ParticipantPrivatePii,
  PlatformSettings,
  ReferralRecord,
  SupportTicket,
  TaskCategory,
  TaskItem,
  TaskStatus,
  TaskSubmission,
  VerificationMethod,
  WalletTransaction,
  WithdrawalMethod,
  WithdrawalRequest,
} from '../types/platform.ts';

function makeId(prefix: string): string {
  const rand = crypto.getRandomValues(new Uint32Array(2));
  return `${prefix}_${Date.now().toString(36)}_${rand[0].toString(36)}${rand[1].toString(36).slice(0, 4)}`;
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value.trim().toLowerCase());
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function timestampToMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') return Date.parse(ts) || 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export function formatTimestamp(ts: unknown): string {
  const ms = timestampToMs(ts);
  if (!ms) return '—';
  return new Date(ms).toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function logAdminAudit(params: {
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
}) {
  const logId = makeId('audit');
  const path = 'adminAuditLogs';
  try {
    await setDoc(doc(db, path, logId), {
      actorUid: params.actorUid,
      actorEmail: params.actorEmail,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetType: params.targetType.slice(0, 48),
      targetId: params.targetId.slice(0, 128),
      reason: params.reason.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `${path}/${logId}`);
  }
}

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const path = 'settings/global';
  try {
    const snap = await getDoc(doc(db, 'settings', 'global'));
    if (snap.exists()) {
      return snap.data() as PlatformSettings;
    }
    return { ...DEFAULT_PLATFORM_SETTINGS, updatedAt: new Date().toISOString() };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function registerPermanentParticipant(input: {
  uid: string;
  email: string;
  fullName: string;
  city: string;
  telegramUserId?: string;
  telegramUsername: string;
  phoneRaw: string;
  cbeAccountRaw: string;
  location?: {
    lat: number;
    lng: number;
    accuracyMeters: number;
    capturedAt: string;
    status: LocationStatus;
  };
  photos?: {
    frontPhotoDataUrl: string;
    leftEarPhotoDataUrl: string;
    rightEarPhotoDataUrl: string;
    profilePhotoDataUrl: string;
    capturedAt: string;
  };
  referralCodeUsed?: string;
  termsVersion: string;
  privacyVersion: string;
}): Promise<Participant> {
  const cleanTelegramId = (input.telegramUserId || '').replace(/[^0-9]/g, '').trim();
  if (cleanTelegramId && !/^[0-9]{4,20}$/.test(cleanTelegramId)) {
    throw new Error('Telegram User ID must be 4 to 20 digits when provided.');
  }

  const cbeAccountNumber = normalizeCbeAccountNumber(input.cbeAccountRaw);
  if (!cbeAccountNumber) {
    throw new Error('Please enter a valid Commercial Bank of Ethiopia (CBE) account number (10 to 16 digits).');
  }

  const e164 = normalizeEthiopianPhoneToE164(input.phoneRaw);
  if (!e164) {
    throw new Error('Please enter a valid Ethiopian contact phone number (e.g. +251911234567 or 0911234567).');
  }

  // Optional Telegram ID uniqueness check only when provided
  const tgRef = cleanTelegramId ? doc(db, 'telegramIndex', cleanTelegramId) : null;
  if (tgRef) {
    try {
      const existingTg = await getDoc(tgRef);
      if (existingTg.exists() && existingTg.data()?.uid !== input.uid) {
        throw new Error('This Telegram User ID is already linked to another permanent KenFen-Tech profile.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes('already linked')) throw err;
      handleFirestoreError(err, OperationType.GET, `telegramIndex/${cleanTelegramId}`);
    }
  }

  // Optional referral lookup (prevent self-referral)
  let referrerUid = '';
  const normalizedRefCode = (input.referralCodeUsed || '').trim().toUpperCase();
  if (normalizedRefCode) {
    try {
      const refSnap = await getDoc(doc(db, 'referralCodes', normalizedRefCode));
      if (refSnap.exists()) {
        const candidateUid = String(refSnap.data()?.uid || '');
        if (candidateUid && candidateUid !== input.uid) {
          referrerUid = candidateUid;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `referralCodes/${normalizedRefCode}`);
    }
  }

  const suffix = input.uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(-6).padStart(6, 'X');
  const randCode = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 2).padEnd(2, '7');
  const participantId = `KF-ET-${suffix}${randCode}`.slice(0, 14);
  const referralCode = `KF${suffix}${randCode}`.slice(0, 10);

  const locationStatus: LocationStatus = input.location?.status ?? 'disabled';
  const kycPhotoStatus: KycPhotoStatus = input.photos ? 'pending_review' : 'not_submitted';

  const participantData: Participant = {
    uid: input.uid,
    participantId,
    fullName: input.fullName.trim().slice(0, 100),
    city: input.city.trim().slice(0, 60),
    telegramUserId: cleanTelegramId,
    telegramUsername: input.telegramUsername.replace(/^@/, '').trim().slice(0, 64),
    phoneNumberMasked: maskPhoneNumber(e164),
    phoneVerified: false,
    phoneVerificationMode: 'unverified',
    cbeAccountNumber,
    cbeAccountMasked: maskAccountNumber(cbeAccountNumber),
    cbeAccountStatus: 'pending_review',
    locationStatus,
    kycPhotoStatus,
    accountStatus: 'active',
    activityStatus: 'new',
    riskScore: 0,
    riskLevel: 'low',
    referralCode,
    referredByUid: referrerUid,
    availableBalanceCents: 0,
    pendingBalanceCents: 0,
    lifetimeEarningsCents: 0,
    challengesJoinedCount: 0,
    tasksCompletedCount: 0,
    preferredLocale: 'en',
    lastActivityAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const privatePiiData: ParticipantPrivatePii = {
    uid: input.uid,
    phoneE164: e164,
    cbeAccountNumber,
    locationLat: input.location?.status === 'captured' ? input.location.lat : 0,
    locationLng: input.location?.status === 'captured' ? input.location.lng : 0,
    locationAccuracyMeters: input.location?.status === 'captured' ? input.location.accuracyMeters : 0,
    locationCapturedAt: input.location?.status === 'captured' ? input.location.capturedAt : '',
    email: input.email.slice(0, 160),
    termsVersion: input.termsVersion,
    termsAcceptedAt: serverTimestamp(),
    privacyVersion: input.privacyVersion,
    privacyAcceptedAt: serverTimestamp(),
    deletionRequestedAt: '',
    moderationNotes: '',
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'participants', input.uid), participantData);
    batch.set(doc(db, 'participants', input.uid, 'private', 'contact'), privatePiiData);

    if (input.photos) {
      batch.set(doc(db, 'participants', input.uid, 'private', 'photos'), {
        uid: input.uid,
        frontPhotoDataUrl: input.photos.frontPhotoDataUrl,
        leftEarPhotoDataUrl: input.photos.leftEarPhotoDataUrl,
        rightEarPhotoDataUrl: input.photos.rightEarPhotoDataUrl,
        profilePhotoDataUrl: input.photos.profilePhotoDataUrl,
        capturedAt: input.photos.capturedAt,
        updatedAt: serverTimestamp(),
      });
    }

    if (tgRef) {
      batch.set(tgRef, {
        telegramUserId: cleanTelegramId,
        uid: input.uid,
        createdAt: serverTimestamp(),
      });
    }
    batch.set(doc(db, 'referralCodes', referralCode), {
      code: referralCode,
      uid: input.uid,
      createdAt: serverTimestamp(),
    });

    if (referrerUid) {
      const refId = makeId('ref');
      batch.set(doc(db, 'referrals', refId), {
        referrerUid,
        referredUid: input.uid,
        referredName: participantData.fullName,
        referralCode: normalizedRefCode,
        status: 'pending_verification',
        rewardCents: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid: input.uid,
      eventType: 'registration',
      summary: `Permanent profile ${participantId} registered with CBE ${participantData.cbeAccountMasked} and Terms ${input.termsVersion}.`,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', makeId('notif')), {
      recipientUid: input.uid,
      category: 'verification',
      title: 'Welcome to KenFen-Tech',
      message: `Your permanent ID ${participantId} is active. Browse promotional tasks and track ETB payouts to your CBE account.`,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return participantData;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `participants/${input.uid}`);
  }
}

export async function updateParticipantProfile(
  uid: string,
  updates: {
    fullName: string;
    city: string;
    telegramUsername: string;
    preferredLocale: 'en' | 'am';
    cbeAccountRaw?: string;
    phoneRaw?: string;
  },
  existingPii?: ParticipantPrivatePii | null,
) {
  try {
    const batch = writeBatch(db);
    const participantPatch: Record<string, unknown> = {
      fullName: updates.fullName.trim().slice(0, 100),
      city: updates.city.trim().slice(0, 60),
      telegramUsername: updates.telegramUsername.replace(/^@/, '').trim().slice(0, 64),
      preferredLocale: updates.preferredLocale,
      lastActivityAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const contactPatch: Record<string, unknown> = {};

    if (updates.cbeAccountRaw !== undefined && updates.cbeAccountRaw.trim() !== '') {
      const normalizedCbe = normalizeCbeAccountNumber(updates.cbeAccountRaw);
      if (!normalizedCbe) {
        throw new Error('CBE account number must contain 10 to 16 digits.');
      }
      participantPatch.cbeAccountNumber = normalizedCbe;
      participantPatch.cbeAccountMasked = maskAccountNumber(normalizedCbe);
      if (normalizedCbe !== (existingPii?.cbeAccountNumber || '')) {
        participantPatch.cbeAccountStatus = 'pending_review';
      }
      contactPatch.cbeAccountNumber = normalizedCbe;
    }

    if (updates.phoneRaw !== undefined && updates.phoneRaw.trim() !== '') {
      const normalizedPhone = normalizeEthiopianPhoneToE164(updates.phoneRaw);
      if (!normalizedPhone) {
        throw new Error('Please enter a valid Ethiopian contact phone number (e.g. +251911234567 or 0911234567).');
      }
      participantPatch.phoneNumberMasked = maskPhoneNumber(normalizedPhone);
      contactPatch.phoneE164 = normalizedPhone;
    }

    if (Object.keys(contactPatch).length > 0) {
      batch.update(doc(db, 'participants', uid, 'private', 'contact'), {
        ...contactPatch,
        ...(existingPii?.locationLat === undefined
          ? {
              locationLat: 0,
              locationLng: 0,
              locationAccuracyMeters: 0,
              locationCapturedAt: '',
            }
          : {}),
        ...(existingPii?.cbeAccountNumber === undefined && contactPatch.cbeAccountNumber === undefined
          ? { cbeAccountNumber: '' }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'participants', uid), participantPatch);
    await batch.commit();
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('CBE account') || err.message.includes('contact phone'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `participants/${uid}`);
  }
}

export async function updateParticipantLocation(
  uid: string,
  location: {
    lat: number;
    lng: number;
    accuracyMeters: number;
    capturedAt: string;
    status: LocationStatus;
  },
  existingPii?: ParticipantPrivatePii | null,
) {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'participants', uid), {
      locationStatus: location.status,
      lastActivityAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'participants', uid, 'private', 'contact'), {
      locationLat: location.status === 'captured' ? location.lat : 0,
      locationLng: location.status === 'captured' ? location.lng : 0,
      locationAccuracyMeters: location.status === 'captured' ? location.accuracyMeters : 0,
      locationCapturedAt: location.status === 'captured' ? location.capturedAt : '',
      ...(existingPii?.cbeAccountNumber === undefined ? { cbeAccountNumber: '' } : {}),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `participants/${uid}`);
  }
}

export async function saveParticipantKycPhotos(
  uid: string,
  photos: {
    frontPhotoDataUrl: string;
    leftEarPhotoDataUrl: string;
    rightEarPhotoDataUrl: string;
    profilePhotoDataUrl: string;
    capturedAt: string;
  },
) {
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'participants', uid, 'private', 'photos'), {
      uid,
      frontPhotoDataUrl: photos.frontPhotoDataUrl,
      leftEarPhotoDataUrl: photos.leftEarPhotoDataUrl,
      rightEarPhotoDataUrl: photos.rightEarPhotoDataUrl,
      profilePhotoDataUrl: photos.profilePhotoDataUrl,
      capturedAt: photos.capturedAt,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'participants', uid), {
      kycPhotoStatus: 'pending_review',
      lastActivityAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid: uid,
      eventType: 'kyc_photos_submitted',
      summary: 'Submitted multi-angle camera verification & profile photos (face, left ear, right ear, portrait).',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `participants/${uid}/private/photos`);
  }
}

export async function loadParticipantPhotos(uid: string): Promise<ParticipantPhotos | null> {
  try {
    const snap = await getDoc(doc(db, 'participants', uid, 'private', 'photos'));
    return snap.exists() ? (snap.data() as ParticipantPhotos) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `participants/${uid}/private/photos`);
  }
}

export async function reviewParticipantKycPhotos(params: {
  participant: Participant;
  decision: 'approved' | 'retake_requested';
  reason: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const { participant, decision, reason, actorUid, actorEmail, actorRole } = params;
  const cleanReason = reason.trim() || (decision === 'approved' ? 'All face and ear verification angles approved.' : 'Please retake clear photos of your face and both ears.');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'participants', participant.uid), {
      kycPhotoStatus: decision,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', makeId('notif')), {
      recipientUid: participant.uid,
      category: 'verification',
      title: decision === 'approved' ? 'Camera Photos Approved' : 'Photo Retake Requested',
      message: cleanReason.slice(0, 500),
      read: false,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid: participant.uid,
      eventType: `kyc_photos_${decision}`,
      summary: `Admin ${decision === 'approved' ? 'approved' : 'requested retake for'} verification photos: ${cleanReason}`,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
      actorUid,
      actorEmail,
      actorRole,
      action: `kyc_photos_${decision}`,
      targetType: 'participant',
      targetId: participant.uid,
      reason: cleanReason.slice(0, 500),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `participants/${participant.uid}`);
  }
}

export async function reviewParticipantCbeAccount(params: {
  participant: Participant;
  decision: Extract<CbeAccountStatus, 'approved' | 'rejected'>;
  reason: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const { participant, decision, reason, actorUid, actorEmail, actorRole } = params;
  const cleanReason =
    reason.trim() ||
    (decision === 'approved'
      ? 'CBE bank account holder name verified against participant legal name and profile.'
      : 'CBE account could not be verified against your full legal name. Please update your CBE account number in Profile.');
  if (decision === 'rejected' && reason.trim().length < 3) {
    throw new Error('Please enter a clear reason when rejecting a CBE account.');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'participants', participant.uid), {
      cbeAccountStatus: decision,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', makeId('notif')), {
      recipientUid: participant.uid,
      category: 'verification',
      title: decision === 'approved' ? 'CBE Account Approved' : 'CBE Account Verification Rejected',
      message: cleanReason.slice(0, 500),
      read: false,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid: participant.uid,
      eventType: `cbe_account_${decision}`,
      summary: `Admin ${decision === 'approved' ? 'approved' : 'rejected'} CBE account (${participant.cbeAccountMasked}): ${cleanReason}`,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
      actorUid,
      actorEmail,
      actorRole,
      action: `cbe_account_${decision}`,
      targetType: 'participant',
      targetId: participant.uid,
      reason: cleanReason.slice(0, 500),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `participants/${participant.uid}`);
  }
}

export async function requestAccountDeletion(uid: string) {
  try {
    const batch = writeBatch(db);
    const nowIso = new Date().toISOString();
    batch.update(doc(db, 'participants', uid), {
      accountStatus: 'deletion_requested',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'participants', uid, 'private', 'contact'), {
      deletionRequestedAt: nowIso,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid: uid,
      eventType: 'deletion_requested',
      summary: 'Participant requested permanent account deletion review.',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `participants/${uid}`);
  }
}

export async function submitTaskProof(params: {
  participant: Participant;
  task: TaskItem;
  proofType: 'telegram_check' | 'screenshot_url' | 'link' | 'text';
  proofValue: string;
  existingSubmissions: TaskSubmission[];
  settings: PlatformSettings;
}) {
  const { participant, task, proofType, proofValue, existingSubmissions, settings } = params;

  if (participant.accountStatus === 'suspended' || participant.accountStatus === 'banned') {
    throw new Error('Your account is currently suspended or banned from submitting new tasks.');
  }

  const completedForTask = existingSubmissions.filter(
    (s) => s.taskId === task.id && (s.status === 'approved' || s.status === 'pending' || s.status === 'appealed'),
  ).length;

  if (completedForTask >= task.maxPerParticipant) {
    throw new Error(`Maximum completions (${task.maxPerParticipant}) reached for this task.`);
  }

  const proofHash = await sha256Hex(proofValue);
  const duplicateProofMatches = existingSubmissions.filter((s) => s.proofHash === proofHash).length;
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const recentSubCount = existingSubmissions.filter((s) => timestampToMs(s.submittedAt) >= tenMinAgo).length + 1;
  const rejectedCount = existingSubmissions.filter((s) => s.status === 'rejected').length;

  const risk = evaluateParticipantRisk({
    duplicateProofMatches,
    submissionsLast10Minutes: recentSubCount,
    rejectedCount,
    referralSpikeCount: 0,
    unverifiedPhoneWithdrawalAttempt: false,
    membershipMismatchCount: 0,
    mediumThreshold: settings.riskMediumThreshold,
    highThreshold: settings.riskHighThreshold,
  });

  const subId = makeId('sub');
  const batch = writeBatch(db);
  batch.set(doc(db, 'submissions', subId), {
    taskId: task.id,
    taskTitle: task.title.slice(0, 120),
    campaignId: task.campaignId,
    participantUid: participant.uid,
    participantId: participant.participantId,
    participantName: participant.fullName,
    proofType,
    proofValue: proofValue.trim().slice(0, 1000),
    proofHash,
    verificationMethod: task.verificationMethod,
    status: 'pending',
    rewardCents: task.rewardCents,
    reviewedByUid: '',
    reviewedByName: '',
    rejectionReason: '',
    appealMessage: '',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'participants', participant.uid), {
    lastActivityAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'activityEvents', makeId('act')), {
    participantUid: participant.uid,
    eventType: 'task_submitted',
    summary: `Submitted proof for "${task.title}" (${proofType}).`,
    createdAt: serverTimestamp(),
  });

  if (risk.score >= settings.riskMediumThreshold) {
    batch.set(doc(db, 'fraudAlerts', makeId('alert')), {
      participantUid: participant.uid,
      participantId: participant.participantId,
      participantName: participant.fullName,
      score: risk.score,
      riskLevel: risk.riskLevel,
      indicators: risk.indicators.slice(0, 10),
      evidence: risk.evidence.slice(0, 1000),
      recommendedAction: risk.recommendedAction.slice(0, 200),
      status: 'open',
      appealNote: '',
      reviewedByUid: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `submissions/${subId}`);
  }
}

export async function appealRejectedSubmission(submissionId: string, participantUid: string, appealMessage: string) {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'submissions', submissionId), {
      status: 'appealed',
      appealMessage: appealMessage.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'activityEvents', makeId('act')), {
      participantUid,
      eventType: 'submission_appealed',
      summary: `Submitted an appeal for rejected task submission (${submissionId}).`,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `submissions/${submissionId}`);
  }
}

export async function createWithdrawalRequest(params: {
  participant: Participant;
  amountCents: number;
  method: WithdrawalMethod;
  accountLabel: string;
  accountNumber: string;
  settings: PlatformSettings;
  existingWithdrawals: WithdrawalRequest[];
}) {
  const { participant, amountCents, method, accountLabel, accountNumber, settings, existingWithdrawals } = params;

  if (participant.accountStatus === 'flagged' || participant.accountStatus === 'suspended' || participant.accountStatus === 'banned') {
    throw new Error('Withdrawals are currently held pending account compliance review.');
  }
  if (amountCents < settings.minWithdrawalCents) {
    throw new Error(`Minimum withdrawal is ETB ${(settings.minWithdrawalCents / 100).toFixed(2)}.`);
  }
  if (amountCents > participant.availableBalanceCents) {
    throw new Error('Requested withdrawal exceeds available balance.');
  }

  const pendingTotal = existingWithdrawals
    .filter((w) => w.status === 'pending' || w.status === 'approved')
    .reduce((acc, w) => acc + w.amountCents, 0);

  if (pendingTotal + amountCents > participant.availableBalanceCents) {
    throw new Error('You already have pending withdrawal requests reserving your available balance.');
  }

  const holdUntilMs = timestampToMs(participant.createdAt) + settings.withdrawalHoldHours * 3600 * 1000;
  if (Date.now() < holdUntilMs) {
    throw new Error(`New accounts have a ${settings.withdrawalHoldHours}-hour review hold before first withdrawal.`);
  }

  const withdrawalId = makeId('wdr');
  const withdrawalRef = `WDR-${Date.now().toString(36).toUpperCase()}`;

  const batch = writeBatch(db);
  batch.set(doc(db, 'withdrawals', withdrawalId), {
    withdrawalRef,
    participantUid: participant.uid,
    participantId: participant.participantId,
    participantName: participant.fullName,
    amountCents,
    method,
    accountLabel: accountLabel.trim().slice(0, 80),
    accountNumber: accountNumber.trim().slice(0, 32),
    accountNumberMasked: maskAccountNumber(accountNumber),
    status: 'pending',
    paymentReference: '',
    actualPaymentDate: '',
    rejectionReason: '',
    processedByUid: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'activityEvents', makeId('act')), {
    participantUid: participant.uid,
    eventType: 'withdrawal_requested',
    summary: `Requested ${method === 'telebirr' ? 'Telebirr' : 'CBE Birr'} withdrawal (${withdrawalRef}) for ETB ${(amountCents / 100).toFixed(2)}.`,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', makeId('notif')), {
    recipientUid: participant.uid,
    category: 'withdrawal',
    title: 'Withdrawal Request Submitted',
    message: `Request ${withdrawalRef} for ETB ${(amountCents / 100).toFixed(2)} is pending Finance review.`,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `withdrawals/${withdrawalId}`);
  }
}

export async function reviewSubmissionTransaction(params: {
  submission: TaskSubmission;
  decision: 'approved' | 'rejected';
  rejectionReason?: string;
  reviewerUid: string;
  reviewerEmail: string;
  reviewerName: string;
  reviewerRole: string;
}) {
  const { submission, decision, rejectionReason, reviewerUid, reviewerEmail, reviewerName, reviewerRole } = params;

  if (decision === 'rejected' && (!rejectionReason || rejectionReason.trim().length < 3)) {
    throw new Error('A clear rejection reason is required.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const subRef = doc(db, 'submissions', submission.id);
      const partRef = doc(db, 'participants', submission.participantUid);
      const taskRef = doc(db, 'tasks', submission.taskId);
      const campRef = doc(db, 'campaigns', submission.campaignId);

      const subSnap = await tx.get(subRef);
      if (!subSnap.exists()) throw new Error('Submission not found.');
      const currentSub = subSnap.data() as TaskSubmission;

      if (currentSub.status !== 'pending' && currentSub.status !== 'appealed') {
        throw new Error(`Submission has already been finalized (${currentSub.status}). Duplicate credits are blocked.`);
      }

      const partSnap = await tx.get(partRef);
      if (!partSnap.exists()) throw new Error('Participant profile not found.');
      const participant = partSnap.data() as Participant;

      const taskSnap = await tx.get(taskRef);
      const campSnap = await tx.get(campRef);

      tx.update(subRef, {
        status: decision,
        reviewedByUid: reviewerUid,
        reviewedByName: reviewerName.slice(0, 100),
        rejectionReason: decision === 'rejected' ? (rejectionReason || '').trim().slice(0, 500) : '',
        updatedAt: serverTimestamp(),
      });

      if (decision === 'approved') {
        const reward = currentSub.rewardCents;
        const nextAvail = participant.availableBalanceCents + reward;
        const nextLifetime = participant.lifetimeEarningsCents + reward;

        tx.update(partRef, {
          availableBalanceCents: nextAvail,
          lifetimeEarningsCents: nextLifetime,
          tasksCompletedCount: participant.tasksCompletedCount + 1,
          activityStatus: participant.tasksCompletedCount + 1 >= 5 ? 'highly_active' : 'active',
          lastActivityAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (taskSnap.exists()) {
          const tData = taskSnap.data() as TaskItem;
          tx.update(taskRef, {
            completionsCount: tData.completionsCount + 1,
            updatedAt: serverTimestamp(),
          });
        }

        if (campSnap.exists()) {
          const cData = campSnap.data() as Campaign;
          tx.update(campRef, {
            allocatedCents: cData.allocatedCents + reward,
            updatedAt: serverTimestamp(),
          });
        }

        const txId = makeId('tx');
        tx.set(doc(db, 'walletTransactions', txId), {
          txRef: `TX-${Date.now().toString(36).toUpperCase()}`,
          participantUid: participant.uid,
          type: 'task_reward',
          direction: 'credit',
          amountCents: reward,
          balanceAfterCents: nextAvail,
          referenceId: submission.id,
          description: `Approved task: ${currentSub.taskTitle}`,
          createdByUid: reviewerUid,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'notifications', makeId('notif')), {
          recipientUid: participant.uid,
          category: 'reward',
          title: 'Task Approved & Reward Credited',
          message: `Your submission for "${currentSub.taskTitle}" was approved. ETB ${(reward / 100).toFixed(2)} has been credited to your wallet.`,
          read: false,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'activityEvents', makeId('act')), {
          participantUid: participant.uid,
          eventType: 'reward_credited',
          summary: `Task "${currentSub.taskTitle}" approved (+ETB ${(reward / 100).toFixed(2)}).`,
          createdAt: serverTimestamp(),
        });
      } else {
        tx.set(doc(db, 'notifications', makeId('notif')), {
          recipientUid: participant.uid,
          category: 'task',
          title: 'Task Submission Rejected',
          message: `Submission for "${currentSub.taskTitle}" was rejected: ${rejectionReason}. You may submit an appeal.`,
          read: false,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'activityEvents', makeId('act')), {
          participantUid: participant.uid,
          eventType: 'task_rejected',
          summary: `Submission for "${currentSub.taskTitle}" rejected: ${rejectionReason}.`,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'adminAuditLogs', makeId('audit')), {
        actorUid: reviewerUid,
        actorEmail: reviewerEmail,
        actorRole: reviewerRole,
        action: `submission_${decision}`,
        targetType: 'submission',
        targetId: submission.id,
        reason: decision === 'rejected' ? (rejectionReason || '').trim() : `Approved task reward for ${participant.participantId}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already been finalized') || err.message.includes('not found'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `submissions/${submission.id}`);
  }
}

export async function processWithdrawalTransaction(params: {
  withdrawal: WithdrawalRequest;
  action: 'approved' | 'paid' | 'rejected';
  paymentReference?: string;
  actualPaymentDate?: string;
  rejectionReason?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const {
    withdrawal,
    action,
    paymentReference,
    actualPaymentDate,
    rejectionReason,
    actorUid,
    actorEmail,
    actorRole,
  } = params;

  if (action === 'paid' && (!paymentReference || !actualPaymentDate)) {
    throw new Error('Payment reference and actual payment date are required to mark a withdrawal paid.');
  }
  if (action === 'rejected' && (!rejectionReason || rejectionReason.trim().length < 3)) {
    throw new Error('A rejection reason is required.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const wRef = doc(db, 'withdrawals', withdrawal.id);
      const pRef = doc(db, 'participants', withdrawal.participantUid);

      const wSnap = await tx.get(wRef);
      if (!wSnap.exists()) throw new Error('Withdrawal request not found.');
      const currentW = wSnap.data() as WithdrawalRequest;

      if (currentW.status === 'paid' || currentW.status === 'rejected') {
        throw new Error(`Withdrawal already finalized (${currentW.status}). Duplicate processing blocked.`);
      }

      const pSnap = await tx.get(pRef);
      if (!pSnap.exists()) throw new Error('Participant record not found.');
      const participant = pSnap.data() as Participant;

      if (action === 'paid') {
        if (participant.availableBalanceCents < currentW.amountCents) {
          throw new Error('Insufficient available balance to complete payout without creating a negative balance.');
        }
        const nextBalance = participant.availableBalanceCents - currentW.amountCents;

        tx.update(pRef, {
          availableBalanceCents: nextBalance,
          updatedAt: serverTimestamp(),
        });

        tx.update(wRef, {
          status: 'paid',
          paymentReference: paymentReference!.trim().slice(0, 80),
          actualPaymentDate: actualPaymentDate!.trim().slice(0, 32),
          processedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });

        tx.set(doc(db, 'walletTransactions', makeId('tx')), {
          txRef: `PAY-${Date.now().toString(36).toUpperCase()}`,
          participantUid: participant.uid,
          type: 'withdrawal_hold',
          direction: 'debit',
          amountCents: currentW.amountCents,
          balanceAfterCents: nextBalance,
          referenceId: withdrawal.id,
          description: `Manual ${currentW.method === 'telebirr' ? 'Telebirr' : 'CBE Birr'} payout (Ref: ${paymentReference})`,
          createdByUid: actorUid,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'notifications', makeId('notif')), {
          recipientUid: participant.uid,
          category: 'withdrawal',
          title: 'Withdrawal Paid',
          message: `Payout of ETB ${(currentW.amountCents / 100).toFixed(2)} via ${currentW.method === 'telebirr' ? 'Telebirr' : 'CBE Birr'} completed (Ref: ${paymentReference}).`,
          read: false,
          createdAt: serverTimestamp(),
        });

        tx.set(doc(db, 'activityEvents', makeId('act')), {
          participantUid: participant.uid,
          eventType: 'payment_completed',
          summary: `Payout ${currentW.withdrawalRef} paid on ${actualPaymentDate} (Ref: ${paymentReference}).`,
          createdAt: serverTimestamp(),
        });
      } else if (action === 'approved') {
        tx.update(wRef, {
          status: 'approved',
          processedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'notifications', makeId('notif')), {
          recipientUid: participant.uid,
          category: 'withdrawal',
          title: 'Withdrawal Approved',
          message: `Withdrawal ${currentW.withdrawalRef} has been approved and queued for manual disbursement.`,
          read: false,
          createdAt: serverTimestamp(),
        });
      } else {
        tx.update(wRef, {
          status: 'rejected',
          rejectionReason: rejectionReason!.trim().slice(0, 400),
          processedByUid: actorUid,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'notifications', makeId('notif')), {
          recipientUid: participant.uid,
          category: 'withdrawal',
          title: 'Withdrawal Rejected',
          message: `Withdrawal ${currentW.withdrawalRef} was rejected: ${rejectionReason}`,
          read: false,
          createdAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'adminAuditLogs', makeId('audit')), {
        actorUid,
        actorEmail,
        actorRole,
        action: `withdrawal_${action}`,
        targetType: 'withdrawal',
        targetId: withdrawal.id,
        reason:
          action === 'paid'
            ? `Recorded manual payment ref ${paymentReference} on ${actualPaymentDate}`
            : action === 'rejected'
              ? rejectionReason!.trim()
              : `Approved withdrawal ${currentW.withdrawalRef}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already finalized') || err.message.includes('Insufficient'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `withdrawals/${withdrawal.id}`);
  }
}

export async function moderateParticipant(params: {
  participant: Participant;
  nextStatus: AccountStatus;
  reason: string;
  moderationNote?: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const { participant, nextStatus, reason, moderationNote, actorUid, actorEmail, actorRole } = params;
  if (!reason || reason.trim().length < 3) {
    throw new Error('A clear administrative reason is required for moderation actions.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'participants', participant.uid), {
    accountStatus: nextStatus,
    activityStatus: nextStatus === 'suspended' || nextStatus === 'banned' ? 'suspended' : participant.activityStatus,
    updatedAt: serverTimestamp(),
  });

  if (moderationNote !== undefined) {
    batch.update(doc(db, 'participants', participant.uid, 'private', 'contact'), {
      moderationNotes: moderationNote.trim().slice(0, 1000),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'activityEvents', makeId('act')), {
    participantUid: participant.uid,
    eventType: 'account_status_changed',
    summary: `Account status updated to "${nextStatus}". Reason: ${reason.trim()}`,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, 'notifications', makeId('notif')), {
    recipientUid: participant.uid,
    category: 'verification',
    title: 'Account Status Updated',
    message: `Your account status is now "${nextStatus}". Note: ${reason.trim()}`,
    read: false,
    createdAt: serverTimestamp(),
  });

  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid,
    actorEmail,
    actorRole,
    action: `participant_status_${nextStatus}`,
    targetType: 'participant',
    targetId: participant.uid,
    reason: reason.trim().slice(0, 500),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `participants/${participant.uid}`);
  }
}

export async function createCampaignRecord(params: {
  title: string;
  description: string;
  status: CampaignStatus;
  targetAudience: string;
  targetCity: string;
  budgetCents: number;
  goals: string;
  startDate: string;
  endDate: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const campaignId = makeId('camp');
  const batch = writeBatch(db);
  batch.set(doc(db, 'campaigns', campaignId), {
    title: params.title.trim().slice(0, 120),
    description: params.description.trim().slice(0, 1500),
    status: params.status,
    targetAudience: params.targetAudience.trim().slice(0, 120),
    targetCity: params.targetCity.trim().slice(0, 60),
    budgetCents: params.budgetCents,
    allocatedCents: 0,
    participantsCount: 0,
    goals: params.goals.trim().slice(0, 500),
    startDate: params.startDate,
    endDate: params.endDate,
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'campaign_created',
    targetType: 'campaign',
    targetId: campaignId,
    reason: `Created campaign "${params.title.trim()}"`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `campaigns/${campaignId}`);
  }
}

export async function updateCampaignStatus(params: {
  campaignId: string;
  status: CampaignStatus;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'campaigns', params.campaignId), {
    status: params.status,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: `campaign_status_${params.status}`,
    targetType: 'campaign',
    targetId: params.campaignId,
    reason: `Updated campaign status to ${params.status}`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `campaigns/${params.campaignId}`);
  }
}

export async function createTaskRecord(params: {
  campaignId: string;
  title: string;
  description: string;
  instructions: string;
  category: TaskCategory;
  rewardCents: number;
  verificationMethod: VerificationMethod;
  telegramChannelUsername: string;
  submissionRequirements: string;
  maxParticipants: number;
  maxPerParticipant: number;
  budgetCents: number;
  startDate: string;
  endDate: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const taskId = makeId('task');
  const batch = writeBatch(db);
  batch.set(doc(db, 'tasks', taskId), {
    campaignId: params.campaignId,
    title: params.title.trim().slice(0, 120),
    description: params.description.trim().slice(0, 1500),
    instructions: params.instructions.trim().slice(0, 2000),
    category: params.category,
    rewardCents: params.rewardCents,
    verificationMethod: params.verificationMethod,
    telegramChannelUsername: params.telegramChannelUsername.trim().slice(0, 80),
    submissionRequirements: params.submissionRequirements.trim().slice(0, 500),
    maxParticipants: params.maxParticipants,
    maxPerParticipant: params.maxPerParticipant,
    completionsCount: 0,
    budgetCents: params.budgetCents,
    status: 'active',
    startDate: params.startDate,
    endDate: params.endDate,
    createdByUid: params.actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'task_created',
    targetType: 'task',
    targetId: taskId,
    reason: `Created task "${params.title.trim()}" (Reward: ETB ${(params.rewardCents / 100).toFixed(2)})`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tasks/${taskId}`);
  }
}

export async function updateTaskStatus(params: {
  taskId: string;
  status: TaskStatus;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'tasks', params.taskId), {
    status: params.status,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: `task_status_${params.status}`,
    targetType: 'task',
    targetId: params.taskId,
    reason: `Changed task status to ${params.status}`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tasks/${params.taskId}`);
  }
}

export async function resolveFraudAlert(params: {
  alert: FraudAlert;
  status: 'reviewing' | 'resolved' | 'dismissed';
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  reason: string;
}) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'fraudAlerts', params.alert.id), {
    status: params.status,
    reviewedByUid: params.actorUid,
    updatedAt: serverTimestamp(),
  });
  if (params.status === 'dismissed') {
    batch.update(doc(db, 'participants', params.alert.participantUid), {
      riskScore: 0,
      riskLevel: 'low',
      updatedAt: serverTimestamp(),
    });
  }
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: `fraud_alert_${params.status}`,
    targetType: 'fraudAlert',
    targetId: params.alert.id,
    reason: params.reason.trim().slice(0, 500),
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `fraudAlerts/${params.alert.id}`);
  }
}

export async function appealFraudAlert(alertId: string, appealNote: string) {
  try {
    await updateDoc(doc(db, 'fraudAlerts', alertId), {
      appealNote: appealNote.trim().slice(0, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `fraudAlerts/${alertId}`);
  }
}

export async function qualifyAndRewardReferral(params: {
  referral: ReferralRecord;
  settings: PlatformSettings;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const { referral, settings, actorUid, actorEmail, actorRole } = params;
  try {
    await runTransaction(db, async (tx) => {
      const refDocRef = doc(db, 'referrals', referral.id);
      const refSnap = await tx.get(refDocRef);
      if (!refSnap.exists()) throw new Error('Referral record not found.');
      const current = refSnap.data() as ReferralRecord;
      if (current.status === 'rewarded') {
        throw new Error('Referral reward has already been credited.');
      }

      const referrerRef = doc(db, 'participants', current.referrerUid);
      const referrerSnap = await tx.get(referrerRef);
      if (!referrerSnap.exists()) throw new Error('Referrer participant not found.');
      const referrer = referrerSnap.data() as Participant;

      const bonus = settings.referralRewardCents;
      const nextAvail = referrer.availableBalanceCents + bonus;

      tx.update(refDocRef, {
        status: 'rewarded',
        rewardCents: bonus,
        updatedAt: serverTimestamp(),
      });

      tx.update(referrerRef, {
        availableBalanceCents: nextAvail,
        lifetimeEarningsCents: referrer.lifetimeEarningsCents + bonus,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletTransactions', makeId('tx')), {
        txRef: `REF-${Date.now().toString(36).toUpperCase()}`,
        participantUid: referrer.uid,
        type: 'referral_bonus',
        direction: 'credit',
        amountCents: bonus,
        balanceAfterCents: nextAvail,
        referenceId: referral.id,
        description: `Verified referral bonus for ${current.referredName}`,
        createdByUid: actorUid,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'notifications', makeId('notif')), {
        recipientUid: referrer.uid,
        category: 'reward',
        title: 'Referral Bonus Credited',
        message: `Your referral (${current.referredName}) qualified. ETB ${(bonus / 100).toFixed(2)} added to your wallet.`,
        read: false,
        createdAt: serverTimestamp(),
      });

      tx.set(doc(db, 'adminAuditLogs', makeId('audit')), {
        actorUid,
        actorEmail,
        actorRole,
        action: 'referral_rewarded',
        targetType: 'referral',
        targetId: referral.id,
        reason: `Verified referral bonus for ${referrer.participantId}`,
        createdAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `referrals/${referral.id}`);
  }
}

export async function createSupportTicket(participant: Participant, subject: string, message: string) {
  const id = makeId('tkt');
  try {
    await setDoc(doc(db, 'supportTickets', id), {
      participantUid: participant.uid,
      participantName: participant.fullName,
      subject: subject.trim().slice(0, 120),
      message: message.trim().slice(0, 1500),
      status: 'open',
      adminReply: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `supportTickets/${id}`);
  }
}

export async function replySupportTicket(params: {
  ticket: SupportTicket;
  status: 'open' | 'in_progress' | 'resolved';
  adminReply: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'supportTickets', params.ticket.id), {
    status: params.status,
    adminReply: params.adminReply.trim().slice(0, 1000),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', makeId('notif')), {
    recipientUid: params.ticket.participantUid,
    category: 'announcement',
    title: `Support Ticket Update: ${params.ticket.subject}`,
    message: params.adminReply.trim().slice(0, 500),
    read: false,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: `support_ticket_${params.status}`,
    targetType: 'supportTicket',
    targetId: params.ticket.id,
    reason: `Responded to ticket "${params.ticket.subject}"`,
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${params.ticket.id}`);
  }
}

export async function upsertStaffAdmin(params: {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  status: 'active' | 'disabled';
  actorUid: string;
  actorEmail: string;
  actorRole: string;
}) {
  const cleanUid = params.uid.trim();
  const existing = await getDoc(doc(db, 'admins', cleanUid));
  const batch = writeBatch(db);
  if (existing.exists()) {
    batch.update(doc(db, 'admins', cleanUid), {
      displayName: params.displayName.trim().slice(0, 100),
      role: params.role,
      status: params.status,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      email: params.email.trim().slice(0, 160),
      displayName: params.displayName.trim().slice(0, 100),
      role: params.role,
      status: params.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await logAdminAudit({
    actorUid: params.actorUid,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: existing.exists() ? 'admin_role_updated' : 'admin_created',
    targetType: 'admin',
    targetId: cleanUid,
    reason: `Assigned role ${params.role} (${params.status}) to ${params.email}`,
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${cleanUid}`);
  }
}

export async function savePlatformSettings(
  next: Omit<PlatformSettings, 'updatedAt'>,
  actor: { uid: string; email: string; role: string },
) {
  try {
    await setDoc(doc(db, 'settings', 'global'), {
      ...next,
      updatedAt: serverTimestamp(),
    });
    await logAdminAudit({
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'settings_updated',
      targetType: 'settings',
      targetId: 'global',
      reason: `Updated withdrawal/activity/risk thresholds (minWithdrawal=${next.minWithdrawalCents})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/global');
  }
}

export async function markNotificationRead(id: string) {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function loadParticipantPiiForAdmin(uid: string): Promise<ParticipantPrivatePii | null> {
  try {
    const snap = await getDoc(doc(db, 'participants', uid, 'private', 'contact'));
    return snap.exists() ? (snap.data() as ParticipantPrivatePii) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `participants/${uid}/private/contact`);
  }
}

export async function loadParticipantPiiBatchForAdmin(
  uids: string[],
): Promise<{ data: Record<string, ParticipantPrivatePii>; errors: string[] }> {
  const uniqueUids = [...new Set(uids.filter(Boolean))].slice(0, 200);
  const entries: Array<[string, ParticipantPrivatePii]> = [];
  const errors: string[] = [];
  const CHUNK = 20;
  for (let i = 0; i < uniqueUids.length; i += CHUNK) {
    const chunk = uniqueUids.slice(i, i + CHUNK);
    const settled = await Promise.allSettled(
      chunk.map(async (uid) => {
        const snap = await getDoc(doc(db, 'participants', uid, 'private', 'contact'));
        return snap.exists() ? ([uid, snap.data() as ParticipantPrivatePii] as const) : null;
      }),
    );
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        entries.push([item.value[0], item.value[1]]);
      } else if (item.status === 'rejected') {
        errors.push(item.reason instanceof Error ? item.reason.message : String(item.reason));
      }
    }
  }
  return { data: Object.fromEntries(entries), errors };
}

export async function seedDevelopmentData(actor: { uid: string; email: string; role: string }) {
  const batch = writeBatch(db);

  // Settings
  batch.set(doc(db, 'settings', 'global'), {
    ...DEFAULT_PLATFORM_SETTINGS,
    updatedAt: serverTimestamp(),
  });

  // 2 Campaigns
  const camp1 = 'camp_kenfen_launch_2026';
  const camp2 = 'camp_addis_builders_sprint';
  batch.set(doc(db, 'campaigns', camp1), {
    title: 'KenFen-Tech Community Launch Wave',
    description: 'Grow verified Ethiopian developer and tech enthusiast channels across Telegram and social platforms.',
    status: 'published',
    targetAudience: 'Ethiopian Tech Community & University Developers',
    targetCity: 'All Ethiopia',
    budgetCents: 2500000,
    allocatedCents: 35000,
    participantsCount: 4,
    goals: 'Reach 5,000 verified Telegram members and 1,000 active contributors.',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'campaigns', camp2), {
    title: 'Addis Ababa & Regional Builders Sprint',
    description: 'Share KenFen-Tech engineering updates and onboard regional tech communities.',
    status: 'published',
    targetAudience: 'Addis Ababa, Adama, Hawassa, Bahir Dar Builders',
    targetCity: 'Addis Ababa',
    budgetCents: 1500000,
    allocatedCents: 15000,
    participantsCount: 2,
    goals: 'Drive authentic peer referrals and technical survey responses.',
    startDate: '2026-12-05',
    endDate: '2027-02-15',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 4 Tasks
  const t1 = 'task_tg_channel_join';
  const t2 = 'task_social_share_linkedin';
  const t3 = 'task_product_feedback_survey';
  const t4 = 'task_tg_builders_group';
  batch.set(doc(db, 'tasks', t1), {
    campaignId: camp1,
    title: 'Join Official @KenFenTech Telegram Channel',
    description: 'Join the official KenFen-Tech Telegram announcement channel and verify active membership.',
    instructions: '1. Join @KenFenTech on Telegram. 2. Add your @username in your profile or submit your join confirmation.',
    category: 'telegram_channel',
    rewardCents: 5000,
    verificationMethod: 'telegram_membership',
    telegramChannelUsername: '@KenFenTech',
    submissionRequirements: 'Live getChatMember verification or membership confirmation ID.',
    maxParticipants: 2000,
    maxPerParticipant: 1,
    completionsCount: 2,
    budgetCents: 1000000,
    status: 'active',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tasks', t2), {
    campaignId: camp1,
    title: 'Share KenFen-Tech Launch Post on LinkedIn or X',
    description: 'Publish an authentic post introducing KenFen-Tech with your personal referral link.',
    instructions: 'Share a public post mentioning @KenFenTech and submit the direct post URL for reviewer approval.',
    category: 'social_promotion',
    rewardCents: 15000,
    verificationMethod: 'manual_proof',
    telegramChannelUsername: '',
    submissionRequirements: 'Direct public post URL (https://...) showing your mention.',
    maxParticipants: 500,
    maxPerParticipant: 1,
    completionsCount: 1,
    budgetCents: 750000,
    status: 'active',
    startDate: '2026-12-01',
    endDate: '2027-01-31',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tasks', t3), {
    campaignId: camp2,
    title: 'Complete Ethiopian Developer Ecosystem Survey',
    description: 'Provide honest feedback on local fintech & developer tooling priorities.',
    instructions: 'Submit a concise summary (min 30 chars) of the top engineering challenge you face in Ethiopia.',
    category: 'survey',
    rewardCents: 10000,
    verificationMethod: 'manual_proof',
    telegramChannelUsername: '',
    submissionRequirements: 'Written text response describing tooling priorities.',
    maxParticipants: 400,
    maxPerParticipant: 1,
    completionsCount: 0,
    budgetCents: 400000,
    status: 'active',
    startDate: '2026-12-05',
    endDate: '2027-02-15',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'tasks', t4), {
    campaignId: camp2,
    title: 'Join KenFen Builders Community Group',
    description: 'Participate in weekly engineering Q&As in our Telegram builders group.',
    instructions: 'Join @KenFenBuilders and introduce your city and tech stack.',
    category: 'telegram_group',
    rewardCents: 7500,
    verificationMethod: 'telegram_membership',
    telegramChannelUsername: '@KenFenBuilders',
    submissionRequirements: 'Telegram group membership verification.',
    maxParticipants: 1000,
    maxPerParticipant: 1,
    completionsCount: 0,
    budgetCents: 750000,
    status: 'active',
    startDate: '2026-12-05',
    endDate: '2027-02-15',
    createdByUid: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 4 Sample Dev Participants across Ethiopian cities
  const sampleParticipants = [
    {
      uid: 'dev_part_addis_01',
      participantId: 'KF-ET-AD0101',
      fullName: 'Abebe Bikila Tadesse',
      city: 'Addis Ababa',
      tgId: '510020101',
      tgUser: 'abebe_dev',
      phone: '+251911203040',
      cbe: '1000248910321',
      lat: 9.0192,
      lng: 38.7525,
      avail: 20000,
      life: 20000,
      tasks: 5,
      act: 'highly_active',
      risk: 10,
      riskLvl: 'low',
    },
    {
      uid: 'dev_part_hawassa_02',
      participantId: 'KF-ET-HW0202',
      fullName: 'Tigist Hailemariam',
      city: 'Hawassa',
      tgId: '510020202',
      tgUser: 'tigist_h',
      phone: '+251922405060',
      cbe: '1000395120448',
      lat: 7.0504,
      lng: 38.4955,
      avail: 15000,
      life: 15000,
      tasks: 2,
      act: 'active',
      risk: 15,
      riskLvl: 'low',
    },
    {
      uid: 'dev_part_bahirdar_03',
      participantId: 'KF-ET-BD0303',
      fullName: 'Dawit Mekonnen',
      city: 'Bahir Dar',
      tgId: '510020303',
      tgUser: 'dawit_bd',
      phone: '+251711889900',
      cbe: '1000511890212',
      lat: 0,
      lng: 0,
      avail: 5000,
      life: 5000,
      tasks: 1,
      act: 'active',
      risk: 45,
      riskLvl: 'medium',
    },
    {
      uid: 'dev_part_adama_04',
      participantId: 'KF-ET-AM0404',
      fullName: 'Meron Girma Bekele',
      city: 'Adama',
      tgId: '510020404',
      tgUser: 'meron_g',
      phone: '+251933708090',
      cbe: '1000674321980',
      lat: 8.54,
      lng: 39.27,
      avail: 0,
      life: 0,
      tasks: 0,
      act: 'new',
      risk: 0,
      riskLvl: 'low',
    },
  ] as const;

  for (const sp of sampleParticipants) {
    const hasLoc = Number(sp.lat) !== 0 && Number(sp.lng) !== 0;
    batch.set(doc(db, 'participants', sp.uid), {
      uid: sp.uid,
      participantId: sp.participantId,
      fullName: sp.fullName,
      city: sp.city,
      telegramUserId: sp.tgId,
      telegramUsername: sp.tgUser,
      phoneNumberMasked: maskPhoneNumber(sp.phone),
      phoneVerified: false,
      phoneVerificationMode: 'unverified',
      cbeAccountNumber: sp.cbe,
      cbeAccountMasked: maskAccountNumber(sp.cbe),
      cbeAccountStatus: sp.uid === 'dev_part_addis_01' ? 'approved' : 'pending_review',
      locationStatus: hasLoc ? 'captured' : 'disabled',
      kycPhotoStatus: 'not_submitted',
      accountStatus: sp.risk >= 30 ? 'flagged' : 'active',
      activityStatus: sp.act,
      riskScore: sp.risk,
      riskLevel: sp.riskLvl,
      referralCode: sp.participantId.replace('KF-ET-', 'KF'),
      referredByUid: '',
      availableBalanceCents: sp.avail,
      pendingBalanceCents: 0,
      lifetimeEarningsCents: sp.life,
      challengesJoinedCount: 2,
      tasksCompletedCount: sp.tasks,
      preferredLocale: 'en',
      lastActivityAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'participants', sp.uid, 'private', 'contact'), {
      uid: sp.uid,
      phoneE164: sp.phone,
      cbeAccountNumber: sp.cbe,
      locationLat: sp.lat,
      locationLng: sp.lng,
      locationAccuracyMeters: hasLoc ? 18 : 0,
      locationCapturedAt: hasLoc ? new Date().toISOString() : '',
      email: `${sp.tgUser}@example.et`,
      termsVersion: 'v2026.1',
      termsAcceptedAt: serverTimestamp(),
      privacyVersion: 'v2026.1',
      privacyAcceptedAt: serverTimestamp(),
      deletionRequestedAt: '',
      moderationNotes: '',
      updatedAt: serverTimestamp(),
    });
  }

  // 2 Sample Submissions for Review Queue
  batch.set(doc(db, 'submissions', 'dev_sub_pending_01'), {
    taskId: t2,
    taskTitle: 'Share KenFen-Tech Launch Post on LinkedIn or X',
    campaignId: camp1,
    participantUid: 'dev_part_hawassa_02',
    participantId: 'KF-ET-HW0202',
    participantName: 'Tigist Hailemariam',
    proofType: 'link',
    proofValue: 'https://linkedin.com/posts/tigist-h-kenfen-tech-launch-et',
    proofHash: 'dev_hash_01',
    verificationMethod: 'manual_proof',
    status: 'pending',
    rewardCents: 15000,
    reviewedByUid: '',
    reviewedByName: '',
    rejectionReason: '',
    appealMessage: '',
    submittedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1 Sample Withdrawal Request
  batch.set(doc(db, 'withdrawals', 'dev_wdr_pending_01'), {
    withdrawalRef: 'WDR-DEV-001',
    participantUid: 'dev_part_addis_01',
    participantId: 'KF-ET-AD0101',
    participantName: 'Abebe Bikila Tadesse',
    amountCents: 15000,
    method: 'telebirr',
    accountLabel: 'Abebe Bikila Tadesse',
    accountNumber: '+251911203040',
    accountNumberMasked: '•••• 3040',
    status: 'pending',
    paymentReference: '',
    actualPaymentDate: '',
    rejectionReason: '',
    processedByUid: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // 1 Sample Fraud Alert
  batch.set(doc(db, 'fraudAlerts', 'dev_alert_01'), {
    participantUid: 'dev_part_bahirdar_03',
    participantId: 'KF-ET-BD0303',
    participantName: 'Dawit Mekonnen',
    score: 45,
    riskLevel: 'medium',
    indicators: ['Rapid Submission Burst', 'Repeated Rejected Proofs'],
    evidence: '3 task submissions recorded within 10 minutes; 2 prior proofs rejected.',
    recommendedAction: 'Require manual proof inspection before approving pending rewards.',
    status: 'open',
    appealNote: '',
    reviewedByUid: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'adminAuditLogs', makeId('audit')), {
    actorUid: actor.uid,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: 'dev_seed_initialized',
    targetType: 'system',
    targetId: 'development_seed',
    reason: 'Admin initialized development sample dataset via opt-in control.',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'dev_seed');
  }
}

export async function fetchAllAdminCollections() {
  const [
    participantsSnap,
    campaignsSnap,
    tasksSnap,
    submissionsSnap,
    withdrawalsSnap,
    fraudAlertsSnap,
    auditLogsSnap,
    referralsSnap,
    ticketsSnap,
    adminsSnap,
    transactionsSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'participants'), orderBy('createdAt', 'desc'), limit(200))),
    getDocs(query(collection(db, 'campaigns'), orderBy('createdAt', 'desc'), limit(100))),
    getDocs(query(collection(db, 'tasks'), orderBy('createdAt', 'desc'), limit(150))),
    getDocs(query(collection(db, 'submissions'), orderBy('submittedAt', 'desc'), limit(200))),
    getDocs(query(collection(db, 'withdrawals'), orderBy('createdAt', 'desc'), limit(200))),
    getDocs(query(collection(db, 'fraudAlerts'), orderBy('createdAt', 'desc'), limit(150))),
    getDocs(query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(200))),
    getDocs(query(collection(db, 'referrals'), orderBy('createdAt', 'desc'), limit(200))),
    getDocs(query(collection(db, 'supportTickets'), orderBy('createdAt', 'desc'), limit(150))),
    getDocs(query(collection(db, 'admins'), limit(50))),
    getDocs(query(collection(db, 'walletTransactions'), orderBy('createdAt', 'desc'), limit(200))),
  ]);

  return {
    participants: participantsSnap.docs.map((d) => d.data() as Participant),
    campaigns: campaignsSnap.docs.map((d) => ({ ...(d.data() as Omit<Campaign, 'id'>), id: d.id })),
    tasks: tasksSnap.docs.map((d) => ({ ...(d.data() as Omit<TaskItem, 'id'>), id: d.id })),
    submissions: submissionsSnap.docs.map((d) => ({ ...(d.data() as Omit<TaskSubmission, 'id'>), id: d.id })),
    withdrawals: withdrawalsSnap.docs.map((d) => ({ ...(d.data() as Omit<WithdrawalRequest, 'id'>), id: d.id })),
    fraudAlerts: fraudAlertsSnap.docs.map((d) => ({ ...(d.data() as Omit<FraudAlert, 'id'>), id: d.id })),
    auditLogs: auditLogsSnap.docs.map((d) => ({ ...(d.data() as Omit<AdminAuditLog, 'id'>), id: d.id })),
    referrals: referralsSnap.docs.map((d) => ({ ...(d.data() as Omit<ReferralRecord, 'id'>), id: d.id })),
    tickets: ticketsSnap.docs.map((d) => ({ ...(d.data() as Omit<SupportTicket, 'id'>), id: d.id })),
    admins: adminsSnap.docs.map((d) => d.data() as AdminUser),
    transactions: transactionsSnap.docs.map((d) => ({ ...(d.data() as Omit<WalletTransaction, 'id'>), id: d.id })),
  };
}

export async function fetchParticipantPortalData(uid: string) {
  const [
    campaignsSnap,
    tasksSnap,
    submissionsSnap,
    transactionsSnap,
    withdrawalsSnap,
    referralsSnap,
    notificationsSnap,
    activitySnap,
    ticketsSnap,
    alertsSnap,
    privateSnap,
    photosSnap,
  ] = await Promise.all([
    getDocs(query(collection(db, 'campaigns'), where('status', 'in', ['published', 'paused', 'ended']), limit(50))),
    getDocs(query(collection(db, 'tasks'), where('status', 'in', ['active', 'paused', 'closed']), limit(100))),
    getDocs(query(collection(db, 'submissions'), where('participantUid', '==', uid), limit(100))),
    getDocs(query(collection(db, 'walletTransactions'), where('participantUid', '==', uid), limit(100))),
    getDocs(query(collection(db, 'withdrawals'), where('participantUid', '==', uid), limit(50))),
    getDocs(query(collection(db, 'referrals'), where('referrerUid', '==', uid), limit(100))),
    getDocs(query(collection(db, 'notifications'), where('recipientUid', '==', uid), limit(50))),
    getDocs(query(collection(db, 'activityEvents'), where('participantUid', '==', uid), limit(50))),
    getDocs(query(collection(db, 'supportTickets'), where('participantUid', '==', uid), limit(50))),
    getDocs(query(collection(db, 'fraudAlerts'), where('participantUid', '==', uid), limit(25))),
    getDoc(doc(db, 'participants', uid, 'private', 'contact')),
    getDoc(doc(db, 'participants', uid, 'private', 'photos')),
  ]);

  const sortByCreatedDesc = <T extends { createdAt?: unknown; submittedAt?: unknown }>(arr: T[]) =>
    [...arr].sort((a, b) => timestampToMs(b.createdAt ?? b.submittedAt) - timestampToMs(a.createdAt ?? a.submittedAt));

  return {
    campaigns: campaignsSnap.docs.map((d) => ({ ...(d.data() as Omit<Campaign, 'id'>), id: d.id })),
    tasks: tasksSnap.docs.map((d) => ({ ...(d.data() as Omit<TaskItem, 'id'>), id: d.id })),
    submissions: sortByCreatedDesc(
      submissionsSnap.docs.map((d) => ({ ...(d.data() as Omit<TaskSubmission, 'id'>), id: d.id })),
    ),
    transactions: sortByCreatedDesc(
      transactionsSnap.docs.map((d) => ({ ...(d.data() as Omit<WalletTransaction, 'id'>), id: d.id })),
    ),
    withdrawals: sortByCreatedDesc(
      withdrawalsSnap.docs.map((d) => ({ ...(d.data() as Omit<WithdrawalRequest, 'id'>), id: d.id })),
    ),
    referrals: sortByCreatedDesc(
      referralsSnap.docs.map((d) => ({ ...(d.data() as Omit<ReferralRecord, 'id'>), id: d.id })),
    ),
    notifications: sortByCreatedDesc(
      notificationsSnap.docs.map((d) => ({ ...(d.data() as Omit<NotificationItem, 'id'>), id: d.id })),
    ),
    activityEvents: sortByCreatedDesc(
      activitySnap.docs.map((d) => ({ ...(d.data() as Omit<ActivityEvent, 'id'>), id: d.id })),
    ),
    tickets: sortByCreatedDesc(
      ticketsSnap.docs.map((d) => ({ ...(d.data() as Omit<SupportTicket, 'id'>), id: d.id })),
    ),
    fraudAlerts: sortByCreatedDesc(
      alertsSnap.docs.map((d) => ({ ...(d.data() as Omit<FraudAlert, 'id'>), id: d.id })),
    ),
    privatePii: privateSnap.exists() ? (privateSnap.data() as ParticipantPrivatePii) : null,
    photos: photosSnap.exists() ? (photosSnap.data() as ParticipantPhotos) : null,
  };
}

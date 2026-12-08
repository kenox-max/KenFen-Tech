export type AdminRole = 'super_admin' | 'task_reviewer' | 'payment_manager' | 'community_manager';

export type AccountStatus = 'active' | 'flagged' | 'suspended' | 'banned' | 'deletion_requested';
export type ActivityStatus = 'new' | 'active' | 'highly_active' | 'inactive' | 'dormant' | 'suspended';
export type RiskLevel = 'low' | 'medium' | 'high';

export type CampaignStatus = 'draft' | 'published' | 'paused' | 'ended' | 'archived';
export type TaskCategory =
  | 'telegram_channel'
  | 'telegram_group'
  | 'social_promotion'
  | 'content_sharing'
  | 'referral'
  | 'survey'
  | 'special_challenge';
export type VerificationMethod = 'telegram_membership' | 'manual_proof' | 'automated_hook';
export type TaskStatus = 'active' | 'paused' | 'closed';
export type SubmissionStatus = 'pending' | 'approved' | 'rejected' | 'appealed';
export type WithdrawalMethod = 'telebirr' | 'cbe_birr';
export type WithdrawalStatus = 'pending' | 'approved' | 'paid' | 'rejected';

export interface AdminUser {
  uid: string;
  email: string;
  displayName: string;
  role: AdminRole;
  status: 'active' | 'disabled';
  createdAt: unknown;
  updatedAt: unknown;
}

export type LocationStatus = 'captured' | 'disabled' | 'unavailable';
export type KycPhotoStatus = 'not_submitted' | 'pending_review' | 'approved' | 'retake_requested';
export type CbeAccountStatus = 'pending_review' | 'approved' | 'rejected';

export interface Participant {
  uid: string;
  participantId: string;
  fullName: string;
  city: string;
  telegramUserId: string;
  telegramUsername: string;
  phoneNumberMasked: string;
  phoneVerified: boolean;
  phoneVerificationMode: 'unverified' | 'development_otp' | 'sms_provider';
  cbeAccountNumber?: string;
  cbeAccountMasked: string;
  cbeAccountStatus?: CbeAccountStatus;
  locationStatus: LocationStatus;
  kycPhotoStatus: KycPhotoStatus;
  accountStatus: AccountStatus;
  activityStatus: ActivityStatus;
  riskScore: number;
  riskLevel: RiskLevel;
  referralCode: string;
  referredByUid: string;
  availableBalanceCents: number;
  pendingBalanceCents: number;
  lifetimeEarningsCents: number;
  challengesJoinedCount: number;
  tasksCompletedCount: number;
  preferredLocale: 'en' | 'am';
  lastActivityAt: unknown;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ParticipantPrivatePii {
  uid: string;
  phoneE164: string;
  cbeAccountNumber: string;
  locationLat: number;
  locationLng: number;
  locationAccuracyMeters: number;
  locationCapturedAt: string;
  email: string;
  termsVersion: string;
  termsAcceptedAt: unknown;
  privacyVersion: string;
  privacyAcceptedAt: unknown;
  deletionRequestedAt: string;
  moderationNotes: string;
  updatedAt: unknown;
}

export interface ParticipantPhotos {
  uid: string;
  frontPhotoDataUrl: string;
  leftEarPhotoDataUrl: string;
  rightEarPhotoDataUrl: string;
  profilePhotoDataUrl: string;
  capturedAt: string;
  updatedAt: unknown;
}

export interface Campaign {
  id: string;
  title: string;
  description: string;
  status: CampaignStatus;
  targetAudience: string;
  targetCity: string;
  budgetCents: number;
  allocatedCents: number;
  participantsCount: number;
  goals: string;
  startDate: string;
  endDate: string;
  createdByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface TaskItem {
  id: string;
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
  completionsCount: number;
  budgetCents: number;
  status: TaskStatus;
  startDate: string;
  endDate: string;
  createdByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface TaskSubmission {
  id: string;
  taskId: string;
  taskTitle: string;
  campaignId: string;
  participantUid: string;
  participantId: string;
  participantName: string;
  proofType: 'telegram_check' | 'screenshot_url' | 'link' | 'text';
  proofValue: string;
  proofHash: string;
  verificationMethod: VerificationMethod;
  status: SubmissionStatus;
  rewardCents: number;
  reviewedByUid: string;
  reviewedByName: string;
  rejectionReason: string;
  appealMessage: string;
  submittedAt: unknown;
  updatedAt: unknown;
}

export interface WalletTransaction {
  id: string;
  txRef: string;
  participantUid: string;
  type: 'task_reward' | 'referral_bonus' | 'withdrawal_hold' | 'withdrawal_refund' | 'admin_adjustment';
  direction: 'credit' | 'debit';
  amountCents: number;
  balanceAfterCents: number;
  referenceId: string;
  description: string;
  createdByUid: string;
  createdAt: unknown;
}

export interface WithdrawalRequest {
  id: string;
  withdrawalRef: string;
  participantUid: string;
  participantId: string;
  participantName: string;
  amountCents: number;
  method: WithdrawalMethod;
  accountLabel: string;
  accountNumber?: string;
  accountNumberMasked: string;
  status: WithdrawalStatus;
  paymentReference: string;
  actualPaymentDate: string;
  rejectionReason: string;
  processedByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ReferralRecord {
  id: string;
  referrerUid: string;
  referredUid: string;
  referredName: string;
  referralCode: string;
  status: 'pending_verification' | 'qualified' | 'rewarded' | 'rejected';
  rewardCents: number;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface NotificationItem {
  id: string;
  recipientUid: string;
  category: 'challenge' | 'task' | 'reward' | 'withdrawal' | 'verification' | 'announcement';
  title: string;
  message: string;
  read: boolean;
  createdAt: unknown;
}

export interface FraudAlert {
  id: string;
  participantUid: string;
  participantId: string;
  participantName: string;
  score: number;
  riskLevel: RiskLevel;
  indicators: string[];
  evidence: string;
  recommendedAction: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  appealNote: string;
  reviewedByUid: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface ActivityEvent {
  id: string;
  participantUid: string;
  eventType: string;
  summary: string;
  createdAt: unknown;
}

export interface AdminAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  reason: string;
  createdAt: unknown;
}

export interface SupportTicket {
  id: string;
  participantUid: string;
  participantName: string;
  subject: string;
  message: string;
  status: 'open' | 'in_progress' | 'resolved';
  adminReply: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface PlatformSettings {
  minWithdrawalCents: number;
  withdrawalHoldHours: number;
  referralRewardCents: number;
  maxReferralsPerUser: number;
  activeDaysThreshold: number;
  highlyActiveTasksThreshold: number;
  dormantDaysThreshold: number;
  riskMediumThreshold: number;
  riskHighThreshold: number;
  termsVersion: string;
  privacyVersion: string;
  updatedAt: unknown;
}

export const DEFAULT_PLATFORM_SETTINGS: Omit<PlatformSettings, 'updatedAt'> = {
  minWithdrawalCents: 10000, // ETB 100.00
  withdrawalHoldHours: 24,
  referralRewardCents: 2500, // ETB 25.00
  maxReferralsPerUser: 50,
  activeDaysThreshold: 30,
  highlyActiveTasksThreshold: 5,
  dormantDaysThreshold: 60,
  riskMediumThreshold: 30,
  riskHighThreshold: 60,
  termsVersion: 'v2026.1',
  privacyVersion: 'v2026.1',
};

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}


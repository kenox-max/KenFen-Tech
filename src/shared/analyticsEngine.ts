export type ActivityClassification =
  | 'new'
  | 'active'
  | 'highly_active'
  | 'inactive'
  | 'dormant'
  | 'suspended';

export interface ActivityThresholds {
  activeDaysThreshold: number;
  highlyActiveTasksThreshold: number;
  dormantDaysThreshold: number;
}

export interface ActivityComputableParticipant {
  participantId: string;
  fullName: string;
  city: string;
  telegramUsername: string;
  accountStatus: string;
  phoneVerified: boolean;
  tasksCompletedCount: number;
  challengesJoinedCount: number;
  lifetimeEarningsCents: number;
  riskScore: number;
  lastActivityAtMs: number;
  createdAtMs: number;
}

export function classifyParticipantActivity(
  participant: ActivityComputableParticipant,
  thresholds: ActivityThresholds,
  nowMs: number = Date.now(),
): ActivityClassification {
  if (participant.accountStatus === 'suspended' || participant.accountStatus === 'banned') {
    return 'suspended';
  }

  const msPerDay = 24 * 60 * 60 * 1000;
  const daysSinceActivity = Math.max(0, (nowMs - participant.lastActivityAtMs) / msPerDay);
  const daysSinceJoin = Math.max(0, (nowMs - participant.createdAtMs) / msPerDay);

  if (daysSinceJoin <= 7 && participant.tasksCompletedCount === 0) {
    return 'new';
  }

  if (daysSinceActivity <= thresholds.activeDaysThreshold) {
    if (participant.tasksCompletedCount >= thresholds.highlyActiveTasksThreshold) {
      return 'highly_active';
    }
    return 'active';
  }

  if (daysSinceActivity <= thresholds.dormantDaysThreshold) {
    return 'inactive';
  }

  return 'dormant';
}

function escapeCsvCell(value: string | number | boolean): string {
  const str = String(value ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Generates a privacy-safe analytics CSV export.
 * Explicitly omits personal phone numbers, email addresses, and raw E.164 identifiers.
 */
export function buildPrivacySafeAnalyticsCsv(
  rows: Array<{
    participantId: string;
    city: string;
    accountStatus: string;
    activityStatus: string;
    phoneVerified: boolean;
    challengesJoinedCount: number;
    tasksCompletedCount: number;
    lifetimeEarningsEtb: string;
    riskScore: number;
  }>,
): string {
  const headers = [
    'Participant ID',
    'City',
    'Account Status',
    'Activity Tier',
    'Phone Verified',
    'Challenges Joined',
    'Tasks Completed',
    'Lifetime Earnings (ETB)',
    'Risk Score',
  ];

  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) =>
      [
        r.participantId,
        r.city,
        r.accountStatus,
        r.activityStatus,
        r.phoneVerified ? 'Yes' : 'No',
        r.challengesJoinedCount,
        r.tasksCompletedCount,
        r.lifetimeEarningsEtb,
        r.riskScore,
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ];

  return lines.join('\n');
}

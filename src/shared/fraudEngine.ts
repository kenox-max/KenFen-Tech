export interface RiskSignalInput {
  duplicateProofMatches: number;
  submissionsLast10Minutes: number;
  rejectedCount: number;
  referralSpikeCount: number;
  unverifiedPhoneWithdrawalAttempt: boolean;
  membershipMismatchCount: number;
  mediumThreshold?: number;
  highThreshold?: number;
}

export interface RiskAssessmentResult {
  score: number;
  riskLevel: 'low' | 'medium' | 'high';
  indicators: string[];
  evidence: string;
  recommendedAction: string;
}

/**
 * Explainable risk-scoring engine (0-100).
 * Never auto-bans permanently: flags accounts for human review with concrete evidence.
 */
export function evaluateParticipantRisk(input: RiskSignalInput): RiskAssessmentResult {
  let score = 0;
  const indicators: string[] = [];
  const evidenceParts: string[] = [];

  if (input.duplicateProofMatches > 0) {
    score += 35;
    indicators.push('Duplicate Proof Hash');
    evidenceParts.push(`${input.duplicateProofMatches} prior submission(s) share an identical proof hash.`);
  }

  if (input.submissionsLast10Minutes >= 3) {
    score += 25;
    indicators.push('Rapid Submission Burst');
    evidenceParts.push(`${input.submissionsLast10Minutes} task submissions recorded within 10 minutes.`);
  }

  if (input.rejectedCount >= 2) {
    score += 15;
    indicators.push('Repeated Rejected Proofs');
    evidenceParts.push(`${input.rejectedCount} submissions previously rejected for invalid proof.`);
  }

  if (input.referralSpikeCount >= 5) {
    score += 20;
    indicators.push('Suspicious Referral Velocity');
    evidenceParts.push(`${input.referralSpikeCount} unverified or clustered referrals detected.`);
  }

  if (input.unverifiedPhoneWithdrawalAttempt) {
    score += 15;
    indicators.push('Unverified Withdrawal Attempt');
    evidenceParts.push('Attempted withdrawal prior to completing phone verification.');
  }

  if (input.membershipMismatchCount > 0) {
    score += 15;
    indicators.push('Channel Membership Inconsistency');
    evidenceParts.push(`${input.membershipMismatchCount} Telegram getChatMember check(s) returned non-member.`);
  }

  const clampedScore = Math.max(0, Math.min(100, score));
  const mediumThreshold = input.mediumThreshold ?? 30;
  const highThreshold = input.highThreshold ?? 60;

  let riskLevel: 'low' | 'medium' | 'high' = 'low';
  let recommendedAction = 'No action required; continue normal monitoring.';

  if (clampedScore >= highThreshold) {
    riskLevel = 'high';
    recommendedAction = 'Place temporary withdrawal hold and assign to Senior Reviewer for human verification.';
  } else if (clampedScore >= mediumThreshold) {
    riskLevel = 'medium';
    recommendedAction = 'Require manual proof inspection before approving pending rewards.';
  }

  return {
    score: clampedScore,
    riskLevel,
    indicators: indicators.length > 0 ? indicators : ['Baseline Nominal'],
    evidence: evidenceParts.length > 0 ? evidenceParts.join(' ') : 'No suspicious activity signals triggered.',
    recommendedAction,
  };
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Briefcase,
  Camera,
  CheckCircle2,
  Copy,
  CreditCard,
  Database,
  Download,
  FileCheck2,
  Landmark,
  LogOut,
  MapPin,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sun,
  Users,
} from 'lucide-react';
import { buildPrivacySafeAnalyticsCsv, classifyParticipantActivity } from '../shared/analyticsEngine.ts';
import { ETHIOPIAN_CITIES, formatEtbCents, parseEtbToCents } from '../shared/ethiopia.ts';
import {
  createCampaignRecord,
  createTaskRecord,
  fetchAllAdminCollections,
  formatTimestamp,
  loadParticipantPhotos,
  loadParticipantPiiBatchForAdmin,
  loadParticipantPiiForAdmin,
  moderateParticipant,
  processWithdrawalTransaction,
  qualifyAndRewardReferral,
  replySupportTicket,
  resolveFraudAlert,
  reviewParticipantCbeAccount,
  reviewParticipantKycPhotos,
  reviewSubmissionTransaction,
  savePlatformSettings,
  seedDevelopmentData,
  timestampToMs,
  updateCampaignStatus,
  updateTaskStatus,
  upsertStaffAdmin,
} from '../services/platformService.ts';
import {
  AccountStatus,
  AdminAuditLog,
  AdminRole,
  AdminUser,
  Campaign,
  CampaignStatus,
  CbeAccountStatus,
  FraudAlert,
  Participant,
  ParticipantPhotos,
  ParticipantPrivatePii,
  PlatformSettings,
  ReferralRecord,
  SupportTicket,
  TaskCategory,
  TaskItem,
  TaskSubmission,
  VerificationMethod,
  WalletTransaction,
  WithdrawalRequest,
} from '../types/platform.ts';
import { useToast } from './ToastProvider.tsx';

type AdminTab =
  | 'overview'
  | 'crm'
  | 'analytics'
  | 'campaigns'
  | 'submissions'
  | 'withdrawals'
  | 'fraud'
  | 'settings';

interface AdminConsoleProps {
  user: User;
  adminRole: AdminRole;
  settings: PlatformSettings;
  hasParticipantProfile: boolean;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpenParticipant: () => void;
  onSettingsUpdated: () => Promise<void>;
  onSignOut: () => void;
}

export function AdminConsole({
  user,
  adminRole,
  settings,
  hasParticipantProfile,
  darkMode,
  onToggleDark,
  onOpenParticipant,
  onSettingsUpdated,
  onSignOut,
}: AdminConsoleProps) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);

  const [participants, setParticipants] = useState<Participant[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [fraudAlerts, setFraudAlerts] = useState<FraudAlert[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);

  // CRM Search & Filters
  const [crmSearch, setCrmSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [photoFilter, setPhotoFilter] = useState('all');
  const [cbeFilter, setCbeFilter] = useState('all');
  const [riskFilter, setRiskFilter] = useState('all');
  const [crmPage, setCrmPage] = useState(1);
  const [piiMap, setPiiMap] = useState<Record<string, ParticipantPrivatePii>>({});

  // Selected Participant Detail Drawer
  const [selectedParticipant, setSelectedParticipant] = useState<Participant | null>(null);
  const [selectedPii, setSelectedPii] = useState<ParticipantPrivatePii | null>(null);
  const [piiError, setPiiError] = useState<string | null>(null);
  const [selectedPhotos, setSelectedPhotos] = useState<ParticipantPhotos | null>(null);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [zoomedPhoto, setZoomedPhoto] = useState<{ label: string; src: string } | null>(null);
  const [photoReviewNote, setPhotoReviewNote] = useState('');
  const [reviewingPhotos, setReviewingPhotos] = useState(false);
  const [cbeReviewNote, setCbeReviewNote] = useState('');
  const [reviewingCbe, setReviewingCbe] = useState(false);
  const [modStatus, setModStatus] = useState<AccountStatus>('active');
  const [modReason, setModReason] = useState('');
  const [modNotes, setModNotes] = useState('');

  // Campaign creation form
  const [campTitle, setCampTitle] = useState('');
  const [campDesc, setCampDesc] = useState('');
  const [campCity, setCampCity] = useState('All Ethiopia');
  const [campAudience, setCampAudience] = useState('Ethiopian Tech Community');
  const [campBudgetEtb, setCampBudgetEtb] = useState('10000');
  const [campGoals, setCampGoals] = useState('');
  const [campStart, setCampStart] = useState('2026-12-07');
  const [campEnd, setCampEnd] = useState('2027-02-07');

  // Task creation form
  const [taskCampId, setTaskCampId] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskInstr, setTaskInstr] = useState('');
  const [taskCat, setTaskCat] = useState<TaskCategory>('telegram_channel');
  const [taskRewardEtb, setTaskRewardEtb] = useState('50');
  const [taskMethod, setTaskMethod] = useState<VerificationMethod>('telegram_membership');
  const [taskChannel, setTaskChannel] = useState('@KenFenTech');
  const [taskReq, setTaskReq] = useState('Verified Telegram channel membership or public post link');
  const [taskMaxPart, setTaskMaxPart] = useState('500');

  // Submission & Withdrawal modals/inline inputs
  const [rejectReasonMap, setRejectReasonMap] = useState<Record<string, string>>({});
  const [payRefMap, setPayRefMap] = useState<Record<string, string>>({});
  const [payDateMap, setPayDateMap] = useState<Record<string, string>>({});

  // Settings & Staff form
  const [minWdrEtb, setMinWdrEtb] = useState(String(settings.minWithdrawalCents / 100));
  const [holdHours, setHoldHours] = useState(String(settings.withdrawalHoldHours));
  const [refBonusEtb, setRefBonusEtb] = useState(String(settings.referralRewardCents / 100));
  const [activeDays, setActiveDays] = useState(String(settings.activeDaysThreshold));
  const [dormantDays, setDormantDays] = useState(String(settings.dormantDaysThreshold));
  const [staffUid, setStaffUid] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffRole, setStaffRole] = useState<AdminRole>('task_reviewer');
  const [ticketReplyMap, setTicketReplyMap] = useState<Record<string, string>>({});

  const canReadFullPii = adminRole === 'super_admin' || adminRole === 'payment_manager';

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAllAdminCollections();
      setParticipants(data.participants);
      setCampaigns(data.campaigns);
      setTasks(data.tasks);
      setSubmissions(data.submissions);
      setWithdrawals(data.withdrawals);
      setFraudAlerts(data.fraudAlerts);
      setAuditLogs(data.auditLogs);
      setReferrals(data.referrals);
      setTickets(data.tickets);
      setAdmins(data.admins);
      setTransactions(data.transactions);
      if (data.campaigns.length > 0) {
        setTaskCampId((prev) => prev || data.campaigns[0].id);
      }
      if (canReadFullPii) {
        const uids = [
          ...data.participants.map((p) => p.uid),
          ...data.withdrawals.map((w) => w.participantUid),
        ];
        const { data: loadedPii, errors: piiErrors } = await loadParticipantPiiBatchForAdmin(uids);
        setPiiMap(loadedPii);
        if (piiErrors.length > 0) {
          pushToast({
            type: 'error',
            title: 'Some private CBE/phone records could not be read',
            description: piiErrors[0],
          });
        }
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Admin data fetch failed',
        description: err instanceof Error ? err.message : 'Check Firestore permissions.',
      });
    } finally {
      setLoading(false);
    }
  }, [canReadFullPii, pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const enrichedParticipants = useMemo(() => {
    const now = Date.now();
    return participants.map((p) => {
      const computedActivity = classifyParticipantActivity(
        {
          participantId: p.participantId,
          fullName: p.fullName,
          city: p.city,
          telegramUsername: p.telegramUsername,
          accountStatus: p.accountStatus,
          kycPhotoStatus: p.kycPhotoStatus,
          tasksCompletedCount: p.tasksCompletedCount,
          challengesJoinedCount: p.challengesJoinedCount,
          lifetimeEarningsCents: p.lifetimeEarningsCents,
          riskScore: p.riskScore,
          lastActivityAtMs: timestampToMs(p.lastActivityAt) || timestampToMs(p.createdAt) || now,
          createdAtMs: timestampToMs(p.createdAt) || now,
        },
        {
          activeDaysThreshold: settings.activeDaysThreshold,
          highlyActiveTasksThreshold: settings.highlyActiveTasksThreshold,
          dormantDaysThreshold: settings.dormantDaysThreshold,
        },
        now,
      );
      return { ...p, computedActivity };
    });
  }, [participants, settings]);

  // Real calculated KPIs from Firestore records
  const kpis = useMemo(() => {
    const now = Date.now();
    const weekAgo = now - 7 * 24 * 3600 * 1000;
    const totalParticipants = enrichedParticipants.length;
    const photosSubmittedParticipants = enrichedParticipants.filter(
      (p) => p.kycPhotoStatus === 'approved' || p.kycPhotoStatus === 'pending_review',
    ).length;
    const activeParticipants = enrichedParticipants.filter(
      (p) => p.computedActivity === 'active' || p.computedActivity === 'highly_active',
    ).length;
    const newRegistrations = enrichedParticipants.filter((p) => timestampToMs(p.createdAt) >= weekAgo).length;
    const approvedTasks = submissions.filter((s) => s.status === 'approved').length;
    const pendingSubmissions = submissions.filter((s) => s.status === 'pending' || s.status === 'appealed').length;
    const totalCreditedCents = transactions
      .filter((tx) => tx.direction === 'credit')
      .reduce((acc, tx) => acc + tx.amountCents, 0);
    const pendingWithdrawals = withdrawals.filter((w) => w.status === 'pending' || w.status === 'approved');
    const paidWithdrawalsCents = withdrawals
      .filter((w) => w.status === 'paid')
      .reduce((acc, w) => acc + w.amountCents, 0);
    const openFraudAlerts = fraudAlerts.filter((a) => a.status === 'open' || a.status === 'reviewing').length;

    return {
      totalParticipants,
      photosSubmittedParticipants,
      activeParticipants,
      newRegistrations,
      approvedTasks,
      pendingSubmissions,
      totalCreditedCents,
      pendingWithdrawalCount: pendingWithdrawals.length,
      pendingWithdrawalCents: pendingWithdrawals.reduce((acc, w) => acc + w.amountCents, 0),
      paidWithdrawalsCents,
      openFraudAlerts,
    };
  }, [enrichedParticipants, submissions, transactions, withdrawals, fraudAlerts]);

  const cityBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of enrichedParticipants) {
      counts.set(p.city, (counts.get(p.city) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [enrichedParticipants]);

  const activityBreakdown = useMemo(() => {
    const tiers = ['new', 'active', 'highly_active', 'inactive', 'dormant', 'suspended'] as const;
    return tiers.map((tier) => ({
      tier,
      count: enrichedParticipants.filter((p) => p.computedActivity === tier).length,
    }));
  }, [enrichedParticipants]);

  const participantByUid = useMemo(() => {
    const map = new Map<string, Participant>();
    participants.forEach((p) => map.set(p.uid, p));
    return map;
  }, [participants]);

  const filteredCrmParticipants = useMemo(() => {
    const q = crmSearch.trim().toLowerCase();
    return enrichedParticipants.filter((p) => {
      const pii = piiMap[p.uid];
      if (q) {
        const hit =
          p.participantId.toLowerCase().includes(q) ||
          p.fullName.toLowerCase().includes(q) ||
          p.telegramUsername.toLowerCase().includes(q) ||
          (p.phoneNumberMasked || '').toLowerCase().includes(q) ||
          (pii?.phoneE164 || '').toLowerCase().includes(q) ||
          (p.cbeAccountMasked || '').toLowerCase().includes(q) ||
          (p.cbeAccountNumber || '').toLowerCase().includes(q) ||
          (pii?.cbeAccountNumber || '').toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (cityFilter !== 'all' && p.city !== cityFilter) return false;
      if (statusFilter !== 'all' && p.accountStatus !== statusFilter) return false;
      if (photoFilter !== 'all' && (p.kycPhotoStatus || 'not_submitted') !== photoFilter) return false;
      if (cbeFilter !== 'all' && (p.cbeAccountStatus || 'pending_review') !== cbeFilter) return false;
      if (riskFilter !== 'all' && p.riskLevel !== riskFilter) return false;
      return true;
    });
  }, [enrichedParticipants, piiMap, crmSearch, cityFilter, statusFilter, photoFilter, cbeFilter, riskFilter]);

  const PAGE_SIZE = 10;
  const totalCrmPages = Math.max(1, Math.ceil(filteredCrmParticipants.length / PAGE_SIZE));
  const pagedCrmParticipants = filteredCrmParticipants.slice((crmPage - 1) * PAGE_SIZE, crmPage * PAGE_SIZE);

  async function handleInspectParticipant(p: Participant) {
    setSelectedParticipant(p);
    setModStatus(p.accountStatus);
    setModReason('');
    setPhotoReviewNote('');
    setCbeReviewNote('');
    setSelectedPii(piiMap[p.uid] ?? null);
    setPiiError(null);
    setSelectedPhotos(null);
    setZoomedPhoto(null);
    setModNotes(piiMap[p.uid]?.moderationNotes || '');
    setLoadingPhotos(true);

    const [piiResult, photosResult] = await Promise.allSettled([
      loadParticipantPiiForAdmin(p.uid),
      loadParticipantPhotos(p.uid),
    ]);

    if (piiResult.status === 'fulfilled') {
      if (piiResult.value) {
        setSelectedPii(piiResult.value);
        setModNotes(piiResult.value.moderationNotes || '');
        setPiiMap((prev) => ({ ...prev, [p.uid]: piiResult.value! }));
      }
    } else {
      setPiiError(
        canReadFullPii
          ? piiResult.reason instanceof Error
            ? piiResult.reason.message
            : 'Unable to load private contact record.'
          : 'Full CBE account number & phone are restricted to Super Admin and Payment Manager roles.',
      );
    }
    if (photosResult.status === 'fulfilled') {
      setSelectedPhotos(photosResult.value);
    }
    setLoadingPhotos(false);
  }

  async function handleCbeReview(decision: Extract<CbeAccountStatus, 'approved' | 'rejected'>) {
    if (!selectedParticipant) return;
    if (decision === 'rejected' && cbeReviewNote.trim().length < 3) {
      pushToast({
        type: 'error',
        title: 'Rejection reason required',
        description: 'Enter why the CBE account was rejected (e.g. account holder name does not match).',
      });
      return;
    }
    setReviewingCbe(true);
    try {
      await reviewParticipantCbeAccount({
        participant: selectedParticipant,
        decision,
        reason: cbeReviewNote,
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      setSelectedParticipant((prev) => (prev ? { ...prev, cbeAccountStatus: decision } : prev));
      setCbeReviewNote('');
      pushToast({
        type: 'success',
        title: decision === 'approved' ? 'CBE account approved' : 'CBE account rejected',
      });
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'CBE review failed',
        description: err instanceof Error ? err.message : 'Unable to save CBE review decision.',
      });
    } finally {
      setReviewingCbe(false);
    }
  }

  async function handlePhotoReview(decision: 'approved' | 'retake_requested') {
    if (!selectedParticipant) return;
    setReviewingPhotos(true);
    try {
      await reviewParticipantKycPhotos({
        participant: selectedParticipant,
        decision,
        reason: photoReviewNote,
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      setSelectedParticipant((prev) => (prev ? { ...prev, kycPhotoStatus: decision } : prev));
      setPhotoReviewNote('');
      pushToast({
        type: 'success',
        title: decision === 'approved' ? 'User photos approved' : 'Photo retake requested',
      });
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Photo review failed',
        description: err instanceof Error ? err.message : 'Unable to save review decision.',
      });
    } finally {
      setReviewingPhotos(false);
    }
  }

  async function handleModerationSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedParticipant) return;
    try {
      await moderateParticipant({
        participant: selectedParticipant,
        nextStatus: modStatus,
        reason: modReason,
        moderationNote: selectedPii ? modNotes : undefined,
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      pushToast({ type: 'success', title: 'Participant updated & logged to audit trail' });
      setModReason('');
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Moderation failed',
        description: err instanceof Error ? err.message : 'Check permissions.',
      });
    }
  }

  async function handleSeedDevData() {
    setSeeding(true);
    try {
      await seedDevelopmentData({ uid: user.uid, email: user.email || '', role: adminRole });
      pushToast({ type: 'success', title: 'Development sample data initialized' });
      await loadAll();
      await onSettingsUpdated();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Seed failed',
        description: err instanceof Error ? err.message : 'Error seeding dev records.',
      });
    } finally {
      setSeeding(false);
    }
  }

  function handleExportCsv() {
    const csv = buildPrivacySafeAnalyticsCsv(
      enrichedParticipants.map((p) => ({
        participantId: p.participantId,
        city: p.city,
        accountStatus: p.accountStatus,
        activityStatus: p.computedActivity,
        kycPhotoStatus: p.kycPhotoStatus,
        challengesJoinedCount: p.challengesJoinedCount,
        tasksCompletedCount: p.tasksCompletedCount,
        lifetimeEarningsEtb: (p.lifetimeEarningsCents / 100).toFixed(2),
        riskScore: p.riskScore,
      })),
    );
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kenfen-community-analytics-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ type: 'success', title: 'Privacy-safe CSV exported (phone numbers omitted)' });
  }

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    const budgetCents = parseEtbToCents(campBudgetEtb) ?? 0;
    try {
      await createCampaignRecord({
        title: campTitle,
        description: campDesc,
        status: 'published',
        targetAudience: campAudience,
        targetCity: campCity,
        budgetCents,
        goals: campGoals,
        startDate: campStart,
        endDate: campEnd,
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      setCampTitle('');
      setCampDesc('');
      setCampGoals('');
      pushToast({ type: 'success', title: 'Campaign created and published' });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Campaign creation failed', description: String(err) });
    }
  }

  async function handleCreateTask(e: React.FormEvent) {
    e.preventDefault();
    const rewardCents = parseEtbToCents(taskRewardEtb) ?? 0;
    if (!taskCampId) {
      pushToast({ type: 'error', title: 'Select or create a campaign first' });
      return;
    }
    try {
      const maxPart = Number.parseInt(taskMaxPart, 10) || 100;
      await createTaskRecord({
        campaignId: taskCampId,
        title: taskTitle,
        description: taskDesc,
        instructions: taskInstr,
        category: taskCat,
        rewardCents,
        verificationMethod: taskMethod,
        telegramChannelUsername: taskChannel,
        submissionRequirements: taskReq,
        maxParticipants: maxPart,
        maxPerParticipant: 1,
        budgetCents: rewardCents * maxPart,
        startDate: campStart,
        endDate: campEnd,
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      setTaskTitle('');
      setTaskDesc('');
      setTaskInstr('');
      pushToast({ type: 'success', title: 'Task created' });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Task creation failed', description: String(err) });
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    const minWithdrawalCents = parseEtbToCents(minWdrEtb) ?? settings.minWithdrawalCents;
    const referralRewardCents = parseEtbToCents(refBonusEtb) ?? settings.referralRewardCents;
    try {
      await savePlatformSettings(
        {
          minWithdrawalCents: Math.max(100, minWithdrawalCents),
          withdrawalHoldHours: Math.max(0, Number.parseInt(holdHours, 10) || 0),
          referralRewardCents: Math.max(0, referralRewardCents),
          maxReferralsPerUser: settings.maxReferralsPerUser,
          activeDaysThreshold: Math.max(1, Number.parseInt(activeDays, 10) || 30),
          highlyActiveTasksThreshold: settings.highlyActiveTasksThreshold,
          dormantDaysThreshold: Math.max(2, Number.parseInt(dormantDays, 10) || 60),
          riskMediumThreshold: settings.riskMediumThreshold,
          riskHighThreshold: settings.riskHighThreshold,
          termsVersion: settings.termsVersion,
          privacyVersion: settings.privacyVersion,
        },
        { uid: user.uid, email: user.email || '', role: adminRole },
      );
      await onSettingsUpdated();
      pushToast({ type: 'success', title: 'Platform settings saved' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed to save settings', description: String(err) });
    }
  }

  async function handleUpsertStaff(e: React.FormEvent) {
    e.preventDefault();
    try {
      await upsertStaffAdmin({
        uid: staffUid,
        email: staffEmail,
        displayName: staffName,
        role: staffRole,
        status: 'active',
        actorUid: user.uid,
        actorEmail: user.email || '',
        actorRole: adminRole,
      });
      setStaffUid('');
      setStaffEmail('');
      setStaffName('');
      pushToast({ type: 'success', title: 'Staff role saved' });
      await loadAll();
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed to save staff member', description: String(err) });
    }
  }

  const navItems: Array<{ id: AdminTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: 'Overview', icon: <Activity className="w-4 h-4" /> },
    { id: 'crm', label: 'Participant Management', icon: <Users className="w-4 h-4" /> },
    { id: 'analytics', label: 'Community Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    { id: 'campaigns', label: 'Campaigns & Tasks', icon: <Briefcase className="w-4 h-4" /> },
    { id: 'submissions', label: `Review Queue (${kpis.pendingSubmissions})`, icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'withdrawals', label: `Withdrawals (${kpis.pendingWithdrawalCount})`, icon: <CreditCard className="w-4 h-4" /> },
    { id: 'fraud', label: `Anti-Fraud (${kpis.openFraudAlerts})`, icon: <AlertTriangle className="w-4 h-4" /> },
    { id: 'settings', label: 'Roles, Settings & Audit', icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          <span className="font-semibold text-base tracking-tight">KenFen-Tech Admin</span>
        </div>

        <nav className="flex lg:flex-col gap-1 p-3 overflow-x-auto">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                tab === item.id
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="mt-auto hidden lg:block p-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-xs">
          <div>
            <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{user.email}</p>
            <p className="font-mono text-slate-500 mt-0.5">Role: {adminRole}</p>
          </div>
          {hasParticipantProfile && (
            <button
              type="button"
              onClick={onOpenParticipant}
              className="w-full px-3 py-2 font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Switch to Participant Portal
            </button>
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 truncate">
            <span>Admin Console</span>
            <span>/</span>
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {navItems.find((n) => n.id === tab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {hasParticipantProfile && (
              <button
                type="button"
                onClick={onOpenParticipant}
                className="lg:hidden px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 whitespace-nowrap"
              >
                Participant View
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              aria-label="Refresh admin data"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {tab === 'overview' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
                    Platform Operational Overview
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Every figure below is computed directly from live Firestore database records.
                  </p>
                </div>

                {adminRole === 'super_admin' && (
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={() => void handleSeedDevData()}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Database className="w-3.5 h-3.5" />
                    <span>{seeding ? 'Seeding Dev Data...' : 'Initialize Dev Sample Data'}</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500">Total Participants</p>
                  <p className="text-2xl font-semibold font-mono mt-1">{kpis.totalParticipants}</p>
                  <p className="text-xs text-slate-500 mt-1">
                    {kpis.photosSubmittedParticipants} photo KYC · {kpis.newRegistrations} new (7d)
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500">Active Community</p>
                  <p className="text-2xl font-semibold font-mono mt-1">{kpis.activeParticipants}</p>
                  <p className="text-xs text-slate-500 mt-1">
                    {kpis.approvedTasks} approved tasks · {kpis.pendingSubmissions} pending
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500">Rewards Credited</p>
                  <p className="text-2xl font-semibold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                    {formatEtbCents(kpis.totalCreditedCents)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Paid out: {formatEtbCents(kpis.paidWithdrawalsCents)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500">Pending Withdrawals &amp; Alerts</p>
                  <p className="text-2xl font-semibold font-mono text-amber-600 dark:text-amber-400 mt-1">
                    {formatEtbCents(kpis.pendingWithdrawalCents)}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {kpis.pendingWithdrawalCount} payouts · {kpis.openFraudAlerts} fraud alerts
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Participants by City Chart */}
                <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <h2 className="text-base font-semibold">Participants by Ethiopian City</h2>
                  {cityBreakdown.length === 0 ? (
                    <p className="text-sm text-slate-500 py-8 text-center">No participants registered yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {cityBreakdown.slice(0, 8).map(([city, count]) => {
                        const pct = Math.round((count / Math.max(1, kpis.totalParticipants)) * 100);
                        return (
                          <div key={city} className="space-y-1 text-xs">
                            <div className="flex justify-between">
                              <span className="font-medium">{city}</span>
                              <span className="font-mono text-slate-500">
                                {count} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Campaign Performance Chart */}
                <section className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <h2 className="text-base font-semibold">Campaign Budget Utilization</h2>
                  {campaigns.length === 0 ? (
                    <p className="text-sm text-slate-500 py-8 text-center">No campaigns created yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {campaigns.slice(0, 6).map((c) => {
                        const pct = c.budgetCents > 0 ? Math.min(100, Math.round((c.allocatedCents / c.budgetCents) * 100)) : 0;
                        return (
                          <div key={c.id} className="space-y-1 text-xs">
                            <div className="flex justify-between gap-2">
                              <span className="font-medium truncate">{c.title}</span>
                              <span className="font-mono text-slate-500 shrink-0">
                                {formatEtbCents(c.allocatedCents)} / {formatEtbCents(c.budgetCents)}
                              </span>
                            </div>
                            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {tab === 'crm' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold">Participant Management (Community CRM)</h2>
                    <p className="text-xs text-slate-500">
                      Search, filter, inspect full timelines, and moderate permanent KenFen-Tech accounts.
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-500">
                    Showing {filteredCrmParticipants.length} of {enrichedParticipants.length}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
                  <div className="lg:col-span-2 relative">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={crmSearch}
                      onChange={(e) => {
                        setCrmSearch(e.target.value);
                        setCrmPage(1);
                      }}
                      placeholder="Search ID, name, phone, full CBE account..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
                    />
                  </div>

                  <select
                    value={cityFilter}
                    onChange={(e) => {
                      setCityFilter(e.target.value);
                      setCrmPage(1);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all">All Cities</option>
                    {ETHIOPIAN_CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>

                  <select
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setCrmPage(1);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="flagged">Flagged</option>
                    <option value="suspended">Suspended</option>
                    <option value="banned">Banned</option>
                    <option value="deletion_requested">Deletion Requested</option>
                  </select>

                  <select
                    value={cbeFilter}
                    onChange={(e) => {
                      setCbeFilter(e.target.value);
                      setCrmPage(1);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all">All CBE Statuses</option>
                    <option value="pending_review">CBE Pending Review</option>
                    <option value="approved">CBE Approved</option>
                    <option value="rejected">CBE Rejected</option>
                  </select>

                  <select
                    value={photoFilter}
                    onChange={(e) => {
                      setPhotoFilter(e.target.value);
                      setCrmPage(1);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all">All Camera Photos</option>
                    <option value="pending_review">Photos Pending Review</option>
                    <option value="approved">Photos Approved</option>
                    <option value="retake_requested">Retake Requested</option>
                    <option value="not_submitted">No Photos Yet</option>
                  </select>

                  <select
                    value={riskFilter}
                    onChange={(e) => {
                      setRiskFilter(e.target.value);
                      setCrmPage(1);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="all">All Risk Levels</option>
                    <option value="low">Low Risk</option>
                    <option value="medium">Medium Risk</option>
                    <option value="high">High Risk</option>
                  </select>
                </div>

                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">ID</th>
                        <th className="py-2.5 px-3 font-medium">Full Name</th>
                        <th className="py-2.5 px-3 font-medium">Telegram &amp; Phone</th>
                        <th className="py-2.5 px-3 font-medium">CBE Account &amp; Approval</th>
                        <th className="py-2.5 px-3 font-medium">Photo KYC</th>
                        <th className="py-2.5 px-3 font-medium">City</th>
                        <th className="py-2.5 px-3 font-medium text-right">Tasks</th>
                        <th className="py-2.5 px-3 font-medium text-right">Earnings</th>
                        <th className="py-2.5 px-3 font-medium">Status</th>
                        <th className="py-2.5 px-3 font-medium text-right">Risk</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {pagedCrmParticipants.length === 0 ? (
                        <tr>
                          <td colSpan={10} className="py-8 text-center text-slate-500">
                            No participants match the current filters.
                          </td>
                        </tr>
                      ) : (
                        pagedCrmParticipants.map((p) => {
                          const pii = piiMap[p.uid];
                          const fullCbe = p.cbeAccountNumber || pii?.cbeAccountNumber;
                          const cbeStatus = p.cbeAccountStatus || 'pending_review';
                          return (
                            <tr
                              key={p.uid}
                              onClick={() => void handleInspectParticipant(p)}
                              className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <td className="py-2.5 px-3 font-mono text-emerald-700 dark:text-emerald-400">
                                {p.participantId}
                              </td>
                              <td className="py-2.5 px-3 font-medium">{p.fullName}</td>
                              <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-slate-300">
                                {p.telegramUsername ? `@${p.telegramUsername}` : '—'} ·{' '}
                                {pii?.phoneE164 || p.phoneNumberMasked || '—'}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-1.5 font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                  <span>
                                    {fullCbe || (p.cbeAccountMasked ? `${p.cbeAccountMasked} (legacy masked)` : '—')}
                                  </span>
                                  {fullCbe && (
                                    <button
                                      type="button"
                                      title="Copy full CBE account number"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void navigator.clipboard.writeText(fullCbe);
                                        pushToast({ type: 'success', title: 'CBE number copied', description: fullCbe });
                                      }}
                                      className="p-0.5 rounded text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                                    >
                                      <Copy className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                                <p
                                  className={`text-[11px] font-medium ${
                                    cbeStatus === 'approved'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : cbeStatus === 'rejected'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {cbeStatus === 'approved'
                                    ? 'CBE Approved'
                                    : cbeStatus === 'rejected'
                                      ? 'CBE Rejected'
                                      : 'CBE Pending Review'}
                                  {' · '}
                                  {p.locationStatus === 'captured' ? 'GPS' : 'GPS Off'}
                                </p>
                              </td>
                              <td className="py-2.5 px-3 capitalize">
                                {(p.kycPhotoStatus || 'not_submitted').replace('_', ' ')}
                              </td>
                              <td className="py-2.5 px-3">{p.city}</td>
                              <td className="py-2.5 px-3 text-right font-mono">{p.tasksCompletedCount}</td>
                              <td className="py-2.5 px-3 text-right font-mono">{formatEtbCents(p.lifetimeEarningsCents)}</td>
                              <td className="py-2.5 px-3">{p.accountStatus}</td>
                              <td className="py-2.5 px-3 text-right font-mono">{p.riskScore}</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={crmPage <= 1}
                    onClick={() => setCrmPage((p) => p - 1)}
                    className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <span className="font-mono text-slate-500">
                    Page {crmPage} of {totalCrmPages}
                  </span>
                  <button
                    type="button"
                    disabled={crmPage >= totalCrmPages}
                    onClick={() => setCrmPage((p) => p + 1)}
                    className="px-3 py-1.5 rounded border border-slate-200 dark:border-slate-800 disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>

              {/* Participant Profile Detail Inspector */}
              {selectedParticipant && (
                <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 space-y-6">
                  <div className="flex items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                    <div>
                      <p className="text-xs font-mono text-emerald-700 dark:text-emerald-400">
                        {selectedParticipant.participantId} · UID {selectedParticipant.uid}
                      </p>
                      <h3 className="text-lg font-semibold mt-0.5">{selectedParticipant.fullName}</h3>
                      <p className="text-xs text-slate-500">
                        {selectedParticipant.city} · Registered {formatTimestamp(selectedParticipant.createdAt)} · Last Active{' '}
                        {formatTimestamp(selectedParticipant.lastActivityAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedParticipant(null)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Close Inspector
                    </button>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <div className="lg:col-span-5 space-y-4">
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs">
                        <h4 className="font-semibold text-sm">Authorized Personal &amp; Location Info</h4>
                        {piiError && (
                          <p className="rounded border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-2 text-amber-800 dark:text-amber-200">
                            {piiError}
                          </p>
                        )}
                        <p className="flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <span>
                            Tracked Location:{' '}
                            <span className="font-mono tabular-nums">
                              {selectedPii?.locationCapturedAt
                                ? `${selectedPii.locationLat.toFixed(5)}, ${selectedPii.locationLng.toFixed(5)} (±${selectedPii.locationAccuracyMeters}m · ${formatTimestamp(selectedPii.locationCapturedAt)})`
                                : selectedParticipant.locationStatus === 'captured'
                                  ? 'Captured (loading coordinates...)'
                                  : 'Device location not opened / not captured'}
                            </span>
                          </span>
                        </p>
                        <p>
                          Contact Phone:{' '}
                          <span className="font-mono font-medium">
                            {selectedPii?.phoneE164 || selectedParticipant.phoneNumberMasked || 'Not provided'}
                          </span>
                        </p>
                        <p>Email: {selectedPii?.email || 'Restricted to Super/Payment Admin'}</p>
                        <p>
                          Terms Accepted:{' '}
                          <span className="font-mono">
                            {selectedPii ? `${selectedPii.termsVersion} (${formatTimestamp(selectedPii.termsAcceptedAt)})` : '—'}
                          </span>
                        </p>
                        <p>
                          Privacy Accepted:{' '}
                          <span className="font-mono">
                            {selectedPii ? `${selectedPii.privacyVersion} (${formatTimestamp(selectedPii.privacyAcceptedAt)})` : '—'}
                          </span>
                        </p>
                        <p>
                          Available Balance:{' '}
                          <span className="font-mono font-semibold">
                            {formatEtbCents(selectedParticipant.availableBalanceCents)}
                          </span>
                        </p>
                      </div>

                      {/* CBE Account Ownership Verification & Approval */}
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-semibold text-sm flex items-center gap-2">
                            <Landmark className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            <span>CBE Account Ownership Verification</span>
                          </h4>
                          <span
                            className={`font-mono font-medium ${
                              (selectedParticipant.cbeAccountStatus || 'pending_review') === 'approved'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : (selectedParticipant.cbeAccountStatus || 'pending_review') === 'rejected'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {(selectedParticipant.cbeAccountStatus || 'pending_review').replace('_', ' ')}
                          </span>
                        </div>

                        {(() => {
                          const inspectorFullCbe =
                            selectedParticipant.cbeAccountNumber || selectedPii?.cbeAccountNumber || '';
                          const hasLegacyMaskedOnly = !inspectorFullCbe && Boolean(selectedParticipant.cbeAccountMasked);
                          return (
                            <>
                              <div className="rounded bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-500">Registered Legal Name</span>
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {selectedParticipant.fullName}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-slate-500">Full CBE Account</span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-semibold text-sm tabular-nums text-slate-900 dark:text-slate-100">
                                      {inspectorFullCbe || selectedParticipant.cbeAccountMasked || 'Not set'}
                                    </span>
                                    {inspectorFullCbe && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          void navigator.clipboard.writeText(inspectorFullCbe);
                                          pushToast({
                                            type: 'success',
                                            title: 'CBE account copied',
                                            description: inspectorFullCbe,
                                          });
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                      >
                                        <Copy className="w-3 h-3" />
                                        <span>Copy</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {hasLegacyMaskedOnly && (
                                <p className="rounded border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-2 text-amber-800 dark:text-amber-200 leading-relaxed">
                                  This older account only saved the masked suffix ({selectedParticipant.cbeAccountMasked}). Click Reject CBE Account to ask the participant to re-save their full CBE number in Profile, or verify via a new withdrawal/profile update.
                                </p>
                              )}
                            </>
                          );
                        })()}

                        <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                          Look up this CBE account number in CBE or CBE Birr to confirm the bank account holder name matches{' '}
                          <span className="font-medium text-slate-800 dark:text-slate-200">{selectedParticipant.fullName}</span>{' '}
                          and their camera verification photos before approving payouts.
                        </p>

                        <input
                          type="text"
                          value={cbeReviewNote}
                          onChange={(e) => setCbeReviewNote(e.target.value)}
                          placeholder="Verification note or rejection reason (required to reject)..."
                          className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                        />

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={reviewingCbe}
                            onClick={() => void handleCbeReview('approved')}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-50"
                          >
                            Approve CBE Account
                          </button>
                          <button
                            type="button"
                            disabled={reviewingCbe}
                            onClick={() => void handleCbeReview('rejected')}
                            className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-medium disabled:opacity-50"
                          >
                            Reject CBE Account
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={handleModerationSubmit}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3 text-xs"
                      >
                        <h4 className="font-semibold text-sm">Account Moderation &amp; Notes</h4>
                        <div>
                          <label className="block font-medium mb-1">Account Status</label>
                          <select
                            value={modStatus}
                            onChange={(e) => setModStatus(e.target.value as AccountStatus)}
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                          >
                            <option value="active">Active (Reactivate)</option>
                            <option value="flagged">Flagged for Review</option>
                            <option value="suspended">Suspended (Temporary)</option>
                            <option value="banned">Banned (Permanent)</option>
                          </select>
                        </div>
                        <div>
                          <label className="block font-medium mb-1">Required Audit Reason *</label>
                          <input
                            type="text"
                            required
                            minLength={3}
                            value={modReason}
                            onChange={(e) => setModReason(e.target.value)}
                            placeholder="Explain moderation action..."
                            className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                          />
                        </div>
                        {selectedPii && (
                          <div>
                            <label className="block font-medium mb-1">Internal Moderation Notes</label>
                            <textarea
                              rows={2}
                              value={modNotes}
                              onChange={(e) => setModNotes(e.target.value)}
                              className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                            />
                          </div>
                        )}
                        <button
                          type="submit"
                          className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                        >
                          Apply &amp; Log Action
                        </button>
                      </form>
                    </div>

                    <div className="lg:col-span-7 space-y-4 text-xs">
                      {/* User Camera Photos Access Panel */}
                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-semibold text-sm flex items-center gap-2">
                            <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            <span>User Verification &amp; Profile Photos</span>
                          </h4>
                          <span className="font-mono text-slate-600 dark:text-slate-300">
                            {(selectedParticipant.kycPhotoStatus || 'not_submitted').replace('_', ' ')}
                          </span>
                        </div>

                        {loadingPhotos ? (
                          <p className="text-slate-500 py-4 text-center">Loading user camera photos...</p>
                        ) : !selectedPhotos ? (
                          <p className="text-slate-500 py-4">
                            Participant has not uploaded camera verification photos yet.
                          </p>
                        ) : (
                          <div className="space-y-3">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                              {(
                                [
                                  ['Front Face', selectedPhotos.frontPhotoDataUrl],
                                  ['Left Ear', selectedPhotos.leftEarPhotoDataUrl],
                                  ['Right Ear', selectedPhotos.rightEarPhotoDataUrl],
                                  ['Profile Photo', selectedPhotos.profilePhotoDataUrl],
                                ] as const
                              ).map(([label, src]) => (
                                <button
                                  key={label}
                                  type="button"
                                  onClick={() => setZoomedPhoto({ label, src })}
                                  className="text-left rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-50 dark:bg-slate-950 hover:border-emerald-600 transition-colors"
                                >
                                  <div className="aspect-[4/3] w-full bg-slate-100 dark:bg-slate-900">
                                    <img src={src} alt={label} className="w-full h-full object-cover" />
                                  </div>
                                  <p className="px-2 py-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200">
                                    {label}
                                  </p>
                                </button>
                              ))}
                            </div>

                            {zoomedPhoto && (
                              <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-slate-50 dark:bg-slate-950 p-3 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="font-semibold">{zoomedPhoto.label}</span>
                                  <button
                                    type="button"
                                    onClick={() => setZoomedPhoto(null)}
                                    className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                                  >
                                    Close Preview
                                  </button>
                                </div>
                                <img
                                  src={zoomedPhoto.src}
                                  alt={zoomedPhoto.label}
                                  className="max-h-72 rounded-lg object-contain mx-auto border border-slate-200 dark:border-slate-800"
                                />
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                type="text"
                                value={photoReviewNote}
                                onChange={(e) => setPhotoReviewNote(e.target.value)}
                                placeholder="Optional note or retake reason..."
                                className="flex-1 min-w-[180px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                              />
                              <button
                                type="button"
                                disabled={reviewingPhotos}
                                onClick={() => void handlePhotoReview('approved')}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-50"
                              >
                                Approve Photos
                              </button>
                              <button
                                type="button"
                                disabled={reviewingPhotos}
                                onClick={() => void handlePhotoReview('retake_requested')}
                                className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300 font-medium disabled:opacity-50"
                              >
                                Request Retake
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                        <h4 className="font-semibold text-sm">Task &amp; Financial History</h4>
                        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                          {submissions
                            .filter((s) => s.participantUid === selectedParticipant.uid)
                            .map((s) => (
                              <div key={s.id} className="py-2 flex justify-between gap-2">
                                <span>
                                  {s.taskTitle} ({s.status})
                                </span>
                                <span className="font-mono">{formatEtbCents(s.rewardCents)}</span>
                              </div>
                            ))}
                          {transactions
                            .filter((tx) => tx.participantUid === selectedParticipant.uid)
                            .map((tx) => (
                              <div key={tx.id} className="py-2 flex justify-between gap-2 text-slate-500">
                                <span>
                                  {tx.txRef}: {tx.description}
                                </span>
                                <span className="font-mono">
                                  {tx.direction === 'credit' ? '+' : '-'}
                                  {formatEtbCents(tx.amountCents)}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'analytics' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">Active Community Analytics</h2>
                  <p className="text-xs text-slate-500">
                    Thresholds: Active &le; {settings.activeDaysThreshold}d · Highly Active &ge;{' '}
                    {settings.highlyActiveTasksThreshold} tasks · Dormant &gt; {settings.dormantDaysThreshold}d
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Download className="w-4 h-4" />
                  <span>Export Privacy-Safe CSV</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
                {activityBreakdown.map((item) => (
                  <div
                    key={item.tier}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
                  >
                    <p className="text-xs text-slate-500 capitalize">{item.tier.replace('_', ' ')}</p>
                    <p className="text-2xl font-semibold font-mono mt-1">{item.count}</p>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-semibold">Retention &amp; Verification Rates</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                  <div className="p-3 rounded-lg border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">Camera KYC Photo Rate</span>
                    <p className="text-lg font-mono font-semibold mt-1">
                      {kpis.totalParticipants > 0
                        ? `${Math.round((kpis.photosSubmittedParticipants / kpis.totalParticipants) * 100)}%`
                        : '0%'}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">Task Approval Rate</span>
                    <p className="text-lg font-mono font-semibold mt-1">
                      {submissions.length > 0
                        ? `${Math.round((kpis.approvedTasks / submissions.length) * 100)}%`
                        : '0%'}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg border border-slate-100 dark:border-slate-800">
                    <span className="text-slate-500">Active / Retained Ratio</span>
                    <p className="text-lg font-mono font-semibold mt-1">
                      {kpis.totalParticipants > 0
                        ? `${Math.round((kpis.activeParticipants / kpis.totalParticipants) * 100)}%`
                        : '0%'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'campaigns' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleCreateCampaign}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <h3 className="text-base font-semibold">Create Promotional Campaign</h3>
                  <input
                    type="text"
                    required
                    placeholder="Campaign Title"
                    value={campTitle}
                    onChange={(e) => setCampTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <textarea
                    rows={2}
                    required
                    placeholder="Campaign Description"
                    value={campDesc}
                    onChange={(e) => setCampDesc(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Target City"
                      value={campCity}
                      onChange={(e) => setCampCity(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      placeholder="Budget (ETB)"
                      value={campBudgetEtb}
                      onChange={(e) => setCampBudgetEtb(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="date"
                      value={campStart}
                      onChange={(e) => setCampStart(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                    <input
                      type="date"
                      value={campEnd}
                      onChange={(e) => setCampEnd(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Publish Campaign
                  </button>
                </form>

                <form
                  onSubmit={handleCreateTask}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <h3 className="text-base font-semibold">Create Task</h3>
                  <select
                    value={taskCampId}
                    onChange={(e) => setTaskCampId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="">Select Campaign...</option>
                    {campaigns.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Task Title"
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <input
                    type="text"
                    required
                    placeholder="Instructions"
                    value={taskInstr}
                    onChange={(e) => setTaskInstr(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={taskCat}
                      onChange={(e) => setTaskCat(e.target.value as TaskCategory)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs"
                    >
                      <option value="telegram_channel">Telegram Channel</option>
                      <option value="telegram_group">Telegram Group</option>
                      <option value="social_promotion">Social Promotion</option>
                      <option value="content_sharing">Content Sharing</option>
                      <option value="survey">Survey</option>
                    </select>
                    <select
                      value={taskMethod}
                      onChange={(e) => setTaskMethod(e.target.value as VerificationMethod)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs"
                    >
                      <option value="telegram_membership">Telegram API</option>
                      <option value="manual_proof">Manual Proof</option>
                      <option value="automated_hook">Automated Hook</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Reward ETB"
                      value={taskRewardEtb}
                      onChange={(e) => setTaskRewardEtb(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs font-mono"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      placeholder="@ChannelUsername"
                      value={taskChannel}
                      onChange={(e) => setTaskChannel(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="number"
                      placeholder="Max Participants"
                      value={taskMaxPart}
                      onChange={(e) => setTaskMaxPart(e.target.value)}
                      className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                  >
                    Create Task
                  </button>
                </form>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-semibold">Campaign Lifecycle ({campaigns.length})</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {campaigns.map((c) => (
                    <div key={c.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-sm">{c.title}</p>
                        <p className="text-slate-500 font-mono">
                          {c.status} · Budget {formatEtbCents(c.budgetCents)} · Allocated {formatEtbCents(c.allocatedCents)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(['published', 'paused', 'ended', 'archived'] as CampaignStatus[]).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={c.status === st}
                            onClick={() =>
                              void updateCampaignStatus({
                                campaignId: c.id,
                                status: st,
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                              }).then(loadAll)
                            }
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 capitalize"
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-semibold">Active Tasks ({tasks.length})</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {tasks.map((tk) => (
                    <div key={tk.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold">{tk.title}</p>
                        <p className="text-slate-500 font-mono">
                          {formatEtbCents(tk.rewardCents)} · {tk.completionsCount}/{tk.maxParticipants} · {tk.status}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(['active', 'paused', 'closed'] as const).map((st) => (
                          <button
                            key={st}
                            type="button"
                            disabled={tk.status === st}
                            onClick={() =>
                              void updateTaskStatus({
                                taskId: tk.id,
                                status: st,
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                              }).then(loadAll)
                            }
                            className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 capitalize"
                          >
                            {st}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'submissions' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <h2 className="text-lg font-semibold">Task Submission Review Queue</h2>
                {submissions.length === 0 ? (
                  <p className="text-sm text-slate-500">No submissions recorded.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {submissions.map((sub) => (
                      <div key={sub.id} className="py-4 space-y-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-semibold text-sm">{sub.taskTitle}</span>
                            <span className="text-slate-500 ml-2">
                              by {sub.participantName} ({sub.participantId})
                            </span>
                          </div>
                          <span className="font-mono font-semibold">
                            {formatEtbCents(sub.rewardCents)} · {sub.status}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 font-mono break-all bg-slate-50 dark:bg-slate-950 p-2 rounded border border-slate-200 dark:border-slate-800">
                          [{sub.proofType}] {sub.proofValue}
                        </p>
                        {sub.appealMessage && (
                          <p className="text-amber-700 dark:text-amber-300">Appeal: {sub.appealMessage}</p>
                        )}
                        {(sub.status === 'pending' || sub.status === 'appealed') && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void reviewSubmissionTransaction({
                                  submission: sub,
                                  decision: 'approved',
                                  reviewerUid: user.uid,
                                  reviewerEmail: user.email || '',
                                  reviewerName: user.displayName || user.email || 'Reviewer',
                                  reviewerRole: adminRole,
                                })
                                  .then(() => {
                                    pushToast({ type: 'success', title: 'Submission approved & reward credited' });
                                    return loadAll();
                                  })
                                  .catch((err) =>
                                    pushToast({ type: 'error', title: 'Approval failed', description: String(err) }),
                                  )
                              }
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Approve &amp; Credit</span>
                            </button>
                            <input
                              type="text"
                              placeholder="Rejection reason..."
                              value={rejectReasonMap[sub.id] || ''}
                              onChange={(e) => setRejectReasonMap((m) => ({ ...m, [sub.id]: e.target.value }))}
                              className="flex-1 min-w-[200px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void reviewSubmissionTransaction({
                                  submission: sub,
                                  decision: 'rejected',
                                  rejectionReason: rejectReasonMap[sub.id] || 'Proof could not be verified.',
                                  reviewerUid: user.uid,
                                  reviewerEmail: user.email || '',
                                  reviewerName: user.displayName || user.email || 'Reviewer',
                                  reviewerRole: adminRole,
                                })
                                  .then(() => {
                                    pushToast({ type: 'info', title: 'Submission rejected' });
                                    return loadAll();
                                  })
                                  .catch((err) =>
                                    pushToast({ type: 'error', title: 'Rejection failed', description: String(err) }),
                                  )
                              }
                              className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 font-medium"
                            >
                              Reject
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-semibold">Pending Referral Qualifications ({referrals.length})</h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {referrals.map((r) => (
                    <div key={r.id} className="py-2.5 flex items-center justify-between gap-3">
                      <span>
                        Code <span className="font-mono">{r.referralCode}</span> · Referred: {r.referredName} · Status:{' '}
                        {r.status}
                      </span>
                      {r.status !== 'rewarded' && (
                        <button
                          type="button"
                          onClick={() =>
                            void qualifyAndRewardReferral({
                              referral: r,
                              settings,
                              actorUid: user.uid,
                              actorEmail: user.email || '',
                              actorRole: adminRole,
                            })
                              .then(() => {
                                pushToast({ type: 'success', title: 'Referral bonus credited' });
                                return loadAll();
                              })
                              .catch((err) =>
                                pushToast({ type: 'error', title: 'Referral credit failed', description: String(err) }),
                              )
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium"
                        >
                          Verify &amp; Credit {formatEtbCents(settings.referralRewardCents)}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'withdrawals' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Manual Withdrawal &amp; Payment Queue</h2>
                <p className="text-xs text-slate-500">
                  Verify the participant&apos;s full CBE / Telebirr account against their legal name before disbursing ETB, then record the payment reference and date below.
                </p>
              </div>
              {withdrawals.length === 0 ? (
                <p className="text-sm text-slate-500">No withdrawal requests recorded.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {withdrawals.map((w) => {
                    const p = participantByUid.get(w.participantUid);
                    const pii = piiMap[w.participantUid];
                    const fullAccount =
                      w.accountNumber ||
                      (w.method === 'cbe_birr'
                        ? p?.cbeAccountNumber || pii?.cbeAccountNumber
                        : pii?.phoneE164) ||
                      w.accountNumberMasked;
                    const cbeStatus = p?.cbeAccountStatus || 'pending_review';
                    return (
                      <div key={w.id} className="py-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold text-sm">{w.withdrawalRef}</span>
                              <span>
                                {w.participantName} ({w.participantId}) · Label: {w.accountLabel}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
                              <span className="font-medium">
                                {w.method === 'telebirr' ? 'Telebirr' : 'CBE Birr'}:
                              </span>
                              <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                {fullAccount}
                                {fullAccount && fullAccount.includes('•') ? ' (legacy masked)' : ''}
                              </span>
                              {fullAccount && !fullAccount.includes('•') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard.writeText(fullAccount);
                                    pushToast({ type: 'success', title: 'Payout account copied', description: fullAccount });
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </button>
                              )}
                              {w.method === 'cbe_birr' && (
                                <span
                                  className={`font-medium ${
                                    cbeStatus === 'approved'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : cbeStatus === 'rejected'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  · {cbeStatus === 'approved' ? 'CBE Approved' : cbeStatus === 'rejected' ? 'CBE Rejected' : 'CBE Pending Review'}
                                </span>
                              )}
                              {p && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setTab('crm');
                                    void handleInspectParticipant(p);
                                  }}
                                  className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline"
                                >
                                  Inspect &amp; Verify CBE / Photos
                                </button>
                              )}
                            </div>
                          </div>
                          <span className="font-mono font-semibold text-sm">
                            {formatEtbCents(w.amountCents)} · {w.status}
                          </span>
                        </div>

                        {w.method === 'cbe_birr' && cbeStatus !== 'approved' && (w.status === 'pending' || w.status === 'approved') && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300">
                            CBE account has not been approved yet — confirm account holder name matches &ldquo;{w.participantName}&rdquo; and approve CBE in Participant Management before paying.
                          </p>
                        )}

                        {(w.status === 'pending' || w.status === 'approved') && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                          <input
                            type="text"
                            placeholder="Payment Ref (e.g. TXN9941)"
                            value={payRefMap[w.id] || ''}
                            onChange={(e) => setPayRefMap((m) => ({ ...m, [w.id]: e.target.value }))}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                          />
                          <input
                            type="date"
                            value={payDateMap[w.id] || new Date().toISOString().slice(0, 10)}
                            onChange={(e) => setPayDateMap((m) => ({ ...m, [w.id]: e.target.value }))}
                            className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              void processWithdrawalTransaction({
                                withdrawal: w,
                                action: 'paid',
                                paymentReference: payRefMap[w.id],
                                actualPaymentDate: payDateMap[w.id] || new Date().toISOString().slice(0, 10),
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                              })
                                .then(() => {
                                  pushToast({ type: 'success', title: 'Withdrawal marked paid & ledger debited' });
                                  return loadAll();
                                })
                                .catch((err) =>
                                  pushToast({ type: 'error', title: 'Payout failed', description: String(err) }),
                                )
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium"
                          >
                            Record Payment &amp; Complete
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void processWithdrawalTransaction({
                                withdrawal: w,
                                action: 'rejected',
                                rejectionReason: 'Rejected during payment compliance verification.',
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                              }).then(loadAll)
                            }
                            className="px-3 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                      {w.paymentReference && (
                        <p className="font-mono text-emerald-700 dark:text-emerald-400">
                          Paid Ref: {w.paymentReference} · Date: {w.actualPaymentDate}
                        </p>
                      )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'fraud' && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div>
                <h2 className="text-lg font-semibold">Explainable Anti-Fraud Review Queue</h2>
                <p className="text-xs text-slate-500">
                  Risk scores 0–100 assist human reviewers. Permanent account actions always require human approval.
                </p>
              </div>
              {fraudAlerts.length === 0 ? (
                <p className="text-sm text-slate-500">No fraud alerts detected.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {fraudAlerts.map((alert) => (
                    <div key={alert.id} className="py-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-semibold text-sm">{alert.participantName}</span>
                          <span className="font-mono text-slate-500 ml-2">({alert.participantId})</span>
                        </div>
                        <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                          Score {alert.score}/100 · {alert.riskLevel.toUpperCase()} · {alert.status}
                        </span>
                      </div>
                      <p className="font-medium text-slate-700 dark:text-slate-300">
                        Triggered Indicators: {alert.indicators.join(' · ')}
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">{alert.evidence}</p>
                      <p className="text-slate-500">Recommended Action: {alert.recommendedAction}</p>
                      {alert.appealNote && (
                        <p className="text-emerald-700 dark:text-emerald-300">Participant Appeal: {alert.appealNote}</p>
                      )}
                      {alert.status !== 'resolved' && alert.status !== 'dismissed' && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() =>
                              void resolveFraudAlert({
                                alert,
                                status: 'resolved',
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                                reason: 'Human reviewer verified alert and applied review decision.',
                              }).then(loadAll)
                            }
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-medium"
                          >
                            Mark Resolved
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void resolveFraudAlert({
                                alert,
                                status: 'dismissed',
                                actorUid: user.uid,
                                actorEmail: user.email || '',
                                actorRole: adminRole,
                                reason: 'False positive cleared after human review.',
                              }).then(loadAll)
                            }
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700"
                          >
                            Dismiss &amp; Reset Risk
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <form
                  onSubmit={handleSaveSettings}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs"
                >
                  <h3 className="text-base font-semibold">Configurable Platform Thresholds</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium mb-1">Min Withdrawal (ETB)</label>
                      <input
                        type="text"
                        value={minWdrEtb}
                        onChange={(e) => setMinWdrEtb(e.target.value)}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Withdrawal Hold (Hours)</label>
                      <input
                        type="number"
                        value={holdHours}
                        onChange={(e) => setHoldHours(e.target.value)}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Referral Bonus (ETB)</label>
                      <input
                        type="text"
                        value={refBonusEtb}
                        onChange={(e) => setRefBonusEtb(e.target.value)}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Active Window (Days)</label>
                      <input
                        type="number"
                        value={activeDays}
                        onChange={(e) => setActiveDays(e.target.value)}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium mb-1">Dormant Threshold (Days)</label>
                      <input
                        type="number"
                        value={dormantDays}
                        onChange={(e) => setDormantDays(e.target.value)}
                        className="w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                  >
                    Save Thresholds
                  </button>
                </form>

                <form
                  onSubmit={handleUpsertStaff}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs"
                >
                  <h3 className="text-base font-semibold">Admin Role-Based Access Control</h3>
                  <p className="text-slate-500">
                    Public admin registration is disabled. Only Super Admins can assign staff roles.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      placeholder="Firebase UID"
                      value={staffUid}
                      onChange={(e) => setStaffUid(e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                    />
                    <input
                      type="email"
                      required
                      placeholder="Staff Email"
                      value={staffEmail}
                      onChange={(e) => setStaffEmail(e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Display Name"
                      value={staffName}
                      onChange={(e) => setStaffName(e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    />
                    <select
                      value={staffRole}
                      onChange={(e) => setStaffRole(e.target.value as AdminRole)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                    >
                      <option value="super_admin">Super Admin</option>
                      <option value="task_reviewer">Task Reviewer</option>
                      <option value="payment_manager">Payment Manager</option>
                      <option value="community_manager">Community Manager</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-600 text-white font-medium hover:bg-emerald-700"
                  >
                    Assign Staff Role
                  </button>
                  <div className="pt-2 space-y-1">
                    {admins.map((a) => (
                      <div key={a.uid} className="flex justify-between py-1 border-t border-slate-100 dark:border-slate-800">
                        <span>
                          {a.displayName} ({a.email})
                        </span>
                        <span className="font-mono text-slate-500">
                          {a.role} · {a.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </form>
              </div>

              {/* Support Tickets */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-xs">
                <h3 className="text-base font-semibold">Participant Support Tickets ({tickets.length})</h3>
                {tickets.map((tkt) => (
                  <div key={tkt.id} className="py-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                    <div className="flex justify-between">
                      <span className="font-semibold">
                        {tkt.subject} — {tkt.participantName}
                      </span>
                      <span className="font-mono">{tkt.status}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">{tkt.message}</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder="Staff reply..."
                        value={ticketReplyMap[tkt.id] ?? tkt.adminReply}
                        onChange={(e) => setTicketReplyMap((m) => ({ ...m, [tkt.id]: e.target.value }))}
                        className="flex-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          void replySupportTicket({
                            ticket: tkt,
                            status: 'resolved',
                            adminReply: ticketReplyMap[tkt.id] || 'Resolved by support.',
                            actorUid: user.uid,
                            actorEmail: user.email || '',
                            actorRole: adminRole,
                          }).then(loadAll)
                        }
                        className="px-3 py-1.5 rounded bg-emerald-600 text-white font-medium"
                      >
                        Reply &amp; Resolve
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Immutable Admin Audit Logs */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-base font-semibold">Immutable Admin Audit Logs ({auditLogs.length})</h3>
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <tr>
                        <th className="py-2.5 px-4 font-medium">Timestamp</th>
                        <th className="py-2.5 px-4 font-medium">Actor</th>
                        <th className="py-2.5 px-4 font-medium">Action</th>
                        <th className="py-2.5 px-4 font-medium">Target</th>
                        <th className="py-2.5 px-4 font-medium">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 px-4 font-mono text-slate-500">{formatTimestamp(log.createdAt)}</td>
                          <td className="py-2.5 px-4">
                            {log.actorEmail} ({log.actorRole})
                          </td>
                          <td className="py-2.5 px-4 font-mono">{log.action}</td>
                          <td className="py-2.5 px-4 font-mono">
                            {log.targetType}:{log.targetId}
                          </td>
                          <td className="py-2.5 px-4">{log.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

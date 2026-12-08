import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Bell,
  Bot,
  Camera,
  Copy,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Moon,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sun,
  User as UserIcon,
  Users,
  Wallet,
} from 'lucide-react';
import {
  ETHIOPIAN_CITIES,
  formatEtbCents,
  normalizeCbeAccountNumber,
  normalizeEthiopianPhoneToE164,
  parseEtbToCents,
} from '../shared/ethiopia.ts';
import {
  appealFraudAlert,
  appealRejectedSubmission,
  createSupportTicket,
  createWithdrawalRequest,
  fetchParticipantPortalData,
  formatTimestamp,
  markNotificationRead,
  requestAccountDeletion,
  saveParticipantKycPhotos,
  submitTaskProof,
  updateParticipantLocation,
  updateParticipantProfile,
} from '../services/platformService.ts';
import {
  ActivityEvent,
  Campaign,
  FraudAlert,
  NotificationItem,
  Participant,
  ParticipantPhotos,
  ParticipantPrivatePii,
  PlatformSettings,
  ReferralRecord,
  SupportTicket,
  TaskCategory,
  TaskItem,
  TaskSubmission,
  WalletTransaction,
  WithdrawalMethod,
  WithdrawalRequest,
} from '../types/platform.ts';
import { CameraPoseCapture, CapturedKycPhotosPayload } from './CameraPoseCapture.tsx';
import { CapturedLocationPayload, LocationTrackerCard } from './LocationTrackerCard.tsx';
import { useToast } from './ToastProvider.tsx';

const TelegramBotSimulator = lazy(() =>
  import('./TelegramBotSimulator.tsx').then((m) => ({ default: m.TelegramBotSimulator })),
);

type ParticipantTab = 'overview' | 'tasks' | 'wallet' | 'referrals' | 'profile' | 'bot';

interface ParticipantPortalProps {
  user: User;
  participant: Participant;
  settings: PlatformSettings;
  isAdmin: boolean;
  darkMode: boolean;
  onToggleDark: () => void;
  onOpenAdmin: () => void;
  onRefreshParticipant: () => Promise<void>;
  onSignOut: () => void;
}

const LABELS = {
  en: {
    overview: 'Overview',
    tasks: 'Tasks & Challenges',
    wallet: 'Wallet & Payouts',
    referrals: 'Referrals',
    profile: 'Profile & Support',
    bot: 'Telegram Bot',
    available: 'Available Balance',
    pending: 'Pending Rewards',
    lifetime: 'Lifetime Earnings',
  },
  am: {
    overview: 'አጠቃላይ እይታ',
    tasks: 'ተግባራት እና ውድድሮች',
    wallet: 'ቦርሳ እና ክፍያዎች',
    referrals: 'ግብዣዎች',
    profile: 'መገለጫ እና ድጋፍ',
    bot: 'ቴሌግራም ቦት',
    available: 'ያለው ቀሪ ሂሳብ',
    pending: 'በመጠባበቅ ላይ ያሉ ሽልማቶች',
    lifetime: 'ጠቅላላ ገቢ',
  },
};

export function ParticipantPortal({
  user,
  participant,
  settings,
  isAdmin,
  darkMode,
  onToggleDark,
  onOpenAdmin,
  onRefreshParticipant,
  onSignOut,
}: ParticipantPortalProps) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<ParticipantTab>('overview');
  const [loading, setLoading] = useState(true);
  const [locale, setLocale] = useState<'en' | 'am'>(participant.preferredLocale || 'en');

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [submissions, setSubmissions] = useState<TaskSubmission[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [referrals, setReferrals] = useState<ReferralRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activityEvents, setActivityEvents] = useState<ActivityEvent[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [fraudAlerts, setFraudAlerts] = useState<FraudAlert[]>([]);
  const [privatePii, setPrivatePii] = useState<ParticipantPrivatePii | null>(null);
  const [photos, setPhotos] = useState<ParticipantPhotos | null>(null);

  // Task submission state
  const [categoryFilter, setCategoryFilter] = useState<'all' | TaskCategory>('all');
  const [activeTask, setActiveTask] = useState<TaskItem | null>(null);
  const [proofType, setProofType] = useState<'telegram_check' | 'screenshot_url' | 'link' | 'text'>('link');
  const [proofValue, setProofValue] = useState('');
  const [submittingTask, setSubmittingTask] = useState(false);
  const [tgCheckMsg, setTgCheckMsg] = useState<string | null>(null);
  const [checkingTg, setCheckingTg] = useState(false);

  // Appeal state
  const [appealingSubId, setAppealingSubId] = useState<string | null>(null);
  const [appealText, setAppealText] = useState('');

  // Withdrawal state
  const [wMethod, setWMethod] = useState<WithdrawalMethod>('cbe_birr');
  const [wAmountStr, setWAmountStr] = useState('');
  const [wAccountLabel, setWAccountLabel] = useState(participant.fullName);
  const [wAccountNumber, setWAccountNumber] = useState('');
  const [submittingWithdrawal, setSubmittingWithdrawal] = useState(false);

  // Profile edit & KYC photos state
  const [editName, setEditName] = useState(participant.fullName);
  const [editCity, setEditCity] = useState(participant.city);
  const [editTgUser, setEditTgUser] = useState(participant.telegramUsername);
  const [editCbeAccount, setEditCbeAccount] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPhotos, setSavingPhotos] = useState(false);

  // Support ticket state
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketMsg, setTicketMsg] = useState('');
  const [sendingTicket, setSendingTicket] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const t = LABELS[locale];

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchParticipantPortalData(user.uid);
      setCampaigns(data.campaigns);
      setTasks(data.tasks);
      setSubmissions(data.submissions);
      setTransactions(data.transactions);
      setWithdrawals(data.withdrawals);
      setReferrals(data.referrals);
      setNotifications(data.notifications);
      setActivityEvents(data.activityEvents);
      setTickets(data.tickets);
      setFraudAlerts(data.fraudAlerts);
      setPrivatePii(data.privatePii);
      setPhotos(data.photos);
      const resolvedCbe = participant.cbeAccountNumber || data.privatePii?.cbeAccountNumber || '';
      if (resolvedCbe) {
        setEditCbeAccount(resolvedCbe);
        setWAccountNumber((prev) => prev || resolvedCbe);
      }
      if (data.privatePii?.phoneE164) {
        setEditPhone(data.privatePii.phoneE164);
      }
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to load portal data',
        description: err instanceof Error ? err.message : 'Please try refreshing.',
      });
    } finally {
      setLoading(false);
    }
  }, [pushToast, user.uid]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingRewardsCents = useMemo(
    () =>
      submissions
        .filter((s) => s.status === 'pending' || s.status === 'appealed')
        .reduce((acc, s) => acc + s.rewardCents, 0),
    [submissions],
  );

  const unreadNotifs = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const filteredTasks = useMemo(
    () => (categoryFilter === 'all' ? tasks : tasks.filter((item) => item.category === categoryFilter)),
    [tasks, categoryFilter],
  );

  const campaignMap = useMemo(() => {
    const map = new Map<string, Campaign>();
    campaigns.forEach((c) => map.set(c.id, c));
    return map;
  }, [campaigns]);

  async function handleCheckTelegramMembership(task: TaskItem) {
    if (!participant.telegramUserId) {
      setTgCheckMsg(
        'Live getChatMember verification requires a linked Telegram account; submit your Telegram @username or proof link below.',
      );
      return;
    }
    setCheckingTg(true);
    setTgCheckMsg(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/telegram/verify-membership', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          channelUsername: task.telegramChannelUsername,
          telegramUserId: participant.telegramUserId,
        }),
      });
      const data = await res.json();
      setTgCheckMsg(data.message);
      if (data.verified) {
        setProofType('telegram_check');
        setProofValue(`tg_getChatMember:${task.telegramChannelUsername}:${participant.telegramUserId}:${data.status}`);
        pushToast({ type: 'success', title: 'Telegram Membership Verified', description: data.message });
      } else {
        pushToast({ type: 'info', title: 'Telegram Check Result', description: data.message });
      }
    } catch {
      setTgCheckMsg('Unable to reach Telegram verification service.');
    } finally {
      setCheckingTg(false);
    }
  }

  async function handleSubmitTask(e: React.FormEvent) {
    e.preventDefault();
    if (!activeTask) return;
    setSubmittingTask(true);
    try {
      await submitTaskProof({
        participant,
        task: activeTask,
        proofType,
        proofValue,
        existingSubmissions: submissions,
        settings,
      });
      pushToast({
        type: 'success',
        title: 'Task Proof Submitted',
        description: `Submitted for "${activeTask.title}". Pending verification review.`,
      });
      setActiveTask(null);
      setProofValue('');
      setTgCheckMsg(null);
      await loadData();
      await onRefreshParticipant();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Submission blocked',
        description: err instanceof Error ? err.message : 'Unable to submit proof.',
      });
    } finally {
      setSubmittingTask(false);
    }
  }

  async function handleAppealSubmit(subId: string) {
    if (appealText.trim().length < 5) {
      pushToast({ type: 'error', title: 'Enter a clear appeal explanation (min 5 chars).' });
      return;
    }
    try {
      await appealRejectedSubmission(subId, participant.uid, appealText);
      pushToast({ type: 'success', title: 'Appeal submitted for reviewer reconsideration.' });
      setAppealingSubId(null);
      setAppealText('');
      await loadData();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Appeal failed',
        description: err instanceof Error ? err.message : 'Error submitting appeal.',
      });
    }
  }

  async function handleWithdrawalSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseEtbToCents(wAmountStr);
    if (!cents || cents <= 0) {
      pushToast({ type: 'error', title: 'Enter a valid ETB amount (e.g. 150.00).' });
      return;
    }
    if (wAccountNumber.trim().length < 6) {
      pushToast({ type: 'error', title: 'Enter a valid Telebirr or CBE Birr account number.' });
      return;
    }

    setSubmittingWithdrawal(true);
    try {
      await createWithdrawalRequest({
        participant,
        amountCents: cents,
        method: wMethod,
        accountLabel: wAccountLabel,
        accountNumber: wAccountNumber,
        settings,
        existingWithdrawals: withdrawals,
      });
      pushToast({
        type: 'success',
        title: 'Withdrawal Request Submitted',
        description: `${formatEtbCents(cents)} via ${wMethod === 'telebirr' ? 'Telebirr' : 'CBE Birr'} queued for manual review.`,
      });
      setWAmountStr('');
      setWAccountNumber('');
      await loadData();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Withdrawal request rejected',
        description: err instanceof Error ? err.message : 'Unable to create withdrawal.',
      });
    } finally {
      setSubmittingWithdrawal(false);
    }
  }

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (editCbeAccount.trim() && !normalizeCbeAccountNumber(editCbeAccount)) {
      pushToast({
        type: 'error',
        title: 'Invalid CBE account number',
        description: 'Enter a valid 10 to 16 digit Commercial Bank of Ethiopia account number.',
      });
      return;
    }
    if (!normalizeEthiopianPhoneToE164(editPhone)) {
      pushToast({
        type: 'error',
        title: 'Valid contact phone required',
        description: 'Enter your Ethiopian mobile number (e.g. +251911234567 or 0911234567).',
      });
      return;
    }
    setSavingProfile(true);
    try {
      await updateParticipantProfile(
        participant.uid,
        {
          fullName: editName,
          city: editCity,
          telegramUsername: editTgUser,
          preferredLocale: locale,
          cbeAccountRaw: editCbeAccount,
          phoneRaw: editPhone,
        },
        privatePii,
      );
      await onRefreshParticipant();
      await loadData();
      pushToast({ type: 'success', title: 'Profile, contact phone & CBE account updated' });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Update failed',
        description: err instanceof Error ? err.message : 'Could not update profile.',
      });
    } finally {
      setSavingProfile(false);
    }
  }

  const handleLocationCaptured = useCallback(
    async (loc: CapturedLocationPayload) => {
      try {
        await updateParticipantLocation(participant.uid, loc, privatePii);
        setPrivatePii((prev) =>
          prev
            ? {
                ...prev,
                locationLat: loc.lat,
                locationLng: loc.lng,
                locationAccuracyMeters: loc.accuracyMeters,
                locationCapturedAt: loc.capturedAt,
              }
            : prev,
        );
        await onRefreshParticipant();
      } catch {
        // Silent background sync when permission is open
      }
    },
    [onRefreshParticipant, participant.uid, privatePii],
  );

  const handleLocationClosed = useCallback(
    async (status: 'disabled' | 'unavailable') => {
      if (participant.locationStatus === status) return;
      try {
        await updateParticipantLocation(
          participant.uid,
          { lat: 0, lng: 0, accuracyMeters: 0, capturedAt: '', status },
          privatePii,
        );
        await onRefreshParticipant();
      } catch {
        // Best-effort status sync
      }
    },
    [onRefreshParticipant, participant.locationStatus, participant.uid, privatePii],
  );

  async function handleSavePhotos(payload: CapturedKycPhotosPayload) {
    setSavingPhotos(true);
    try {
      await saveParticipantKycPhotos(participant.uid, payload);
      await onRefreshParticipant();
      await loadData();
      pushToast({
        type: 'success',
        title: 'Verification & Profile Photos Saved',
        description: 'Your face, ear, and profile photos are now available for admin review.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to save photos',
        description: err instanceof Error ? err.message : 'Please try capturing again.',
      });
    } finally {
      setSavingPhotos(false);
    }
  }

  async function handleTicketSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSendingTicket(true);
    try {
      await createSupportTicket(participant, ticketSubject, ticketMsg);
      setTicketSubject('');
      setTicketMsg('');
      pushToast({ type: 'success', title: 'Support ticket created' });
      await loadData();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Failed to open ticket',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setSendingTicket(false);
    }
  }

  async function handleConfirmDeleteAccount() {
    try {
      await requestAccountDeletion(participant.uid);
      await onRefreshParticipant();
      setConfirmDeleteOpen(false);
      pushToast({
        type: 'info',
        title: 'Deletion request recorded',
        description: 'KenFen-Tech compliance staff will process your account deletion request.',
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Request failed',
        description: err instanceof Error ? err.message : 'Error submitting deletion request.',
      });
    }
  }

  const navItems: Array<{ id: ParticipantTab; label: string; icon: React.ReactNode }> = [
    { id: 'overview', label: t.overview, icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'tasks', label: t.tasks, icon: <ListChecks className="w-4 h-4" /> },
    { id: 'wallet', label: t.wallet, icon: <Wallet className="w-4 h-4" /> },
    { id: 'referrals', label: t.referrals, icon: <Users className="w-4 h-4" /> },
    { id: 'profile', label: t.profile, icon: <UserIcon className="w-4 h-4" /> },
    { id: 'bot', label: t.bot, icon: <Bot className="w-4 h-4" /> },
  ];

  const referralDeepLink = `https://t.me/KenFenTechBot?start=${participant.referralCode}`;

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row">
      {/* Sidebar Navigation */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/src/assets/images/kenfen_brand_mark_1796686765162.jpg"
              alt="KenFen-Tech"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-md object-cover border border-slate-200 dark:border-slate-800"
            />
            <span className="font-semibold text-base tracking-tight whitespace-nowrap">KenFen-Tech</span>
          </div>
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

        <div className="mt-auto hidden lg:block p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-3">
            {photos?.profilePhotoDataUrl ? (
              <img
                src={photos.profilePhotoDataUrl}
                alt={participant.fullName}
                className="w-10 h-10 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xs font-semibold shrink-0">
                {participant.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="text-xs space-y-0.5 min-w-0">
              <p className="font-medium text-slate-900 dark:text-slate-100 truncate">{participant.fullName}</p>
              <p className="font-mono text-slate-500 dark:text-slate-400 truncate">{participant.participantId}</p>
              <p className="text-slate-500 dark:text-slate-400 truncate">
                {participant.city} · CBE{' '}
                {participant.cbeAccountNumber || privatePii?.cbeAccountNumber || participant.cbeAccountMasked || '—'}
              </p>
            </div>
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="w-full px-3 py-2 text-xs font-medium rounded-lg border border-emerald-600/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
            >
              Switch to Admin Console
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 truncate">
            <span>Participant Portal</span>
            <span>/</span>
            <span className="font-medium text-slate-900 dark:text-slate-100">
              {navItems.find((n) => n.id === tab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {isAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="lg:hidden px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-600/40 text-emerald-700 dark:text-emerald-300 whitespace-nowrap"
              >
                Admin Console
              </button>
            )}
            <button
              type="button"
              onClick={() => setLocale((prev) => (prev === 'en' ? 'am' : 'en'))}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              {locale === 'en' ? 'አማርኛ' : 'English'}
            </button>
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              aria-label="Refresh portal data"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-7xl w-full mx-auto space-y-6">
          {participant.accountStatus !== 'active' && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-amber-900 dark:text-amber-200">
                  Account Status: {participant.accountStatus.replace('_', ' ')}
                </p>
                <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5">
                  Check your notifications or open a Support ticket if you believe this status needs review.
                </p>
              </div>
            </div>
          )}

          {tab === 'overview' && (
            <div className="space-y-6">
              {/* KPI Summary Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.available}</p>
                  <p className="text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100">
                    {formatEtbCents(participant.availableBalanceCents, locale)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Min withdrawal: {formatEtbCents(settings.minWithdrawalCents, locale)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.pending}</p>
                  <p className="text-2xl font-semibold font-mono text-amber-600 dark:text-amber-400">
                    {formatEtbCents(pendingRewardsCents, locale)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {submissions.filter((s) => s.status === 'pending' || s.status === 'appealed').length} awaiting review
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.lifetime}</p>
                  <p className="text-2xl font-semibold font-mono text-emerald-600 dark:text-emerald-400">
                    {formatEtbCents(participant.lifetimeEarningsCents, locale)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {participant.tasksCompletedCount} approved tasks
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Profile &amp; Camera KYC</p>
                  <p className="text-lg font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    {participant.kycPhotoStatus === 'approved' ? (
                      <>
                        <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        <span>Photos Approved</span>
                      </>
                    ) : participant.kycPhotoStatus === 'pending_review' ? (
                      <>
                        <Camera className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        <span>Photos Submitted</span>
                      </>
                    ) : (
                      <>
                        <Camera className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                        <span>
                          {participant.kycPhotoStatus === 'retake_requested' ? 'Retake Requested' : 'Photos Needed'}
                        </span>
                      </>
                    )}
                  </p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    CBE {participant.cbeAccountNumber || privatePii?.cbeAccountNumber || participant.cbeAccountMasked || 'Not set'} (
                    {(participant.cbeAccountStatus || 'pending_review') === 'approved'
                      ? 'Approved'
                      : (participant.cbeAccountStatus || 'pending_review') === 'rejected'
                        ? 'Rejected'
                        : 'Pending'}
                    ) · {participant.locationStatus === 'captured' ? 'Location Active' : 'Location Off'}
                  </p>
                </div>
              </div>

              {participant.cbeAccountStatus === 'rejected' && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-rose-900 dark:text-rose-200 space-y-0.5">
                    <p className="font-semibold">CBE Bank Account Rejected — Update Required</p>
                    <p>
                      Admin review could not match your CBE account to your full legal name. Check Notifications and update your CBE number in Profile.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('profile')}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
                  >
                    Update CBE Account
                  </button>
                </div>
              )}

              {/* Automatic Device Location Check / Prompt */}
              <LocationTrackerCard
                initialLocation={
                  privatePii?.locationCapturedAt
                    ? {
                        lat: privatePii.locationLat,
                        lng: privatePii.locationLng,
                        accuracyMeters: privatePii.locationAccuracyMeters,
                        capturedAt: privatePii.locationCapturedAt,
                        status: participant.locationStatus || 'captured',
                      }
                    : null
                }
                autoCapture={true}
                onLocationCaptured={handleLocationCaptured}
                onLocationClosed={handleLocationClosed}
              />

              {(participant.kycPhotoStatus === 'not_submitted' ||
                participant.kycPhotoStatus === 'retake_requested' ||
                !participant.kycPhotoStatus) && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-amber-900 dark:text-amber-200 space-y-0.5">
                    <p className="font-semibold">Camera Face &amp; Ear Photos Required</p>
                    <p>
                      Stand in front of your camera to capture your front face, left ear, right ear, and profile photo for admin review.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('profile')}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    Open Camera Capture
                  </button>
                </div>
              )}

              {/* Active Campaigns + Notifications */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Active Promotional Challenges
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('tasks')}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      Browse All Tasks
                    </button>
                  </div>

                  {campaigns.length === 0 ? (
                    <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
                      No published campaigns yet. Check back soon or ask an admin to publish a campaign.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {campaigns.map((camp) => (
                        <div key={camp.id} className="py-3.5 first:pt-0 last:pb-0 space-y-1.5">
                          <div className="flex items-center justify-between gap-3">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{camp.title}</h3>
                            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {camp.status} · {camp.targetCity || 'All Ethiopia'}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-400">{camp.description}</p>
                          <p className="text-xs text-slate-500 dark:text-slate-500 font-mono">
                            {camp.startDate} to {camp.endDate} · Budget {formatEtbCents(camp.budgetCents)}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                <section className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <Bell className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Notifications ({unreadNotifs} unread)</span>
                    </h2>
                  </div>

                  {notifications.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 py-6 text-center">
                      No notifications yet.
                    </p>
                  ) : (
                    <div className="space-y-3 max-h-72 overflow-y-auto pr-1">
                      {notifications.slice(0, 10).map((n) => (
                        <div
                          key={n.id}
                          className={`rounded-lg border p-3 text-xs space-y-1 ${
                            n.read
                              ? 'border-slate-100 dark:border-slate-800/70 opacity-75'
                              : 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">{n.title}</span>
                            {!n.read && (
                              <button
                                type="button"
                                onClick={() => {
                                  void markNotificationRead(n.id).then(loadData);
                                }}
                                className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                              >
                                Mark read
                              </button>
                            )}
                          </div>
                          <p className="text-slate-600 dark:text-slate-400">{n.message}</p>
                          <p className="text-[11px] text-slate-400 font-mono">{formatTimestamp(n.createdAt)}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Recent Activity Timeline */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Recent Activity</h2>
                {activityEvents.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400">No activity events recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {activityEvents.slice(0, 8).map((ev) => (
                      <div key={ev.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                        <span className="text-slate-800 dark:text-slate-200">{ev.summary}</span>
                        <span className="font-mono text-slate-400 shrink-0">{formatTimestamp(ev.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'tasks' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    Available Promotional Tasks
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Complete tasks below to earn ETB rewards. Telegram membership checks use Bot API getChatMember.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      ['all', 'All'],
                      ['telegram_channel', 'Telegram Channel'],
                      ['telegram_group', 'Telegram Group'],
                      ['social_promotion', 'Social'],
                      ['survey', 'Survey'],
                      ['referral', 'Referral'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setCategoryFilter(val)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        categoryFilter === val
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredTasks.length === 0 ? (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  No tasks match the selected category.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {filteredTasks.map((task) => {
                    const camp = campaignMap.get(task.campaignId);
                    const mySubs = submissions.filter((s) => s.taskId === task.id);
                    const latestSub = mySubs[0];
                    return (
                      <div
                        key={task.id}
                        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between space-y-4"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span>
                              {camp?.title || 'Campaign'} · {task.category.replace('_', ' ')}
                            </span>
                            <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                              +{formatEtbCents(task.rewardCents, locale)}
                            </span>
                          </div>
                          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{task.title}</h3>
                          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{task.description}</p>
                          <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                            <p className="font-medium">Instructions:</p>
                            <p>{task.instructions}</p>
                            <p className="text-slate-500 dark:text-slate-400 pt-1 font-mono">
                              Method: {task.verificationMethod.replace('_', ' ')} · Deadline: {task.endDate}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                            {latestSub ? `Status: ${latestSub.status}` : `${task.completionsCount}/${task.maxParticipants} completed`}
                          </span>
                          <button
                            type="button"
                            disabled={task.status !== 'active' || mySubs.filter((s) => s.status !== 'rejected').length >= task.maxPerParticipant}
                            onClick={() => {
                              setActiveTask(task);
                              setProofType(task.verificationMethod === 'telegram_membership' ? 'telegram_check' : 'link');
                              setProofValue('');
                              setTgCheckMsg(null);
                            }}
                            className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 transition-colors whitespace-nowrap"
                          >
                            {mySubs.some((s) => s.status === 'approved')
                              ? 'Completed'
                              : mySubs.some((s) => s.status === 'pending' || s.status === 'appealed')
                                ? 'In Review'
                                : 'Start & Submit Proof'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Active Task Proof Drawer / Form */}
              {activeTask && (
                <div className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Submit Proof: {activeTask.title}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Requirement: {activeTask.submissionRequirements}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTask(null)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                    >
                      Close
                    </button>
                  </div>

                  {activeTask.verificationMethod === 'telegram_membership' && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs">
                          <p className="font-medium text-slate-900 dark:text-slate-100">
                            Telegram Channel Check ({activeTask.telegramChannelUsername})
                          </p>
                          <p className="text-slate-500 dark:text-slate-400">
                            Uses Telegram Bot API <span className="font-mono">getChatMember</span> when linked
                            {participant.telegramUsername ? ` (@${participant.telegramUsername})` : ''}.
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={checkingTg}
                          onClick={() => void handleCheckTelegramMembership(activeTask)}
                          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-emerald-600 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                        >
                          {checkingTg ? 'Checking...' : 'Verify Channel Membership'}
                        </button>
                      </div>
                      {tgCheckMsg && (
                        <p className="text-xs text-amber-700 dark:text-amber-300 font-medium">{tgCheckMsg}</p>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleSubmitTask} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Proof Type
                        </label>
                        <select
                          value={proofType}
                          onChange={(e) => setProofType(e.target.value as typeof proofType)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                        >
                          <option value="link">Public URL / Post Link</option>
                          <option value="screenshot_url">Screenshot Link</option>
                          <option value="text">Written Text Proof</option>
                          <option value="telegram_check">Telegram Membership Confirmation</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Proof Details *
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={1000}
                          value={proofValue}
                          onChange={(e) => setProofValue(e.target.value)}
                          placeholder="Paste post URL, screenshot URL, or written response..."
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => setActiveTask(null)}
                        className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submittingTask}
                        className="px-5 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {submittingTask ? 'Submitting...' : 'Submit Proof for Review'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* My Submissions Table */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    My Task Submissions ({submissions.length})
                  </h3>
                </div>
                {submissions.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500 dark:text-slate-400">
                    You have not submitted any task proofs yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <tr>
                          <th className="py-3 px-4 font-medium">Task</th>
                          <th className="py-3 px-4 font-medium">Submitted</th>
                          <th className="py-3 px-4 font-medium">Proof</th>
                          <th className="py-3 px-4 font-medium text-right">Reward</th>
                          <th className="py-3 px-4 font-medium">Status &amp; Notes</th>
                          <th className="py-3 px-4 font-medium text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {submissions.map((sub) => (
                          <tr key={sub.id}>
                            <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{sub.taskTitle}</td>
                            <td className="py-3 px-4 font-mono text-slate-500">{formatTimestamp(sub.submittedAt)}</td>
                            <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-400">
                              {sub.proofValue}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">{formatEtbCents(sub.rewardCents, locale)}</td>
                            <td className="py-3 px-4">
                              <span
                                className={`font-medium ${
                                  sub.status === 'approved'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : sub.status === 'rejected'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {sub.status}
                              </span>
                              {sub.rejectionReason && (
                                <p className="text-slate-500 dark:text-slate-400 mt-0.5">{sub.rejectionReason}</p>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {sub.status === 'rejected' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAppealingSubId(sub.id);
                                    setAppealText('');
                                  }}
                                  className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  Appeal
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {appealingSubId && (
                  <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex flex-col sm:flex-row items-center gap-3">
                    <input
                      type="text"
                      value={appealText}
                      onChange={(e) => setAppealText(e.target.value)}
                      placeholder="Explain why your rejected submission should be re-evaluated..."
                      className="flex-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setAppealingSubId(null)}
                        className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAppealSubmit(appealingSubId)}
                        className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white"
                      >
                        Submit Appeal
                      </button>
                    </div>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'wallet' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.available}</p>
                  <p className="text-2xl font-semibold font-mono text-slate-900 dark:text-slate-100 mt-1">
                    {formatEtbCents(participant.availableBalanceCents, locale)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.pending}</p>
                  <p className="text-2xl font-semibold font-mono text-amber-600 dark:text-amber-400 mt-1">
                    {formatEtbCents(pendingRewardsCents, locale)}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t.lifetime}</p>
                  <p className="text-2xl font-semibold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                    {formatEtbCents(participant.lifetimeEarningsCents, locale)}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={handleWithdrawalSubmit}
                  className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Request Manual Withdrawal
                    </h3>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Payouts are disbursed manually via Telebirr or CBE Birr after finance review. Minimum:{' '}
                    <span className="font-mono">{formatEtbCents(settings.minWithdrawalCents)}</span> · Hold period:{' '}
                    <span className="font-mono">{settings.withdrawalHoldHours}h</span>.
                  </p>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">
                      Saved CBE:{' '}
                      <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                        {participant.cbeAccountNumber || privatePii?.cbeAccountNumber || participant.cbeAccountMasked || 'Not set'}
                      </span>
                    </span>
                    <span
                      className={`font-medium ${
                        (participant.cbeAccountStatus || 'pending_review') === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : (participant.cbeAccountStatus || 'pending_review') === 'rejected'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {(participant.cbeAccountStatus || 'pending_review') === 'approved'
                        ? 'CBE Approved'
                        : (participant.cbeAccountStatus || 'pending_review') === 'rejected'
                          ? 'CBE Rejected'
                          : 'CBE Pending Review'}
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Payment Method
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {(
                        [
                          ['telebirr', 'Telebirr'],
                          ['cbe_birr', 'CBE Birr'],
                        ] as const
                      ).map(([val, label]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setWMethod(val)}
                          className={`py-2 px-3 text-xs font-medium rounded-lg border transition-colors ${
                            wMethod === val
                              ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Amount (ETB) *
                    </label>
                    <input
                      type="text"
                      required
                      value={wAmountStr}
                      onChange={(e) => setWAmountStr(e.target.value)}
                      placeholder="150.00"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Recipient Account Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={wAccountLabel}
                      onChange={(e) => setWAccountLabel(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {wMethod === 'telebirr' ? 'Telebirr Mobile Number *' : 'CBE Birr Account / Mobile *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={wAccountNumber}
                      onChange={(e) => setWAccountNumber(e.target.value)}
                      placeholder="+251 911 ... or account number"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      Your full payout account is visible only to you and authorized KenFen-Tech finance admins for verification.
                    </p>
                    {participant.cbeAccountMasked && !(participant.cbeAccountNumber || privatePii?.cbeAccountNumber) && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                        Legacy account note: enter your full CBE number above or save it once in Profile so admins can verify it.
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submittingWithdrawal}
                    className="w-full py-2.5 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {submittingWithdrawal ? 'Submitting Request...' : 'Submit Withdrawal Request'}
                  </button>
                </form>

                <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Withdrawal Requests &amp; Payment Records
                    </h3>
                  </div>
                  {withdrawals.length === 0 ? (
                    <p className="p-6 text-sm text-slate-500 dark:text-slate-400">No withdrawal requests yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <tr>
                            <th className="py-3 px-4 font-medium">Reference</th>
                            <th className="py-3 px-4 font-medium">Method</th>
                            <th className="py-3 px-4 font-medium text-right">Amount</th>
                            <th className="py-3 px-4 font-medium">Status</th>
                            <th className="py-3 px-4 font-medium">Payment Ref</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {withdrawals.map((w) => (
                            <tr key={w.id}>
                              <td className="py-3 px-4 font-mono">{w.withdrawalRef}</td>
                              <td className="py-3 px-4">
                                {w.method === 'telebirr' ? 'Telebirr' : 'CBE Birr'} ·{' '}
                                <span className="font-mono tabular-nums">{w.accountNumber || w.accountNumberMasked}</span>
                              </td>
                              <td className="py-3 px-4 text-right font-mono">{formatEtbCents(w.amountCents, locale)}</td>
                              <td className="py-3 px-4">
                                <span
                                  className={`font-medium ${
                                    w.status === 'paid'
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : w.status === 'rejected'
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-amber-600 dark:text-amber-400'
                                  }`}
                                >
                                  {w.status}
                                </span>
                                {w.rejectionReason && (
                                  <p className="text-slate-500 mt-0.5">{w.rejectionReason}</p>
                                )}
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-500">
                                {w.paymentReference ? `${w.paymentReference} (${w.actualPaymentDate})` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Immutable Transaction Ledger */}
              <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Immutable Financial Ledger
                  </h3>
                </div>
                {transactions.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500 dark:text-slate-400">No ledger transactions recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-medium">Tx Ref</th>
                          <th className="py-3 px-4 font-medium">Type</th>
                          <th className="py-3 px-4 font-medium">Description</th>
                          <th className="py-3 px-4 font-medium text-right">Amount</th>
                          <th className="py-3 px-4 font-medium text-right">Balance After</th>
                          <th className="py-3 px-4 font-medium">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {transactions.map((tx) => (
                          <tr key={tx.id}>
                            <td className="py-3 px-4 font-mono">{tx.txRef}</td>
                            <td className="py-3 px-4">{tx.type.replace('_', ' ')}</td>
                            <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{tx.description}</td>
                            <td
                              className={`py-3 px-4 text-right font-mono font-medium ${
                                tx.direction === 'credit'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              }`}
                            >
                              {tx.direction === 'credit' ? '+' : '-'}
                              {formatEtbCents(tx.amountCents, locale)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">
                              {formatEtbCents(tx.balanceAfterCents, locale)}
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-500">{formatTimestamp(tx.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}

          {tab === 'referrals' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                      KenFen-Tech Referral Program
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      Earn {formatEtbCents(settings.referralRewardCents)} when an invited participant registers their permanent profile and qualifies. Self-referrals and duplicate loops are automatically blocked.
                    </p>
                  </div>
                  <div className="font-mono text-sm font-semibold px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
                    Code: {participant.referralCode}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                  <input
                    type="text"
                    readOnly
                    value={referralDeepLink}
                    className="flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-700 dark:text-slate-300"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(referralDeepLink);
                      pushToast({ type: 'success', title: 'Referral link copied' });
                    }}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Telegram Link</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Referral History ({referrals.length})
                  </h3>
                </div>
                {referrals.length === 0 ? (
                  <p className="p-6 text-sm text-slate-500 dark:text-slate-400">
                    No referrals recorded yet. Share your code above to invite Ethiopian peers.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                        <tr>
                          <th className="py-3 px-4 font-medium">Invited Participant</th>
                          <th className="py-3 px-4 font-medium">Date</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium text-right">Bonus</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {referrals.map((r) => (
                          <tr key={r.id}>
                            <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">{r.referredName}</td>
                            <td className="py-3 px-4 font-mono text-slate-500">{formatTimestamp(r.createdAt)}</td>
                            <td className="py-3 px-4">{r.status.replace('_', ' ')}</td>
                            <td className="py-3 px-4 text-right font-mono">{formatEtbCents(r.rewardCents, locale)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-6 space-y-6">
                <form
                  onSubmit={handleSaveProfile}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex items-center gap-4">
                    {photos?.profilePhotoDataUrl ? (
                      <img
                        src={photos.profilePhotoDataUrl}
                        alt={participant.fullName}
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-16 rounded-xl bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-lg font-semibold shrink-0">
                        {participant.fullName.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Permanent Participant Profile
                      </h3>
                      <p className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        {participant.participantId}
                        {participant.telegramUsername ? ` · @${participant.telegramUsername}` : ''}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Full Legal Name
                    </label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Contact Phone Number * (No Verification)
                      </label>
                      <input
                        type="tel"
                        required
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        placeholder="+251 911 234 567"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Saved: <span className="font-mono">{participant.phoneNumberMasked || 'Not set'}</span>
                      </p>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        CBE Bank Account Number
                      </label>
                      <input
                        type="text"
                        value={editCbeAccount}
                        onChange={(e) => setEditCbeAccount(e.target.value.replace(/[^0-9\s\-]/g, ''))}
                        placeholder="1000123456789"
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        Saved:{' '}
                        <span className="font-mono tabular-nums">
                          {participant.cbeAccountNumber || privatePii?.cbeAccountNumber || participant.cbeAccountMasked || 'Not set'}
                        </span>{' '}
                        ·{' '}
                        <span
                          className={
                            (participant.cbeAccountStatus || 'pending_review') === 'approved'
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : (participant.cbeAccountStatus || 'pending_review') === 'rejected'
                                ? 'text-rose-600 dark:text-rose-400 font-medium'
                                : 'text-amber-600 dark:text-amber-400 font-medium'
                          }
                        >
                          {(participant.cbeAccountStatus || 'pending_review') === 'approved'
                            ? 'Approved by Admin'
                            : (participant.cbeAccountStatus || 'pending_review') === 'rejected'
                              ? 'Rejected — update to re-verify'
                              : 'Pending Admin Review'}
                        </span>
                      </p>
                      {participant.cbeAccountMasked && !(participant.cbeAccountNumber || privatePii?.cbeAccountNumber) && (
                        <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1">
                          Older account: enter your full CBE number above and click Save Permitted Changes so admins can verify it.
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        City
                      </label>
                      <select
                        value={editCity}
                        onChange={(e) => setEditCity(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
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
                        Telegram Username
                      </label>
                      <input
                        type="text"
                        value={editTgUser}
                        onChange={(e) => setEditTgUser(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {savingProfile ? 'Saving...' : 'Save Permitted Changes'}
                  </button>
                </form>

                {/* Device Location Status */}
                <LocationTrackerCard
                  initialLocation={
                    privatePii?.locationCapturedAt
                      ? {
                          lat: privatePii.locationLat,
                          lng: privatePii.locationLng,
                          accuracyMeters: privatePii.locationAccuracyMeters,
                          capturedAt: privatePii.locationCapturedAt,
                          status: participant.locationStatus || 'captured',
                        }
                      : null
                  }
                  autoCapture={false}
                  onLocationCaptured={handleLocationCaptured}
                  onLocationClosed={handleLocationClosed}
                />

                {/* Multi-Angle Camera Verification & Profile Photos */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Camera Face, Ear &amp; Profile Photos
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Stand in front of your camera and capture your face, left ear, right ear, and portrait.
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                      {(participant.kycPhotoStatus || 'not_submitted').replace('_', ' ')}
                    </span>
                  </div>

                  <CameraPoseCapture
                    initialPhotos={photos}
                    onSavePhotos={handleSavePhotos}
                    saving={savingPhotos}
                    submitLabel="Save & Submit Photos for Admin Review"
                  />

                  {privatePii && (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                      <p>
                        Terms Accepted: <span className="font-mono">{privatePii.termsVersion}</span> ({formatTimestamp(privatePii.termsAcceptedAt)})
                      </p>
                      <p>
                        Privacy Accepted: <span className="font-mono">{privatePii.privacyVersion}</span> ({formatTimestamp(privatePii.privacyAcceptedAt)})
                      </p>
                    </div>
                  )}
                </div>

                {/* Account Deletion */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Data &amp; Privacy Controls</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Request permanent deletion of your participant account and private contact data (immutable financial audit entries are retained per compliance rules).
                  </p>
                  {!confirmDeleteOpen ? (
                    <button
                      type="button"
                      disabled={participant.accountStatus === 'deletion_requested'}
                      onClick={() => setConfirmDeleteOpen(true)}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                    >
                      {participant.accountStatus === 'deletion_requested'
                        ? 'Deletion Request Pending'
                        : 'Request Account Deletion'}
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteAccount()}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 text-white"
                      >
                        Confirm Deletion Request
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteOpen(false)}
                        className="px-3.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Support & Fraud Appeals */}
              <div className="lg:col-span-6 space-y-6">
                <form
                  onSubmit={handleTicketSubmit}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex items-center gap-2">
                    <HelpCircle className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                      Support &amp; Dispute Center
                    </h3>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Subject</label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={120}
                      value={ticketSubject}
                      onChange={(e) => setTicketSubject(e.target.value)}
                      placeholder="Withdrawal inquiry, verification help, or dispute..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Message</label>
                    <textarea
                      required
                      minLength={5}
                      maxLength={1500}
                      rows={3}
                      value={ticketMsg}
                      onChange={(e) => setTicketMsg(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={sendingTicket}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {sendingTicket ? 'Sending...' : 'Submit Support Ticket'}
                  </button>
                </form>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    My Support Tickets ({tickets.length})
                  </h3>
                  {tickets.length === 0 ? (
                    <p className="text-xs text-slate-500">No support tickets submitted.</p>
                  ) : (
                    <div className="space-y-3">
                      {tickets.map((tkt) => (
                        <div key={tkt.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold">{tkt.subject}</span>
                            <span className="font-mono text-slate-500">{tkt.status}</span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-400">{tkt.message}</p>
                          {tkt.adminReply && (
                            <p className="text-emerald-700 dark:text-emerald-300 pt-1">
                              Staff Reply: {tkt.adminReply}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {fraudAlerts.length > 0 && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-5 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Compliance Review Notices
                    </h3>
                    {fraudAlerts.map((alert) => (
                      <div key={alert.id} className="text-xs space-y-2 border-t border-slate-100 dark:border-slate-800 pt-2">
                        <p className="font-medium">
                          {alert.indicators.join(', ')} · Status: {alert.status}
                        </p>
                        <p className="text-slate-500">{alert.evidence}</p>
                        {!alert.appealNote && (
                          <button
                            type="button"
                            onClick={() => {
                              void appealFraudAlert(alert.id, 'Participant requested manual review of flagged activity.').then(loadData);
                              pushToast({ type: 'success', title: 'Review appeal logged' });
                            }}
                            className="text-emerald-700 dark:text-emerald-400 font-medium hover:underline"
                          >
                            Request Human Review Appeal
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'bot' && (
            <Suspense
              fallback={
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
                  Loading Telegram Bot Console...
                </div>
              }
            >
              <TelegramBotSimulator user={user} defaultTelegramId={participant.telegramUserId} />
            </Suspense>
          )}
        </main>
      </div>
    </div>
  );
}

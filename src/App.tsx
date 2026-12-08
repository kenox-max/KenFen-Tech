/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { AuthLanding } from './components/AuthLanding.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { ToastProvider } from './components/ToastProvider.tsx';
import {
  auth,
  BOOTSTRAPPED_SUPER_ADMIN_EMAIL,
  db,
  googleAuthProvider,
} from './lib/firebase.ts';
import { getPlatformSettings } from './services/platformService.ts';
import {
  AdminRole,
  AdminUser,
  DEFAULT_PLATFORM_SETTINGS,
  Participant,
  PlatformSettings,
} from './types/platform.ts';

const AdminConsole = lazy(() =>
  import('./components/AdminConsole.tsx').then((m) => ({ default: m.AdminConsole })),
);
const ParticipantPortal = lazy(() =>
  import('./components/ParticipantPortal.tsx').then((m) => ({ default: m.ParticipantPortal })),
);
const RegistrationWizard = lazy(() =>
  import('./components/RegistrationWizard.tsx').then((m) => ({ default: m.RegistrationWizard })),
);

function ScreenLoader({ label = 'Loading KenFen-Tech Platform...' }: { label?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 text-sm">
      {label}
    </div>
  );
}

function KenFenAppShell() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [participant, setParticipant] = useState<Participant | null>(null);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [settings, setSettings] = useState<PlatformSettings>({
    ...DEFAULT_PLATFORM_SETTINGS,
    updatedAt: '',
  });
  const [profileLoading, setProfileLoading] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState<'participant' | 'admin'>('participant');
  const [darkMode, setDarkMode] = useState(false);

  const loadedUidRef = useRef<string | null>(null);
  const settingsLoadedRef = useRef(false);

  const toggleDark = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      return next;
    });
  }, []);

  const loadSessionContext = useCallback(async (currentUser: User, options?: { silent?: boolean }) => {
    const isInitialForUser = !options?.silent && loadedUidRef.current !== currentUser.uid;
    if (isInitialForUser) {
      setProfileLoading(true);
    }
    try {
      const [partSnap, adminSnap, loadedSettings] = await Promise.all([
        getDoc(doc(db, 'participants', currentUser.uid)),
        getDoc(doc(db, 'admins', currentUser.uid)),
        settingsLoadedRef.current ? Promise.resolve(null) : getPlatformSettings(),
      ]);

      if (loadedSettings) {
        setSettings(loadedSettings);
        settingsLoadedRef.current = true;
      }

      let resolvedRole: AdminRole | null = null;
      if (currentUser.email === BOOTSTRAPPED_SUPER_ADMIN_EMAIL && currentUser.emailVerified) {
        resolvedRole = 'super_admin';
      } else if (adminSnap.exists()) {
        const adm = adminSnap.data() as AdminUser;
        if (adm.status === 'active') {
          resolvedRole = adm.role;
        }
      }
      setAdminRole(resolvedRole);

      if (partSnap.exists()) {
        setParticipant(partSnap.data() as Participant);
      } else {
        setParticipant(null);
      }

      if (isInitialForUser && resolvedRole && !partSnap.exists()) {
        setWorkspaceMode('admin');
      }
      loadedUidRef.current = currentUser.uid;
    } catch (err) {
      if (!options?.silent) {
        const msg = err instanceof Error ? err.message : 'Unable to load session profile.';
        setAuthError(msg);
      }
    } finally {
      if (isInitialForUser) {
        setProfileLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (firebaseUser) => {
        setUser(firebaseUser);
        setAuthReady(true);
        if (firebaseUser) {
          if (loadedUidRef.current !== firebaseUser.uid) {
            void loadSessionContext(firebaseUser);
          }
        } else {
          loadedUidRef.current = null;
          setParticipant(null);
          setAdminRole(null);
          setProfileLoading(false);
        }
      },
      (err) => {
        setAuthError(err instanceof Error ? err.message : 'Authentication initialization failed.');
        setAuthReady(true);
      },
    );
    return unsubscribe;
  }, [loadSessionContext]);

  async function handleSignIn() {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    loadedUidRef.current = null;
    setWorkspaceMode('participant');
  }

  const handleRefreshParticipantSilent = useCallback(async () => {
    if (!user) return;
    await loadSessionContext(user, { silent: true });
  }, [loadSessionContext, user]);

  if (!authReady || (user && profileLoading)) {
    return <ScreenLoader />;
  }

  if (!user) {
    return (
      <AuthLanding
        onSignIn={() => void handleSignIn()}
        signingIn={signingIn}
        authError={authError}
        darkMode={darkMode}
        onToggleDark={toggleDark}
      />
    );
  }

  if (adminRole && (workspaceMode === 'admin' || !participant)) {
    return (
      <Suspense fallback={<ScreenLoader label="Loading Admin Console..." />}>
        <AdminConsole
          user={user}
          adminRole={adminRole}
          settings={settings}
          hasParticipantProfile={Boolean(participant)}
          darkMode={darkMode}
          onToggleDark={toggleDark}
          onOpenParticipant={() => setWorkspaceMode('participant')}
          onSettingsUpdated={async () => {
            const next = await getPlatformSettings();
            setSettings(next);
          }}
          onSignOut={() => void handleSignOut()}
        />
      </Suspense>
    );
  }

  if (authError && !participant && !adminRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full rounded-xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Session Error
          </h2>
          <p className="text-sm text-rose-700 dark:text-rose-300 break-words">
            {authError}
          </p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void loadSessionContext(user)}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!participant) {
    return (
      <Suspense fallback={<ScreenLoader label="Loading Registration..." />}>
        <RegistrationWizard
          user={user}
          settings={settings}
          onRegistered={(created) => {
            setParticipant(created);
            void loadSessionContext(user, { silent: true });
          }}
          onSignOut={() => void handleSignOut()}
        />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={<ScreenLoader label="Loading Participant Portal..." />}>
      <ParticipantPortal
        user={user}
        participant={participant}
        settings={settings}
        isAdmin={Boolean(adminRole)}
        darkMode={darkMode}
        onToggleDark={toggleDark}
        onOpenAdmin={() => setWorkspaceMode('admin')}
        onRefreshParticipant={handleRefreshParticipantSilent}
        onSignOut={() => void handleSignOut()}
      />
    </Suspense>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <KenFenAppShell />
      </ToastProvider>
    </ErrorBoundary>
  );
}

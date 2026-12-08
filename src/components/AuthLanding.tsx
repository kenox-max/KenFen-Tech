import { ArrowRight, Moon, ShieldCheck, Sun, Users, Wallet } from 'lucide-react';

interface AuthLandingProps {
  onSignIn: () => void;
  signingIn: boolean;
  authError: string | null;
  darkMode: boolean;
  onToggleDark: () => void;
}

export function AuthLanding({
  onSignIn,
  signingIn,
  authError,
  darkMode,
  onToggleDark,
}: AuthLandingProps) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-3 text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            <img
              src="/src/assets/images/kenfen_brand_mark_1796686765162.jpg"
              alt="KenFen-Tech emblem"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-md object-cover border border-slate-200 dark:border-slate-800"
            />
            <span>KenFen-Tech</span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#architecture" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0">
              Platform
            </a>
            <a href="#rewards" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0">
              ETB Rewards
            </a>
            <a href="#telegram" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0">
              Telegram Bot
            </a>
            <a href="#security" className="hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap shrink-0">
              Security
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle color theme"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {signingIn ? 'Signing in...' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        <section className="max-w-7xl mx-auto px-6 py-12 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 tracking-wide">
              Ethiopia · Community Growth &amp; Promotional Rewards
            </p>
            <h1 className="text-4xl lg:text-5xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 leading-tight [text-wrap:balance]">
              Verified community challenges with transparent ETB rewards.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
              Register one permanent KenFen-Tech participant account across all current and future campaigns, complete verified Telegram and social tasks, and track manual Telebirr or CBE Birr payouts on an immutable financial ledger.
            </p>

            {authError && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 text-sm text-rose-800 dark:text-rose-200">
                {authError}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onSignIn}
                disabled={signingIn}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-medium rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <span>{signingIn ? 'Connecting Account...' : 'Continue with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Permanent ID · Privacy-Isolated PII · Role-Protected Staff Console
              </span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[320px] rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-900">
              <img
                src="/src/assets/images/kenfen_hero_hub_1796686765801.jpg"
                alt="KenFen-Tech innovation workspace in Addis Ababa"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </section>

        <section id="architecture" className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/50">
          <div className="max-w-7xl mx-auto px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div id="rewards" className="space-y-2">
              <Wallet className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                01. Fixed-Precision ETB Ledger
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                All balances operate in integer ETB cents inside atomic transactions with duplicate-credit protection and manual Telebirr / CBE Birr disbursement tracking.
              </p>
            </div>

            <div id="telegram" className="space-y-2">
              <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                02. Telegram Bot &amp; Membership Verification
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Webhook-driven onboarding, persistent Telegram ID uniqueness, and live <span className="font-mono text-xs">getChatMember</span> verification for official channels.
              </p>
            </div>

            <div id="security" className="space-y-2">
              <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                03. Explainable Anti-Fraud &amp; CRM
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                0–100 risk scoring surfaces duplicate proof hashes, rapid bursts, and referral anomalies for human review—never blind automated bans.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-6 px-6">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <span>KenFen-Tech · Addis Ababa, Ethiopia</span>
          <span>Terms v2026.1 · Privacy Notice v2026.1 · Ethiopian Birr (ETB)</span>
        </div>
      </footer>
    </div>
  );
}

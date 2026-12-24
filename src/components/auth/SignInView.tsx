import React from 'react';
import { LockKeyhole, Moon, ShieldCheck, Sun } from 'lucide-react';
import { BRAND_LOGOS } from '../../data/branding';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { Button } from '../ui/Button';

export function SignInView() {
  const { signInWithGoogle, authLoading, authError } = useAuth();
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      <header className="flex h-16 items-center justify-between border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6">
        <div className="flex items-center gap-3">
          <div className="flex items-center rounded-lg bg-white px-2.5 py-1 border border-slate-200/80">
            <img
              src={BRAND_LOGOS.horizontalWordmark}
              alt="BIMACE logo"
              className="h-7 w-auto object-contain"
            />
          </div>
          <span className="h-5 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            PeopleNest
          </span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden shadow-sm">
          {/* Left Navy Brand Panel */}
          <div className="bg-navy-950 text-white p-8 sm:p-10 flex flex-col justify-between">
            <div>
              <div className="mb-6 inline-flex items-center justify-center rounded-xl bg-white p-3 shadow-md">
                <img
                  src={BRAND_LOGOS.fullEmblem}
                  alt="BIMACE 2.0 Business Development"
                  className="h-24 w-24 sm:h-28 sm:w-28 object-contain"
                />
              </div>
              <p className="text-xs font-medium text-blue-200">
                Enterprise Human Resource Management
              </p>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-balance">
                Unified workforce, attendance, leave, and payroll governance.
              </h1>
              <p className="mt-3 text-sm text-slate-300 leading-relaxed">
                PeopleNest enforces role-based access control across Super Admin, HR Admin, Manager, and Employee accounts with company-isolated records and full auditability.
              </p>
            </div>

            <div className="mt-8 pt-6 border-t border-navy-800 space-y-3 text-xs text-slate-300">
              <div className="flex items-center gap-2.5">
                <ShieldCheck className="h-4 w-4 text-blue-300 shrink-0" />
                <span>Backend-enforced security rules and PII isolation</span>
              </div>
              <div className="flex items-center gap-2.5">
                <LockKeyhole className="h-4 w-4 text-blue-300 shrink-0" />
                <span>Verified identity sessions and immutable change audit logs</span>
              </div>
            </div>
          </div>

          {/* Right Sign-In Card */}
          <div className="p-8 sm:p-10 flex flex-col justify-center">
            <h2 className="font-display text-xl font-semibold text-slate-900 dark:text-slate-100">
              Sign in to PeopleNest
            </h2>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
              Authenticate with your organization Google account to access your workspace.
            </p>

            {authError && (
              <div
                role="alert"
                className="mt-5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300"
              >
                {authError}
              </div>
            )}

            <div className="mt-6">
              <Button
                variant="primary"
                className="w-full h-11"
                disabled={authLoading}
                onClick={signInWithGoogle}
              >
                {authLoading ? 'Verifying session...' : 'Continue with Google'}
              </Button>
            </div>

            <p className="mt-5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Your assigned role (Super Admin, HR Admin, Manager, or Employee) determines available modules, reports, and approval actions.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

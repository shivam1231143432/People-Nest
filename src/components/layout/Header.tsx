import React from 'react';
import { Bell, Cake, LogOut, Menu, Moon, ShieldCheck, Sun } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { NAVIGATION_ITEMS, ROLE_PROFILES } from '../../data/navigation';
import { ModuleId, UserRole } from '../../types/hrms';
import { Avatar } from '../ui/Avatar';

interface HeaderProps {
  activeModule: ModuleId;
  activeRole: UserRole;
  unreadNotifications: number;
  todayCelebrationsCount?: number;
  onChangePreviewRole: (role: UserRole) => void;
  onOpenMobileNav: () => void;
  onNavigateNotifications: () => void;
  onOpenCelebrations?: () => void;
}

export function Header({
  activeModule,
  activeRole,
  unreadNotifications,
  todayCelebrationsCount = 0,
  onChangePreviewRole,
  onOpenMobileNav,
  onNavigateNotifications,
  onOpenCelebrations,
}: HeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const { userProfile, signOutUser } = useAuth();
  const currentNav = NAVIGATION_ITEMS.find((n) => n.id === activeModule);

  const realRole = userProfile?.role ?? UserRole.EMPLOYEE;
  const isSuperAdmin = realRole === UserRole.SUPER_ADMIN;
  const displayName = userProfile?.displayName ?? 'Workspace User';
  const displayTitle = userProfile?.jobTitle ?? ROLE_PROFILES[realRole].label;
  const avatarSrc = userProfile?.photoUrl || '';

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm px-4 sm:px-6">
      {/* Left: Mobile Trigger & Contextual Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="inline-flex lg:hidden h-10 w-10 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2 text-sm min-w-0">
          <span className="hidden sm:inline font-medium text-slate-400 dark:text-slate-500 whitespace-nowrap">
            PeopleNest
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
            /
          </span>
          <h1 className="font-display text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-50 truncate">
            {currentNav?.label ?? 'Dashboard'}
          </h1>
        </div>
      </div>

      {/* Right: Role Indicator/Preview, Theme Switch, Notifications, Profile & Sign Out */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {isSuperAdmin ? (
          <label className="hidden md:flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 h-9 text-xs text-slate-700 dark:text-slate-200">
            <ShieldCheck className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">View:</span>
            <select
              aria-label="Preview role view"
              value={activeRole}
              onChange={(e) => onChangePreviewRole(e.target.value as UserRole)}
              className="bg-transparent font-medium text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer pr-1"
            >
              {Object.values(ROLE_PROFILES).map((rp) => (
                <option key={rp.role} value={rp.role} className="bg-white dark:bg-slate-900">
                  {rp.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="hidden md:flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-2.5 h-9 text-xs font-medium text-slate-700 dark:text-slate-200">
            <ShieldCheck className="h-3.5 w-3.5 text-navy-700 dark:text-blue-400 shrink-0" />
            <span className="whitespace-nowrap">{ROLE_PROFILES[realRole].label}</span>
          </div>
        )}

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
        </button>

        {todayCelebrationsCount > 0 && onOpenCelebrations && (
          <button
            type="button"
            onClick={onOpenCelebrations}
            aria-label="View today's birthdays and anniversaries"
            title="Today's Birthdays & Work Anniversaries"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors cursor-pointer"
          >
            <Cake className="h-4 w-4" />
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-mono font-semibold text-white tabular-nums">
              {todayCelebrationsCount}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onNavigateNotifications}
          aria-label="View notifications"
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Bell className="h-4 w-4" />
          {unreadNotifications > 0 && (
            <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-navy-700 px-1 text-[10px] font-mono font-semibold text-white tabular-nums">
              {unreadNotifications}
            </span>
          )}
        </button>

        <div className="hidden sm:flex items-center gap-2.5 pl-2 border-l border-slate-200 dark:border-slate-800">
          <Avatar src={avatarSrc} name={displayName} size="sm" />
          <div className="hidden xl:block leading-tight">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap max-w-[140px] truncate">
              {displayName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap max-w-[140px] truncate">
              {displayTitle}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void signOutUser()}
          aria-label="Sign out"
          title="Sign out"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}

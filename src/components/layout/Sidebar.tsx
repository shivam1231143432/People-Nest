import React from 'react';
import {
  LayoutDashboard,
  Users,
  Building2,
  Briefcase,
  Clock,
  CalendarClock,
  CalendarOff,
  FileSpreadsheet,
  FileText,
  Wallet,
  Target,
  Receipt,
  FolderLock,
  BarChart3,
  Bell,
  Settings,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { BRAND_LOGOS } from '../../data/branding';
import { NAVIGATION_ITEMS, ROLE_PROFILES, SECTION_LABELS } from '../../data/navigation';
import { useAuth } from '../../context/AuthContext';
import { ModuleId, NavigationItem, UserRole } from '../../types/hrms';

interface SidebarProps {
  activeModule: ModuleId;
  activeRole: UserRole;
  collapsed: boolean;
  mobileOpen: boolean;
  unreadNotifications: number;
  onSelectModule: (id: ModuleId) => void;
  onChangeRole: (role: UserRole) => void;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
}

const MODULE_ICONS: Record<ModuleId, React.ComponentType<{ className?: string }>> = {
  [ModuleId.DASHBOARD]: LayoutDashboard,
  [ModuleId.EMPLOYEES]: Users,
  [ModuleId.DEPARTMENTS]: Building2,
  [ModuleId.DESIGNATIONS]: Briefcase,
  [ModuleId.ATTENDANCE]: Clock,
  [ModuleId.SHIFTS]: CalendarClock,
  [ModuleId.LEAVE]: CalendarOff,
  [ModuleId.TIMESHEETS]: FileSpreadsheet,
  [ModuleId.PAYROLL]: Wallet,
  [ModuleId.MY_PAYSLIPS]: FileText,
  [ModuleId.PERFORMANCE]: Target,
  [ModuleId.EXPENSES]: Receipt,
  [ModuleId.DOCUMENTS]: FolderLock,
  [ModuleId.REPORTS]: BarChart3,
  [ModuleId.NOTIFICATIONS]: Bell,
  [ModuleId.SETTINGS]: Settings,
};

const SECTIONS: NavigationItem['section'][] = [
  'core',
  'time',
  'compensation',
  'insights',
  'system',
];

function BrandMark({ collapsed = false }: { collapsed?: boolean }) {
  if (collapsed) {
    return (
      <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white p-1 shadow-sm shrink-0">
        <img
          src={BRAND_LOGOS.stackedMark}
          alt="BIMACE logo"
          className="h-full w-full object-contain"
        />
      </div>
    );
  }
  return (
    <div className="flex items-center rounded-lg bg-white px-2 py-1 shadow-sm shrink-0">
      <img
        src={BRAND_LOGOS.horizontalWordmark}
        alt="BIMACE logo"
        className="h-5 w-auto object-contain"
      />
    </div>
  );
}

export function Sidebar({
  activeModule,
  activeRole,
  collapsed,
  mobileOpen,
  unreadNotifications,
  onSelectModule,
  onChangeRole,
  onToggleCollapse,
  onCloseMobile,
}: SidebarProps) {
  const { userProfile } = useAuth();
  const isSuperAdmin = userProfile?.role === UserRole.SUPER_ADMIN;
  const visibleItems = NAVIGATION_ITEMS.filter((item) =>
    item.allowedRoles.includes(activeRole)
  );

  const renderNavList = (isCollapsed: boolean) => (
    <nav aria-label="Primary Sidebar" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
      {SECTIONS.map((section) => {
        const items = visibleItems.filter((item) => item.section === section);
        if (items.length === 0) return null;

        return (
          <div key={section}>
            {!isCollapsed && (
              <p className="px-2.5 mb-1.5 text-[11px] font-medium tracking-wide text-slate-400/90">
                {SECTION_LABELS[section]}
              </p>
            )}
            <ul className="space-y-0.5">
              {items.map((item) => {
                const Icon = MODULE_ICONS[item.id];
                const isActive = activeModule === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectModule(item.id);
                        onCloseMobile();
                      }}
                      title={isCollapsed ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      className={`group flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-white ${
                        isActive
                          ? 'bg-navy-700 text-white'
                          : 'text-slate-300 hover:bg-navy-900/90 hover:text-white'
                      } ${isCollapsed ? 'justify-center px-2' : ''}`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive
                            ? 'text-blue-200'
                            : 'text-slate-400 group-hover:text-slate-200'
                        }`}
                      />
                      {!isCollapsed && (
                        <span className="flex-1 text-left truncate">{item.label}</span>
                      )}
                      {!isCollapsed &&
                        item.id === ModuleId.NOTIFICATIONS &&
                        unreadNotifications > 0 && (
                          <span className="text-xs font-mono tabular-nums text-blue-200">
                            {unreadNotifications}
                          </span>
                        )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Fixed Rail */}
      <aside
        className={`hidden lg:flex flex-col shrink-0 bg-navy-950 text-white border-r border-navy-900 transition-[width] duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div
          className={`flex h-16 items-center border-b border-navy-900 px-4 ${
            collapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandMark collapsed={collapsed} />
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <p className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap truncate">
                  PeopleNest
                </p>
                <p className="text-[10px] font-medium text-blue-200/80 whitespace-nowrap">
                  HR Workspace
                </p>
              </div>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              className="rounded-md p-1.5 text-slate-400 hover:bg-navy-900 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
        </div>

        {collapsed && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Expand sidebar"
              className="rounded-md p-1.5 text-slate-400 hover:bg-navy-900 hover:text-white transition-colors cursor-pointer"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {renderNavList(collapsed)}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-navy-950 text-white shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-navy-900 px-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandMark />
                <div className="min-w-0 leading-tight">
                  <p className="font-display text-sm font-bold tracking-tight text-white whitespace-nowrap">
                    PeopleNest
                  </p>
                  <p className="text-[10px] font-medium text-blue-200/80 whitespace-nowrap">
                    HR Workspace
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation menu"
                className="rounded-md p-1.5 text-slate-400 hover:bg-navy-900 hover:text-white transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNavList(false)}
            <div className="border-t border-navy-900 p-4">
              {isSuperAdmin ? (
                <>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1.5">
                    Preview Role View
                  </label>
                  <select
                    aria-label="Preview role view on mobile"
                    value={activeRole}
                    onChange={(e) => {
                      onChangeRole(e.target.value as UserRole);
                      onCloseMobile();
                    }}
                    className="w-full h-9 rounded-lg border border-navy-800 bg-navy-900 px-2.5 text-xs font-medium text-white focus:outline-2 focus:outline-blue-400"
                  >
                    {Object.values(ROLE_PROFILES).map((rp) => (
                      <option key={rp.role} value={rp.role}>
                        {rp.label}
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <div className="text-xs text-slate-300">
                  <span className="text-slate-400">Assigned Role: </span>
                  <span className="font-medium text-white">
                    {ROLE_PROFILES[userProfile?.role ?? UserRole.EMPLOYEE].label}
                  </span>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}

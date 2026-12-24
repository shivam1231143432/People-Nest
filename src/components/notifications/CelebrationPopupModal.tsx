import React from 'react';
import { Award, Bell, Cake, Check, Send, Sparkles, X } from 'lucide-react';
import { TodayCelebration } from '../../utils/celebrations';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';

interface CelebrationPopupModalProps {
  open: boolean;
  celebrations: TodayCelebration[];
  todayLabel: string;
  sentWishIds: Record<string, boolean>;
  sendingWishId: string | null;
  canSendWish?: boolean;
  onSendWish: (item: TodayCelebration) => void;
  onOpenNotifications: () => void;
  onClose: () => void;
}

export function CelebrationPopupModal({
  open,
  celebrations,
  todayLabel,
  sentWishIds,
  sendingWishId,
  canSendWish = true,
  onSendWish,
  onOpenNotifications,
  onClose,
}: CelebrationPopupModalProps) {
  if (!open || celebrations.length === 0) return null;

  const birthdayCount = celebrations.filter((c) => c.type === 'birthday').length;
  const anniversaryCount = celebrations.filter((c) => c.type === 'anniversary').length;

  const summaryParts: string[] = [];
  if (birthdayCount > 0) {
    summaryParts.push(`${birthdayCount} ${birthdayCount === 1 ? 'Birthday' : 'Birthdays'}`);
  }
  if (anniversaryCount > 0) {
    summaryParts.push(
      `${anniversaryCount} ${anniversaryCount === 1 ? 'Work Anniversary' : 'Work Anniversaries'}`
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="celebration-popup-title"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Top Accent Banner */}
        <div className="relative border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-navy-900 via-navy-800 to-slate-900 px-6 py-5 text-white">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close celebrations popup"
            className="absolute top-4 right-4 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>

          <div className="flex items-start gap-3.5 pr-8">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 border border-amber-300/30 text-amber-300">
              {birthdayCount > 0 ? <Cake className="h-5 w-5" /> : <Award className="h-5 w-5" />}
            </div>
            <div>
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>{todayLabel}</span>
              </div>
              <h2
                id="celebration-popup-title"
                className="mt-0.5 font-display text-lg font-semibold text-white"
              >
                Today&apos;s Employee Celebrations
              </h2>
              <p className="mt-0.5 text-xs text-slate-200">{summaryParts.join(' · ')}</p>
            </div>
          </div>
        </div>

        {/* Celebration List */}
        <div className="max-h-[58vh] overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 px-6 py-2">
          {celebrations.map((item) => {
            const isBirthday = item.type === 'birthday';
            const isSent = Boolean(sentWishIds[item.id]);
            const isSending = sendingWishId === item.id;

            return (
              <div
                key={item.id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <Avatar
                    src={item.employee.photoUrl}
                    name={item.employee.fullName}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ${
                          isBirthday
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {isBirthday ? (
                          <Cake className="h-3.5 w-3.5" />
                        ) : (
                          <Award className="h-3.5 w-3.5" />
                        )}
                        {item.title}
                      </span>
                    </div>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.employee.fullName}{' '}
                      <span className="font-mono text-xs font-normal text-slate-500 dark:text-slate-400">
                        ({item.employee.employeeCode})
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {item.subtitle}
                    </p>
                  </div>
                </div>

                {canSendWish && (
                  <div className="shrink-0 flex items-center justify-end">
                    <Button
                      variant={isSent ? 'secondary' : 'primary'}
                      size="sm"
                      disabled={isSent || isSending}
                      onClick={() => onSendWish(item)}
                    >
                      {isSent ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Wishes Sent</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5" />
                          <span>{isSending ? 'Sending...' : 'Send Wishes'}</span>
                        </>
                      )}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-6 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenNotifications();
            }}
            className="inline-flex items-center justify-center gap-1.5 text-xs font-medium text-navy-700 dark:text-blue-400 hover:underline cursor-pointer"
          >
            <Bell className="h-3.5 w-3.5" />
            <span>Open Notifications & Milestone Radar</span>
          </button>
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

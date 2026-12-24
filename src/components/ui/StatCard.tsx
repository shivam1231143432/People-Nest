import React from 'react';

interface StatCardProps {
  label: string;
  value: string | number;
  secondaryLabel?: string;
  trend?: string;
  trendTone?: 'positive' | 'negative' | 'neutral';
  icon?: React.ReactNode;
  onClick?: () => void;
}

export function StatCard({
  label,
  value,
  secondaryLabel,
  trend,
  trendTone = 'neutral',
  icon,
  onClick,
}: StatCardProps) {
  const trendColor =
    trendTone === 'positive'
      ? 'text-emerald-700 dark:text-emerald-400'
      : trendTone === 'negative'
      ? 'text-red-600 dark:text-red-400'
      : 'text-slate-500 dark:text-slate-400';

  const Tag = onClick ? 'button' : 'div';

  return (
    <Tag
      {...(onClick ? { type: 'button', onClick } : {})}
      className={`w-full text-left rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 transition-colors duration-150 ${
        onClick
          ? 'hover:border-navy-300 dark:hover:border-navy-700 cursor-pointer focus-visible:outline-2 focus-visible:outline-navy-600'
          : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
          {label}
        </span>
        {icon && (
          <span className="text-navy-700 dark:text-slate-400 shrink-0">{icon}</span>
        )}
      </div>

      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 font-mono tabular-nums">
          {value}
        </span>
        {trend && (
          <span className={`text-xs font-medium tabular-nums whitespace-nowrap ${trendColor}`}>
            {trend}
          </span>
        )}
      </div>

      {secondaryLabel && (
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate">
          {secondaryLabel}
        </p>
      )}
    </Tag>
  );
}

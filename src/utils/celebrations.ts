import { FirestoreEmployee } from '../services/workforceFirestore';
import { getTodayIsoDate } from '../services/timeAttendanceFirestore';

export type CelebrationType = 'birthday' | 'anniversary';

export interface TodayCelebration {
  id: string;
  type: CelebrationType;
  employee: FirestoreEmployee;
  years?: number;
  title: string;
  subtitle: string;
  wishMessage: string;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatCelebrationDateLabel(todayIso = getTodayIsoDate()): string {
  const [yStr, mStr, dStr] = todayIso.split('-');
  const monthIdx = Number(mStr) - 1;
  const day = Number(dStr);
  const monthName = MONTH_NAMES[monthIdx] ?? mStr;
  return `${monthName} ${Number.isNaN(day) ? dStr : day}, ${yStr}`;
}

export function getDaysUntilMonthDay(
  mmdd: string,
  todayIso = getTodayIsoDate()
): { days: number; occurrenceYear: number } | null {
  if (!mmdd || mmdd.length !== 5 || !mmdd.includes('-')) return null;
  const [mStr, dStr] = mmdd.split('-');
  const month = Number(mStr);
  const day = Number(dStr);
  const [todayYear, todayMonth, todayDay] = todayIso.split('-').map(Number);

  if (
    Number.isNaN(month) ||
    Number.isNaN(day) ||
    Number.isNaN(todayYear) ||
    Number.isNaN(todayMonth) ||
    Number.isNaN(todayDay)
  ) {
    return null;
  }

  const todayUtc = Date.UTC(todayYear, todayMonth - 1, todayDay);
  let occurrenceYear = todayYear;
  let targetUtc = Date.UTC(todayYear, month - 1, day);
  if (targetUtc < todayUtc) {
    occurrenceYear = todayYear + 1;
    targetUtc = Date.UTC(occurrenceYear, month - 1, day);
  }
  return {
    days: Math.round((targetUtc - todayUtc) / 86400000),
    occurrenceYear,
  };
}

export function getTodayCelebrations(
  employees: FirestoreEmployee[],
  todayIso = getTodayIsoDate()
): TodayCelebration[] {
  const todayMmDd = todayIso.slice(5, 10);
  const currentYear = Number(todayIso.slice(0, 4));
  if (!todayMmDd || todayMmDd.length !== 5 || Number.isNaN(currentYear)) {
    return [];
  }

  const celebrations: TodayCelebration[] = [];

  for (const emp of employees) {
    if (emp.employmentStatus !== 'active') continue;

    if (emp.birthMonthDay && emp.birthMonthDay.length === 5 && emp.birthMonthDay === todayMmDd) {
      celebrations.push({
        id: `bday-${emp.id}`,
        type: 'birthday',
        employee: emp,
        title: 'Happy Birthday Today!',
        subtitle: `${emp.departmentName} · ${emp.designationTitle}`,
        wishMessage: `Wishing ${emp.fullName} a wonderful birthday and a great year ahead!`,
      });
    }

    if (emp.joiningDate && emp.joiningDate.length === 10 && emp.joiningDate.slice(5, 10) === todayMmDd) {
      const joinYear = Number(emp.joiningDate.slice(0, 4));
      const years = currentYear - joinYear;
      if (!Number.isNaN(years) && years >= 1) {
        const yrLabel = years === 1 ? '1 Year' : `${years} Years`;
        celebrations.push({
          id: `anniv-${emp.id}`,
          type: 'anniversary',
          employee: emp,
          years,
          title: `${yrLabel} Work Anniversary!`,
          subtitle: `${emp.departmentName} · ${emp.designationTitle}`,
          wishMessage: `Congratulations to ${emp.fullName} on completing ${yrLabel.toLowerCase()} with the team!`,
        });
      }
    }
  }

  return celebrations.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'birthday' ? -1 : 1;
    if (a.type === 'anniversary' && b.type === 'anniversary') {
      const yDiff = (b.years ?? 0) - (a.years ?? 0);
      if (yDiff !== 0) return yDiff;
    }
    return a.employee.fullName.localeCompare(b.employee.fullName);
  });
}

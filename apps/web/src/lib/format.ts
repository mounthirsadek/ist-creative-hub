/** Locale-aware formatters. Arabic output keeps Latin digits so figures stay comparable across languages. */

export type AppLocale = 'en' | 'ar';

export function intlLocale(locale: AppLocale): string {
  return locale === 'ar' ? 'ar-AE-u-nu-latn' : 'en-GB';
}

export function formatNumber(value: number | null | undefined, locale: AppLocale = 'en', opts: Intl.NumberFormatOptions = {}): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat(intlLocale(locale), { maximumFractionDigits: 2, ...opts }).format(value);
}

export function formatCompact(value: number | null | undefined, locale: AppLocale = 'en'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat(intlLocale(locale), { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

export function formatCurrency(value: number | null | undefined, currency: string, locale: AppLocale = 'en'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  try {
    return new Intl.NumberFormat(intlLocale(locale), { style: 'currency', currency, currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  } catch {
    return `${formatNumber(value, locale, { minimumFractionDigits: 2 })} ${currency}`;
  }
}

/**
 * Converts between currencies using the organisation's rate table (`rates[c]` = value of 1 unit of `c` in the base currency).
 * Returns null when a rate is missing — callers must show "—", never a guessed value.
 */
export function convertCurrency(amount: number | null | undefined, from: string, to: string, rates: Record<string, number> | undefined): number | null {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return null;
  if (from === to) return amount;
  const f = rates?.[from];
  const t = rates?.[to];
  if (!f || !t) return null;
  return Math.round(((amount * f) / t) * 100) / 100;
}

export function formatPercent(value: number | null | undefined, locale: AppLocale = 'en'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return `${formatNumber(value, locale, { maximumFractionDigits: 1 })}%`;
}

function toDate(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatDate(value: string | number | Date | null | undefined, locale: AppLocale = 'en'): string {
  const d = toDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}

export function formatDateTime(value: string | number | Date | null | undefined, locale: AppLocale = 'en'): string {
  const d = toDate(value);
  if (!d) return '—';
  return new Intl.DateTimeFormat(intlLocale(locale), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000], ['month', 2_592_000], ['day', 86_400], ['hour', 3_600], ['minute', 60]];

export function formatRelative(value: string | number | Date | null | undefined, locale: AppLocale = 'en', now: Date = new Date()): string {
  const d = toDate(value);
  if (!d) return '—';
  const seconds = Math.round((d.getTime() - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(intlLocale(locale), { numeric: 'auto' });
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.trunc(seconds / size), unit);
  }
  return rtf.format(0, 'minute');
}

export function daysUntil(value: string | Date | null | undefined, now: Date = new Date()): number | null {
  const d = toDate(value);
  if (!d) return null;
  return Math.ceil((d.getTime() - now.getTime()) / 86_400_000);
}

export function formatBytes(bytes: number | string | null | undefined, locale: AppLocale = 'en'): string {
  const n = typeof bytes === 'string' ? Number(bytes) : bytes;
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  if (n < 1024) return `${formatNumber(n, locale)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${formatNumber(v, locale, { maximumFractionDigits: 1 })} ${units[i]}`;
}

/** "PENDING_APPROVAL" → "Pending approval"; "employee.created" → "Employee created". */
export function humanize(value: string | null | undefined): string {
  if (!value) return '—';
  const s = value.replace(/[_.\-]+/g, ' ').trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function initials(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

/** yyyy-mm-dd for <input type="date">. */
export function toDateInput(value: string | Date | null | undefined): string {
  const d = toDate(value);
  return d ? d.toISOString().slice(0, 10) : '';
}

export function currentPeriod(now: Date = new Date()): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

import { describe, expect, it } from 'vitest';
import { convertCurrency, currentPeriod, daysUntil, formatBytes, formatCurrency, formatDate, formatNumber, formatPercent, formatRelative, humanize, initials, toDateInput } from './format';

describe('formatters', () => {
  it('formats numbers with grouping and shows a dash for missing values', () => {
    expect(formatNumber(1234567.891)).toBe('1,234,567.89');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(null)).toBe('—');
    expect(formatNumber(undefined)).toBe('—');
    expect(formatNumber(Number.NaN)).toBe('—');
  });

  it('keeps Latin digits in Arabic so figures stay comparable', () => {
    const ar = formatNumber(1234.5, 'ar');
    expect(ar).toMatch(/1.?234/);
    expect(ar).not.toMatch(/[\u0660-\u0669]/);
    expect(formatDate('2026-03-05T10:00:00.000Z', 'ar')).not.toMatch(/[\u0660-\u0669]/);
  });

  it('formats currency with an explicit code and two decimals', () => {
    const out = formatCurrency(1500, 'AED');
    expect(out).toContain('AED');
    expect(out).toContain('1,500.00');
    expect(formatCurrency(null, 'AED')).toBe('—');
    expect(formatCurrency(10, 'NOT-A-CODE')).toBe('10.00 NOT-A-CODE');
  });

  it('converts currencies through the base-currency rate table and never guesses a missing rate', () => {
    const rates = { AED: 1, USD: 3.6725, EUR: 4 };
    expect(convertCurrency(100, 'USD', 'AED', rates)).toBe(367.25);
    expect(convertCurrency(367.25, 'AED', 'USD', rates)).toBe(100);
    expect(convertCurrency(100, 'USD', 'EUR', rates)).toBe(91.81);
    expect(convertCurrency(50, 'AED', 'AED', undefined)).toBe(50);
    expect(convertCurrency(50, 'AED', 'JPY', rates)).toBeNull();
    expect(convertCurrency(50, 'AED', 'USD', undefined)).toBeNull();
    expect(convertCurrency(null, 'AED', 'USD', rates)).toBeNull();
  });

  it('formats percentages, bytes and dates', () => {
    expect(formatPercent(42.456)).toBe('42.5%');
    expect(formatPercent(null)).toBe('—');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes('5242880')).toBe('5 MB');
    expect(formatBytes(null)).toBe('—');
    expect(formatDate('2026-03-05T10:00:00.000Z')).toBe('05 Mar 2026');
    expect(formatDate('not a date')).toBe('—');
    expect(formatDate(null)).toBe('—');
    expect(toDateInput('2026-03-05T10:00:00.000Z')).toBe('2026-03-05');
    expect(toDateInput(null)).toBe('');
  });

  it('formats relative time and day counts against a fixed clock', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    expect(formatRelative('2026-06-15T09:00:00.000Z', 'en', now)).toBe('3 hours ago');
    expect(formatRelative('2026-06-14T12:00:00.000Z', 'en', now)).toBe('yesterday');
    expect(formatRelative('2026-06-18T12:00:00.000Z', 'en', now)).toBe('in 3 days');
    expect(formatRelative(undefined, 'en', now)).toBe('—');
    expect(daysUntil('2026-06-22T12:00:00.000Z', now)).toBe(7);
    expect(daysUntil('2026-06-14T12:00:00.000Z', now)).toBe(-1);
    expect(daysUntil(null, now)).toBeNull();
    expect(currentPeriod(new Date('2026-02-03T00:00:00.000Z'))).toBe('2026-02');
  });

  it('humanises enum values and builds initials', () => {
    expect(humanize('PENDING_APPROVAL')).toBe('Pending approval');
    expect(humanize('employee.created')).toBe('Employee created');
    expect(humanize(null)).toBe('—');
    expect(initials('Demo Studio Manager')).toBe('DM');
    expect(initials('Cher')).toBe('C');
    expect(initials('')).toBe('?');
  });
});

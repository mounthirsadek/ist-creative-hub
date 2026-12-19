'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '@/i18n';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

export interface PaginationProps {
  page: number;
  totalPages: number;
  total?: number | null;
  pageSize?: number;
  onPageChange: (page: number) => void;
  className?: string;
}

export function Pagination({ page, totalPages, total, pageSize, onPageChange, className }: PaginationProps) {
  const { t, locale } = useI18n();
  const from = total && pageSize ? (page - 1) * pageSize + 1 : null;
  const to = total && pageSize ? Math.min(total, page * pageSize) : null;
  const btn = 'grid size-9 place-items-center rounded-lg border border-line-strong bg-surface text-fg hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-45';
  return (
    <nav aria-label={t('common.pagination')} className={cn('flex flex-wrap items-center justify-between gap-3 text-[13px] text-muted', className)}>
      <p className="tabular" aria-live="polite">
        {total !== null && total !== undefined && from !== null ? t('common.showingRange', { from: formatNumber(from, locale), to: formatNumber(to, locale), total: formatNumber(total, locale) }) : t('common.pageOf', { page, pages: totalPages })}
      </p>
      <div className="flex items-center gap-2">
        <button type="button" className={btn} onClick={() => onPageChange(page - 1)} disabled={page <= 1} aria-label={t('common.previousPage')}>
          <ChevronLeft aria-hidden className="rtl-flip size-4" />
        </button>
        <span className="tabular min-w-16 text-center text-fg">{t('common.pageOf', { page, pages: totalPages })}</span>
        <button type="button" className={btn} onClick={() => onPageChange(page + 1)} disabled={page >= totalPages} aria-label={t('common.nextPage')}>
          <ChevronRight aria-hidden className="rtl-flip size-4" />
        </button>
      </div>
    </nav>
  );
}

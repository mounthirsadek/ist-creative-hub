'use client';

import { useId, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { EmptyState, ErrorState, Skeleton } from './feedback';
import { Pagination } from './pagination';
import { errorMessage } from '@/lib/api';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  /** Server-side sort field (must be whitelisted by the endpoint). */
  sortField?: string;
  align?: 'start' | 'end';
  className?: string;
  /** Hide in the mobile card layout. */
  hideOnMobile?: boolean;
  /** Use as the card title on mobile. */
  primary?: boolean;
}

export interface SortState { sort?: string; order?: 'asc' | 'desc' }

export interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  caption: string;
  empty?: { title: string; description?: string; action?: ReactNode };
  page?: number;
  totalPages?: number;
  total?: number;
  pageSize?: number;
  onPageChange?: (page: number) => void;
  sort?: SortState;
  onSortChange?: (s: SortState) => void;
  onRowClick?: (row: T) => void;
  rowActions?: (row: T) => ReactNode;
  toolbar?: ReactNode;
  testId?: string;
}

/**
 * Server-driven table: pagination, sorting and search are delegated to the API.
 * ≥ md: semantic <table> inside a horizontally scrollable region. < md: stacked cards (label/value pairs).
 */
export function DataTable<T>({ columns, rows, rowKey, loading, error, onRetry, caption, empty, page, totalPages, total, pageSize, onPageChange, sort, onSortChange, onRowClick, rowActions, toolbar, testId }: DataTableProps<T>) {
  const { t } = useI18n();
  const toggleSort = (field: string) => {
    if (!onSortChange) return;
    if (sort?.sort !== field) onSortChange({ sort: field, order: 'asc' });
    else if (sort.order === 'asc') onSortChange({ sort: field, order: 'desc' });
    else onSortChange({});
  };
  const primary = columns.find((c) => c.primary) ?? columns[0];
  const isEmpty = !loading && !error && rows !== undefined && rows.length === 0;

  return (
    <div data-testid={testId} className="rounded-[var(--radius-card)] border border-line bg-surface shadow-card">
      {toolbar ? <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">{toolbar}</div> : null}
      {error ? (
        <ErrorState title={t('common.loadFailed')} message={errorMessage(error)} onRetry={onRetry} retryLabel={t('common.retry')} />
      ) : isEmpty ? (
        <EmptyState title={empty?.title ?? t('common.noResults')} description={empty?.description} action={empty?.action} />
      ) : (
        <>
          {/* Desktop / tablet */}
          <div className="hidden relative overflow-x-auto md:block" tabIndex={0} role="region" aria-label={caption}>
            <table className="w-full min-w-max border-collapse text-sm">
              <caption className="sr-only">{caption}</caption>
              <thead>
                <tr className="border-b border-line bg-surface-2/60 text-xs tracking-wide text-muted uppercase">
                  {columns.map((c) => {
                    const active = c.sortField && sort?.sort === c.sortField;
                    return (
                      <th key={c.key} scope="col" aria-sort={active ? (sort?.order === 'desc' ? 'descending' : 'ascending') : undefined} className={cn('h-10 px-4 font-semibold whitespace-nowrap', c.align === 'end' ? 'text-end' : 'text-start')}>
                        {c.sortField && onSortChange ? (
                          <button type="button" onClick={() => toggleSort(c.sortField!)} className="-mx-1 inline-flex min-h-6 items-center gap-1 rounded px-1 uppercase hover:text-fg">
                            {c.header}
                            {active ? sort?.order === 'desc' ? <ArrowDown aria-hidden className="size-3.5" /> : <ArrowUp aria-hidden className="size-3.5" /> : <ChevronsUpDown aria-hidden className="size-3.5 opacity-60" />}
                          </button>
                        ) : (
                          c.header
                        )}
                      </th>
                    );
                  })}
                  {rowActions ? <th scope="col" className="sticky end-0 z-[1] w-12 bg-surface-2 px-2 shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)] rtl:shadow-[8px_0_8px_-8px_rgb(0_0_0/0.15)]"><span className="sr-only">{t('common.actions')}</span></th> : null}
                </tr>
              </thead>
              <tbody>
                {loading && !rows
                  ? Array.from({ length: 6 }, (_, i) => (
                      <tr key={i} className="border-b border-line last:border-0">
                        {columns.map((c) => (
                          <td key={c.key} className="px-4 py-3"><Skeleton className="h-4 w-full max-w-40" /></td>
                        ))}
                        {rowActions ? <td /> : null}
                      </tr>
                    ))
                  : rows?.map((row) => (
                      <tr
                        key={rowKey(row)}
                        data-testid="table-row"
                        onClick={onRowClick ? () => onRowClick(row) : undefined}
                        className={cn('border-b border-line transition-colors last:border-0', onRowClick && 'cursor-pointer hover:bg-surface-2/60')}
                      >
                        {columns.map((c) => (
                          <td key={c.key} className={cn('max-w-80 px-4 py-3 align-middle text-fg', c.align === 'end' && 'tabular text-end', c.className)}>
                            {c.cell(row)}
                          </td>
                        ))}
                        {rowActions ? <td className="sticky end-0 z-[1] bg-surface px-2 py-1 text-end shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.15)] rtl:shadow-[8px_0_8px_-8px_rgb(0_0_0/0.15)]" onClick={(e) => e.stopPropagation()}>{rowActions(row)}</td> : null}
                      </tr>
                    ))}
              </tbody>
            </table>
          </div>
          {/* Mobile cards */}
          <ul className="divide-y divide-line md:hidden" aria-label={caption}>
            {loading && !rows
              ? Array.from({ length: 4 }, (_, i) => (
                  <li key={i} className="space-y-2 p-4"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-4 w-1/2" /></li>
                ))
              : rows?.map((row) => (
                  <li key={rowKey(row)} data-testid="table-card" className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className={cn('min-w-0 flex-1 text-sm font-medium text-fg', onRowClick && 'cursor-pointer')} onClick={onRowClick ? () => onRowClick(row) : undefined}>
                        {primary.cell(row)}
                      </div>
                      {rowActions ? <div className="shrink-0">{rowActions(row)}</div> : null}
                    </div>
                    <dl className="mt-2 grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
                      {columns.filter((c) => c !== primary && !c.hideOnMobile).map((c) => (
                        <div key={c.key} className="contents">
                          <dt className="text-muted">{c.header}</dt>
                          <dd className="min-w-0 text-end break-words text-fg">{c.cell(row)}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
          </ul>
        </>
      )}
      {page !== undefined && totalPages !== undefined && onPageChange && !error && !isEmpty ? (
        <div className="border-t border-line px-4 py-3">
          <Pagination page={page} totalPages={totalPages} total={total} pageSize={pageSize} onPageChange={onPageChange} />
        </div>
      ) : null}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder, label, className, testId }: { value: string; onChange: (v: string) => void; placeholder?: string; label: string; className?: string; testId?: string }) {
  const id = useId();
  const { t } = useI18n();
  return (
    <div className={cn('relative w-full sm:w-72', className)}>
      <label htmlFor={id} className="sr-only">{label}</label>
      <Search aria-hidden className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      <input
        id={id}
        type="search"
        value={value}
        data-testid={testId}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder ?? label}
        className="h-10 w-full rounded-lg border border-line-strong bg-surface ps-9 pe-9 text-sm text-fg placeholder:text-muted/80 hover:border-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40 [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button type="button" onClick={() => onChange('')} aria-label={t('common.clear')} className="absolute end-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </div>
  );
}

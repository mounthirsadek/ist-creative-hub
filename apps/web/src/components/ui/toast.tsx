'use client';

import { useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';
export interface ToastItem { id: number; kind: ToastKind; message: string }

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function push(kind: ToastKind, message: string, durationMs = kind === 'error' ? 9000 : 5000) {
  const id = nextId++;
  items = [...items.slice(-3), { id, kind, message }];
  emit();
  if (typeof window !== 'undefined') window.setTimeout(() => dismiss(id), durationMs);
  return id;
}
function dismiss(id: number) {
  if (!items.some((i) => i.id === id)) return;
  items = items.filter((i) => i.id !== id);
  emit();
}

export const toast = {
  success: (message: string) => push('success', message),
  error: (message: string) => push('error', message),
  info: (message: string) => push('info', message),
  warning: (message: string) => push('warning', message),
  dismiss,
};

const EMPTY: ToastItem[] = [];
const ICONS = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
const TONE: Record<ToastKind, string> = { success: 'text-success', error: 'text-danger', info: 'text-info', warning: 'text-warning' };

/** Toast region. Errors are announced assertively, everything else politely. */
export function Toaster() {
  const { t } = useI18n();
  const list = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => items, () => EMPTY);
  const render = (item: ToastItem) => {
    const Icon = ICONS[item.kind];
    return (
      <div key={item.id} data-testid="toast" data-kind={item.kind} className="animate-pop-in pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-line bg-surface p-3.5 shadow-pop">
        <Icon aria-hidden className={cn('mt-0.5 size-5 shrink-0', TONE[item.kind])} />
        <p className="min-w-0 flex-1 text-sm leading-5 break-words text-fg">{item.message}</p>
        <button type="button" onClick={() => dismiss(item.id)} aria-label={t('common.dismiss')} className="-m-1 grid size-7 shrink-0 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
          <X aria-hidden className="size-4" />
        </button>
      </div>
    );
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:end-0 sm:w-[26rem] sm:items-stretch">
      <div role="status" aria-live="polite" aria-atomic="false" className="flex w-full flex-col gap-2">{list.filter((i) => i.kind !== 'error').map(render)}</div>
      <div role="alert" aria-live="assertive" aria-atomic="false" className="flex w-full flex-col gap-2">{list.filter((i) => i.kind === 'error').map(render)}</div>
    </div>
  );
}

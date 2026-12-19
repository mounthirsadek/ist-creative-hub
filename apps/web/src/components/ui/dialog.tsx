'use client';

import * as RD from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  /** Prevents closing by overlay click / Escape (used while a destructive request is in flight). */
  locked?: boolean;
  testId?: string;
}

const WIDTH = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' };

/** Modal dialog (Radix): focus trap, Escape to close, focus restoration, labelled by its title. */
export function Dialog({ open, onOpenChange, title, description, children, footer, size = 'md', locked, testId }: DialogProps) {
  const { t } = useI18n();
  return (
    <RD.Root open={open} onOpenChange={(o) => (locked && !o ? undefined : onOpenChange(o))}>
      <RD.Portal>
        <RD.Overlay className="animate-fade-in fixed inset-0 z-50 bg-[#061219]/60 backdrop-blur-[2px]" />
        <RD.Content
          data-testid={testId}
          aria-describedby={description ? undefined : undefined}
          className={cn(
            'animate-pop-in fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] w-full flex-col rounded-t-2xl border border-line bg-surface shadow-pop sm:inset-x-auto sm:start-1/2 sm:top-1/2 sm:bottom-auto sm:max-h-[88dvh] sm:-translate-y-1/2 sm:rounded-2xl ltr:sm:-translate-x-1/2 rtl:sm:translate-x-1/2',
            WIDTH[size],
          )}
        >
          <header className="flex items-start gap-4 border-b border-line px-5 py-4">
            <div className="min-w-0 flex-1">
              <RD.Title className="text-base leading-6 font-semibold text-fg">{title}</RD.Title>
              {description ? <RD.Description className="mt-1 text-sm leading-5 text-muted">{description}</RD.Description> : <RD.Description className="sr-only">{typeof title === 'string' ? title : ''}</RD.Description>}
            </div>
            <RD.Close asChild>
              <button type="button" aria-label={t('common.close')} className="-m-1 grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
                <X aria-hidden className="size-4.5" />
              </button>
            </RD.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
          {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/50 px-5 py-3 sm:rounded-b-2xl">{footer}</footer> : null}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

export interface DrawerProps extends Omit<DialogProps, 'size'> {
  side?: 'end' | 'start';
  width?: string;
  bare?: boolean;
}

/** Side panel built on the same accessible dialog primitive. Mirrors automatically in RTL. */
export function Drawer({ open, onOpenChange, title, description, children, footer, side = 'end', width = 'sm:max-w-xl', bare, testId }: DrawerProps) {
  const { t } = useI18n();
  return (
    <RD.Root open={open} onOpenChange={onOpenChange}>
      <RD.Portal>
        <RD.Overlay className="animate-fade-in fixed inset-0 z-50 bg-[#061219]/60 backdrop-blur-[2px]" />
        <RD.Content
          data-testid={testId}
          className={cn(
            'fixed inset-y-0 z-50 flex w-full flex-col border-line bg-surface shadow-pop',
            side === 'end' ? 'animate-slide-end end-0 border-s' : 'animate-slide-start start-0 border-e',
            width,
          )}
        >
          {bare ? (
            <>
              <RD.Title className="sr-only">{title}</RD.Title>
              <RD.Description className="sr-only">{typeof title === 'string' ? title : ''}</RD.Description>
              {children}
            </>
          ) : (
            <>
              <header className="flex items-start gap-4 border-b border-line px-5 py-4">
                <div className="min-w-0 flex-1">
                  <RD.Title className="text-base leading-6 font-semibold break-words text-fg">{title}</RD.Title>
                  {description ? <RD.Description className="mt-1 text-sm leading-5 text-muted">{description}</RD.Description> : <RD.Description className="sr-only">{typeof title === 'string' ? title : ''}</RD.Description>}
                </div>
                <RD.Close asChild>
                  <button type="button" aria-label={t('common.close')} className="-m-1 grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg">
                    <X aria-hidden className="size-4.5" />
                  </button>
                </RD.Close>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
              {footer ? <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-surface-2/50 px-5 py-3">{footer}</footer> : null}
            </>
          )}
        </RD.Content>
      </RD.Portal>
    </RD.Root>
  );
}

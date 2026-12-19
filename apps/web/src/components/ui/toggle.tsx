'use client';

import * as RS from '@radix-ui/react-switch';
import * as RC from '@radix-ui/react-checkbox';
import { Check, Minus } from 'lucide-react';
import { cn } from '@/lib/cn';

export function Switch({ checked, onCheckedChange, disabled, id, label }: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; id?: string; label?: string }) {
  return (
    <RS.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={label}
      className={cn('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent bg-line-strong transition-colors disabled:opacity-50 data-[state=checked]:bg-accent-strong')}
    >
      <RS.Thumb className="block size-5 rounded-full bg-white shadow transition-transform ltr:translate-x-0.5 ltr:data-[state=checked]:translate-x-[1.3rem] rtl:-translate-x-0.5 rtl:data-[state=checked]:-translate-x-[1.3rem]" />
    </RS.Root>
  );
}

export function Checkbox({ checked, onCheckedChange, disabled, id, label, indeterminate }: { checked: boolean; onCheckedChange: (v: boolean) => void; disabled?: boolean; id?: string; label?: string; indeterminate?: boolean }) {
  return (
    <RC.Root
      id={id}
      checked={indeterminate ? 'indeterminate' : checked}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      disabled={disabled}
      aria-label={label}
      className="grid size-5 shrink-0 place-items-center rounded-md border border-line-strong bg-surface text-white transition-colors disabled:opacity-50 data-[state=checked]:border-accent-strong data-[state=checked]:bg-accent-strong data-[state=indeterminate]:border-accent-strong data-[state=indeterminate]:bg-accent-strong dark:text-[#04211d]"
    >
      <RC.Indicator>{indeterminate ? <Minus aria-hidden className="size-3.5" strokeWidth={3} /> : <Check aria-hidden className="size-3.5" strokeWidth={3} />}</RC.Indicator>
    </RC.Root>
  );
}

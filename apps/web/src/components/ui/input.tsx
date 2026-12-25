import { forwardRef, type InputHTMLAttributes, type LabelHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

const base =
  'w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-fg shadow-xs transition-colors placeholder:text-muted/80 hover:border-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring/40 disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-70 aria-[invalid=true]:border-danger';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(base, 'h-10', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, rows = 4, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={cn(base, 'min-h-20 py-2 leading-6', className)} {...rest} />;
});

export interface SelectOption { value: string; label: string; disabled?: boolean; hint?: string }
export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  options?: SelectOption[];
  placeholder?: string;
}

/** Native select: keyboard, screen-reader and mobile friendly by construction. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select({ className, options, placeholder, children, ...rest }, ref) {
  return (
    <span className={cn('relative block w-full', className)}>
      <select ref={ref} className={cn(base, 'h-10 w-full appearance-none pe-9')} {...rest}>
        {placeholder !== undefined ? <option value="">{placeholder}</option> : null}
        {options?.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute end-2.5 top-1/2 size-4 -translate-y-1/2 text-muted" />
    </span>
  );
});

export function Label({ className, children, required, ...rest }: LabelHTMLAttributes<HTMLLabelElement> & { required?: boolean }) {
  return (
    <label className={cn('block text-[13px] font-medium text-fg', className)} {...rest}>
      {children}
      {required ? <span aria-hidden className="ms-0.5 text-danger">*</span> : null}
    </label>
  );
}

export interface FieldProps {
  id: string;
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  className?: string;
  children: ReactNode;
}

/** Form field wrapper: label + control + hint + error, wired with aria-describedby by the caller via `fieldAria`. */
export function Field({ id, label, required, hint, error, className, children }: FieldProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <Label htmlFor={id} required={required}>{label}</Label>
      {children}
      {hint && !error ? <p id={`${id}-hint`} className="text-xs leading-5 text-muted">{hint}</p> : null}
      {error ? <p id={`${id}-error`} role="alert" className="text-xs leading-5 font-medium text-danger">{error}</p> : null}
    </div>
  );
}

export function fieldAria(id: string, opts: { hint?: unknown; error?: string }) {
  return {
    id,
    'aria-invalid': opts.error ? (true as const) : undefined,
    'aria-describedby': opts.error ? `${id}-error` : opts.hint ? `${id}-hint` : undefined,
  };
}

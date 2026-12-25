'use client';

import { useId, type ReactNode } from 'react';
import { Controller, useForm, useWatch, type DefaultValues, type FieldValues, type Path, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { Field, fieldAria, Input, Select, Textarea, type SelectOption } from './input';
import { Checkbox, Switch } from './toggle';
import { Button } from './button';
import { Alert } from './feedback';
import { cn } from '@/lib/cn';
import { useI18n } from '@/i18n';
import { errorMessage } from '@/lib/api';

export type FieldType = 'text' | 'email' | 'password' | 'number' | 'date' | 'month' | 'url' | 'textarea' | 'select' | 'switch' | 'checkbox-group' | 'color';

export interface FieldDef<T extends FieldValues> {
  name: Path<T>;
  label: string;
  type?: FieldType;
  required?: boolean;
  hint?: ReactNode;
  placeholder?: string;
  options?: SelectOption[];
  /** Placeholder option for selects ("— none —"). Omit to force a choice. */
  emptyOption?: string;
  span?: 1 | 2;
  disabled?: boolean;
  autoComplete?: string;
  hidden?: boolean;
  /** Shown only while this returns true for the current values. */
  visible?: (values: T) => boolean;
  rows?: number;
  min?: number;
  max?: number;
  step?: number | 'any';
}

export interface AutoFormProps<S extends z.ZodType<FieldValues, FieldValues>> {
  schema: S;
  fields: FieldDef<z.input<S>>[];
  defaultValues: DefaultValues<z.input<S>>;
  onSubmit: (values: z.output<S>) => Promise<unknown> | unknown;
  onCancel?: () => void;
  submitLabel?: string;
  /** Rendered above the fields (warnings, context). */
  header?: ReactNode;
  /** Render-prop for content that depends on live values. */
  footerNote?: (values: z.input<S>) => ReactNode;
  testId?: string;
  columns?: 1 | 2;
}

/**
 * Declarative form: React Hook Form + a Zod schema + a field list.
 * Every control is labelled, errors are announced, and server-side failures are shown inline.
 */
export function AutoForm<S extends z.ZodType<FieldValues, FieldValues>>({ schema, fields, defaultValues, onSubmit, onCancel, submitLabel, header, footerNote, testId, columns = 2 }: AutoFormProps<S>) {
  const { t } = useI18n();
  const uid = useId();
  type In = z.input<S>;
  const form = useForm<In, unknown, z.output<S>>({ resolver: zodResolver(schema) as unknown as Resolver<In, unknown, z.output<S>>, defaultValues, mode: 'onTouched' });
  const { register, handleSubmit, control, formState, setError } = form;
  const live = useWatch({ control });
  const errors = formState.errors as Record<string, { message?: string } | undefined>;
  const rootError = (formState.errors as { root?: { message?: string } }).root?.message;

  const submit = handleSubmit(async (values) => {
    try {
      await onSubmit(values);
    } catch (err) {
      setError('root' as Path<In>, { message: errorMessage(err, t('common.error')) });
    }
  });

  return (
    <form onSubmit={submit} noValidate data-testid={testId} className="flex flex-col gap-4">
      {header}
      {rootError ? <Alert tone="danger">{rootError}</Alert> : null}
      <div className={cn('grid gap-4', columns === 2 && 'sm:grid-cols-2')}>
        {fields.filter((f) => !f.hidden && (!f.visible || f.visible(live as In))).map((f) => {
          const id = `${uid}-${String(f.name)}`;
          const raw = errors[f.name as string]?.message;
          const error = raw ? t(raw, undefined, raw) : undefined;
          const aria = fieldAria(id, { hint: f.hint, error });
          const span = cn(f.span === 2 && 'sm:col-span-2');
          const type = f.type ?? 'text';
          if (type === 'switch') {
            return (
              <div key={id} className={cn('flex items-start gap-3', span)}>
                <Controller control={control} name={f.name} render={({ field }) => <Switch id={id} checked={!!field.value} onCheckedChange={field.onChange} disabled={f.disabled} />} />
                <div className="min-w-0">
                  <label htmlFor={id} className="text-[13px] font-medium text-fg">{f.label}</label>
                  {f.hint ? <p className="text-xs leading-5 text-muted">{f.hint}</p> : null}
                  {error ? <p role="alert" className="text-xs font-medium text-danger">{error}</p> : null}
                </div>
              </div>
            );
          }
          if (type === 'checkbox-group') {
            return (
              <fieldset key={id} className={cn('min-w-0', span)}>
                <legend className="mb-1.5 text-[13px] font-medium text-fg">{f.label}{f.required ? <span aria-hidden className="ms-0.5 text-danger">*</span> : null}</legend>
                <Controller
                  control={control}
                  name={f.name}
                  render={({ field }) => {
                    const selected: string[] = Array.isArray(field.value) ? (field.value as string[]) : [];
                    return (
                      <div className="grid gap-x-4 gap-y-2.5 rounded-lg border border-line p-3 sm:grid-cols-2">
                        {(f.options ?? []).map((o) => (
                          <div key={o.value} className="flex min-h-6 items-start gap-2.5">
                            <Checkbox id={`${id}-${o.value}`} checked={selected.includes(o.value)} disabled={f.disabled || o.disabled} onCheckedChange={(c) => field.onChange(c ? [...selected, o.value] : selected.filter((v) => v !== o.value))} />
                            <label htmlFor={`${id}-${o.value}`} className="min-w-0 text-sm break-words text-fg">{o.label}{o.hint ? <span className="block text-xs leading-5 text-muted">{o.hint}</span> : null}</label>
                          </div>
                        ))}
                        {!f.options?.length ? <p className="text-sm text-muted">{t('common.noOptions')}</p> : null}
                      </div>
                    );
                  }}
                />
                {f.hint && !error ? <p className="mt-1.5 text-xs leading-5 text-muted">{f.hint}</p> : null}
                {error ? <p role="alert" className="mt-1.5 text-xs font-medium text-danger">{error}</p> : null}
              </fieldset>
            );
          }
          return (
            <Field key={id} id={id} label={f.label} required={f.required} hint={f.hint} error={error} className={span}>
              {type === 'textarea' ? (
                <Textarea {...aria} rows={f.rows ?? 3} placeholder={f.placeholder} disabled={f.disabled} {...register(f.name)} />
              ) : type === 'select' ? (
                <Select {...aria} options={f.options} placeholder={f.emptyOption} disabled={f.disabled} {...register(f.name)} />
              ) : (
                <Input {...aria} type={type === 'color' ? 'text' : type} inputMode={type === 'number' ? 'decimal' : undefined} min={f.min} max={f.max} step={f.step} placeholder={f.placeholder} disabled={f.disabled} autoComplete={f.autoComplete ?? 'off'} {...register(f.name)} />
              )}
            </Field>
          );
        })}
      </div>
      {footerNote ? footerNote(live as In) : null}
      <div className="mt-1 flex flex-wrap justify-end gap-2">
        {onCancel ? <Button variant="outline" onClick={onCancel} disabled={formState.isSubmitting}>{t('common.cancel')}</Button> : null}
        <Button type="submit" loading={formState.isSubmitting} data-testid="form-submit">{submitLabel ?? t('common.save')}</Button>
      </div>
    </form>
  );
}

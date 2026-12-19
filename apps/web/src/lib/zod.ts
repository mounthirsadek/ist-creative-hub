import { z } from 'zod';

/** Zod building blocks for HTML form inputs (which always yield strings). Messages are i18n keys. */
export const req = (max = 500) => z.string().trim().min(1, 'validation.required').max(max, 'validation.tooLong');
export const opt = (max = 2000) => z.string().trim().max(max, 'validation.tooLong').transform((v) => (v === '' ? undefined : v));
export const optNullable = (max = 2000) => z.string().trim().max(max, 'validation.tooLong').transform((v) => (v === '' ? null : v));
export const email = z.string().trim().min(1, 'validation.required').email('validation.email');

const isNum = (v: string) => v !== '' && !Number.isNaN(Number(v));

export function num(o: { min?: number; max?: number; int?: boolean } = {}) {
  return z
    .string()
    .trim()
    .min(1, 'validation.required')
    .refine(isNum, 'validation.number')
    .refine((v) => !o.int || Number.isInteger(Number(v)), 'validation.integer')
    .refine((v) => o.min === undefined || Number(v) >= o.min, 'validation.tooSmall')
    .refine((v) => o.max === undefined || Number(v) <= o.max, 'validation.tooLarge')
    .transform((v) => Number(v));
}

/** Optional number: empty input → null. */
export function optNum(o: { min?: number; max?: number; int?: boolean } = {}) {
  return z
    .string()
    .trim()
    .refine((v) => v === '' || isNum(v), 'validation.number')
    .refine((v) => v === '' || !o.int || Number.isInteger(Number(v)), 'validation.integer')
    .refine((v) => v === '' || o.min === undefined || Number(v) >= o.min, 'validation.tooSmall')
    .refine((v) => v === '' || o.max === undefined || Number(v) <= o.max, 'validation.tooLarge')
    .transform((v) => (v === '' ? null : Number(v)));
}

export const dateReq = z.string().min(1, 'validation.required').transform((v) => new Date(`${v}T00:00:00.000Z`).toISOString());
export const dateOpt = z.string().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`).toISOString() : undefined));
export const dateNullable = z.string().transform((v) => (v ? new Date(`${v}T00:00:00.000Z`).toISOString() : null));

/** Mirrors the API password policy (auth.dto.ts PASSWORD_RULE). */
export const PASSWORD_RULE = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{12,128}$/;
export const strongPassword = z.string().regex(PASSWORD_RULE, 'validation.password');
export const httpsUrl = z.string().trim().regex(/^https:\/\/\S+$/, 'validation.httpsUrl');
export const currencyCode = z.string().trim().regex(/^[A-Z]{3}$/, 'validation.currency');

'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowLeft, Eye, EyeOff, LogIn, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { homeFor } from '@/lib/nav';
import { useI18n } from '@/i18n';
import { useApiQuery } from '@/lib/query';
import { ApiError, errorMessage } from '@/lib/api';
import { Button, buttonClass } from '@/components/ui/button';
import { Field, fieldAria, Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/feedback';
import { Splash } from '@/components/layout/status-pages';

const loginSchema = z.object({ email: z.string().trim().min(1, 'validation.required').email('validation.email'), password: z.string().min(1, 'validation.required') });
type LoginValues = z.infer<typeof loginSchema>;

/** Only same-app relative paths are accepted as a post-login destination (no open redirects). */
function safeNext(next: string | null): string | null {
  return next && /^\/(?![/\\])[\w\-./?=&%]*$/.test(next) ? next : null;
}

export function LoginScreen() {
  const { status, user, permissions, login, verifyTwoFactor } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const uid = useId();
  const next = safeNext(params.get('next'));
  const oidcError = params.get('error');
  const oidc = useApiQuery<{ enabled: boolean; providerName: string }>('/auth/oidc/config', undefined, { staleTime: 5 * 60_000, retry: false });

  const [challenge, setChallenge] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const form = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    if (status === 'authenticated' && user) router.replace(user.mustChangePassword ? '/change-password' : (next ?? homeFor(permissions)));
  }, [status, user, permissions, router, next]);

  const describe = (err: unknown) => {
    if (err instanceof ApiError && err.status === 429) return t('auth.tooManyAttempts');
    if (err instanceof ApiError && err.status === 401) return err.message || t('auth.invalidCredentials');
    return errorMessage(err, t('common.error'));
  };

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const result = await login(values.email, values.password);
      if (result.kind === '2fa') {
        setChallenge(result.challengeToken);
        setCode('');
      }
    } catch (err) {
      setError(describe(err));
    }
  });

  const onVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setVerifying(true);
    try {
      await verifyTwoFactor(challenge, code.trim());
    } catch (err) {
      setError(describe(err));
    } finally {
      setVerifying(false);
    }
  };

  if (status === 'loading' || status === 'authenticated') return <Splash />;

  if (challenge) {
    const codeId = `${uid}-code`;
    const valid = useRecovery ? code.trim().length >= 6 : /^\d{6}$/.test(code.trim());
    return (
      <section aria-labelledby="twofa-title" data-testid="twofa-step">
        <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-strong"><ShieldCheck aria-hidden className="size-5" /></span>
        <h1 id="twofa-title" className="mt-5 text-2xl font-semibold tracking-tight text-fg">{t('auth.twoFactorTitle')}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">{useRecovery ? t('auth.recoveryHint') : t('auth.twoFactorHint')}</p>
        <form onSubmit={onVerify} noValidate className="mt-6 space-y-4">
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field id={codeId} label={useRecovery ? t('auth.recoveryCode') : t('auth.verificationCode')} required>
            <Input id={codeId} value={code} onChange={(e) => setCode(e.target.value)} autoFocus autoComplete="one-time-code" inputMode={useRecovery ? 'text' : 'numeric'} maxLength={useRecovery ? 32 : 6} dir="ltr" className="h-12 text-center text-lg tracking-[0.3em]" data-testid="twofa-code" />
          </Field>
          <Button type="submit" size="lg" className="w-full" loading={verifying} disabled={!valid}>{t('auth.verify')}</Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className={buttonClass('link', 'sm')} onClick={() => { setUseRecovery((v) => !v); setCode(''); setError(null); }} data-testid="twofa-toggle-recovery">
              {useRecovery ? t('auth.useAuthenticator') : t('auth.useRecoveryCode')}
            </button>
            <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => { setChallenge(null); setError(null); }}>
              <ArrowLeft aria-hidden className="rtl-flip size-4" />{t('auth.backToSignIn')}
            </button>
          </div>
        </form>
      </section>
    );
  }

  const emailId = `${uid}-email`;
  const passwordId = `${uid}-password`;
  const errs = form.formState.errors;
  return (
    <section aria-labelledby="login-title">
      <h1 id="login-title" className="text-[28px] leading-9 font-semibold tracking-tight text-fg">{t('auth.signInTitle')}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{t('auth.signInSubtitle')}</p>
      <form onSubmit={onSubmit} noValidate className="mt-8 space-y-4" data-testid="login-form">
        {oidcError ? <Alert tone="danger">{t('auth.ssoFailed', { code: oidcError.slice(0, 60) })}</Alert> : null}
        {error ? <Alert tone="danger"><span data-testid="login-error">{error}</span></Alert> : null}
        <Field id={emailId} label={t('auth.email')} required error={errs.email?.message ? t(errs.email.message) : undefined}>
          <Input {...fieldAria(emailId, { error: errs.email?.message })} type="email" autoComplete="username" inputMode="email" dir="ltr" placeholder="name@company.com" className="h-11" {...form.register('email')} />
        </Field>
        <Field id={passwordId} label={t('auth.password')} required error={errs.password?.message ? t(errs.password.message) : undefined}>
          <div className="relative">
            <Input {...fieldAria(passwordId, { error: errs.password?.message })} type={showPassword ? 'text' : 'password'} autoComplete="current-password" dir="ltr" className="h-11 pe-11" {...form.register('password')} />
            <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')} aria-pressed={showPassword} className="absolute end-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg">
              {showPassword ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
            </button>
          </div>
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={form.formState.isSubmitting} data-testid="login-submit">
          <LogIn aria-hidden className="rtl-flip size-4" />{t('auth.signIn')}
        </Button>
      </form>
      {oidc.data?.enabled ? (
        <>
          <div className="my-6 flex items-center gap-3 text-xs text-muted"><span className="h-px flex-1 bg-line" />{t('auth.or')}<span className="h-px flex-1 bg-line" /></div>
          {/* Full-page navigation: the API starts the OIDC flow and redirects to the identity provider. */}
          <a href="/api/v1/auth/oidc/start" className={buttonClass('outline', 'lg', 'w-full')} data-testid="sso-button">
            <ShieldCheck aria-hidden className="size-4" />{t('auth.ssoWith', { provider: oidc.data.providerName || 'SSO' })}
          </a>
        </>
      ) : null}
      <p className="mt-8 text-xs leading-5 text-muted">{t('auth.notice')}</p>
    </section>
  );
}

'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { KeyRound } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/i18n';
import { api, type Tokens } from '@/lib/api';
import { AutoForm } from '@/components/ui/auto-form';
import { Alert } from '@/components/ui/feedback';
import { Button } from '@/components/ui/button';
import { Splash } from '@/components/layout/status-pages';
import { strongPassword } from '@/lib/zod';
import { toast } from '@/components/ui/toast';

const schema = z
  .object({ currentPassword: z.string().min(1, 'validation.required'), newPassword: strongPassword, confirm: z.string().min(1, 'validation.required') })
  .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'validation.passwordMismatch' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'validation.passwordSame' });

export default function ChangePasswordPage() {
  const { status, user, adoptTokens, logout } = useAuth();
  const { t } = useI18n();
  const router = useRouter();

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  if (status !== 'authenticated' || !user) return <Splash />;
  const forced = user.mustChangePassword;

  return (
    <section aria-labelledby="cp-title" data-testid="change-password">
      <span className="grid size-11 place-items-center rounded-xl bg-accent-soft text-accent-strong"><KeyRound aria-hidden className="size-5" /></span>
      <h1 id="cp-title" className="mt-5 text-2xl font-semibold tracking-tight text-fg">{t('auth.changePasswordTitle')}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{t('auth.passwordPolicy')}</p>
      <div className="mt-6">
        <AutoForm
          schema={schema}
          columns={1}
          header={forced ? <Alert tone="warning">{t('auth.mustChangePassword')}</Alert> : undefined}
          defaultValues={{ currentPassword: '', newPassword: '', confirm: '' }}
          fields={[
            { name: 'currentPassword', label: forced ? t('auth.temporaryPassword') : t('auth.currentPassword'), type: 'password', required: true, autoComplete: 'current-password' },
            { name: 'newPassword', label: t('auth.newPassword'), type: 'password', required: true, autoComplete: 'new-password' },
            { name: 'confirm', label: t('auth.confirmPassword'), type: 'password', required: true, autoComplete: 'new-password' },
          ]}
          submitLabel={t('auth.updatePassword')}
          onCancel={forced ? undefined : () => router.back()}
          onSubmit={async (v) => {
            const tokens = await api.post<Tokens>('/auth/password/change', { currentPassword: v.currentPassword, newPassword: v.newPassword });
            await adoptTokens(tokens);
            toast.success(t('auth.passwordChanged'));
            router.replace('/dashboard');
          }}
        />
      </div>
      {forced ? (
        <Button variant="link" size="sm" className="mt-4" onClick={() => void logout().then(() => router.replace('/login'))}>{t('auth.signOut')}</Button>
      ) : null}
    </section>
  );
}

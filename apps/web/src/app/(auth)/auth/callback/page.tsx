'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { homeFor } from '@/lib/nav';
import { Splash } from '@/components/layout/status-pages';

/** Landing page after a successful OIDC sign-in: the refresh cookie is already set, the bootstrap refresh creates the session. */
export default function AuthCallbackPage() {
  const { status, user, permissions } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === 'authenticated' && user) router.replace(user.mustChangePassword ? '/change-password' : homeFor(permissions));
    if (status === 'anonymous') router.replace('/login?error=SESSION_NOT_ESTABLISHED');
  }, [status, user, permissions, router]);
  return <Splash />;
}

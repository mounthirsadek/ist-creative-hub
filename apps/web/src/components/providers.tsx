'use client';

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';
import { I18nProvider } from '@/i18n';
import { ThemeSync } from '@/lib/theme';
import { Toaster } from '@/components/ui/toast';
import { PolicyAckProvider } from '@/components/policy-ack';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
        retry: (failureCount, error) => {
          // Client errors are deterministic; rate limits must not be hammered.
          if (error instanceof ApiError && error.status < 500) return false;
          return failureCount < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(makeQueryClient);
  return (
    <QueryClientProvider client={client}>
      <I18nProvider>
        <ThemeSync />
        <AuthProvider>
          <PolicyAckProvider>{children}</PolicyAckProvider>
        </AuthProvider>
        <Toaster />
      </I18nProvider>
    </QueryClientProvider>
  );
}

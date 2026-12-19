import type { Metadata } from 'next';
import { Forbidden } from '@/components/layout/status-pages';

export const metadata: Metadata = { title: 'Access denied' };

export default function ForbiddenPage() {
  return (
    <main id="main-content" className="min-h-dvh bg-bg">
      <Forbidden />
    </main>
  );
}

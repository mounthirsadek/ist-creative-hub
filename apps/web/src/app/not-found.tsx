import type { Metadata } from 'next';
import { NotFound } from '@/components/layout/status-pages';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFoundPage() {
  return (
    <main id="main-content" className="min-h-dvh bg-bg">
      <NotFound />
    </main>
  );
}

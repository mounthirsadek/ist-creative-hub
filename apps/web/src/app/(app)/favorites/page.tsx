'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Heart, Trash2 } from 'lucide-react';
import { useI18n } from '@/i18n';
import { api, errorMessage } from '@/lib/api';
import { useApiMutation, useApiQuery } from '@/lib/query';
import type { Favorite } from '@/lib/types';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button, buttonClass } from '@/components/ui/button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ProviderName, Thumb } from '@/components/shared';
import { ResourceDetailDrawer, type ResourceRef } from '@/components/resource-detail';
import { formatDate } from '@/lib/format';

export default function FavoritesPage() {
  const { t, locale } = useI18n();
  const query = useApiQuery<Favorite[]>('/resources/favorites');
  const [selected, setSelected] = useState<ResourceRef | null>(null);
  const [removing, setRemoving] = useState<Favorite | null>(null);
  const remove = useApiMutation((id: string) => api.delete(`/resources/favorites/${id}`), { invalidate: ['/resources', '/dashboard'], successMessage: t('favorites.removed'), onSuccess: () => setRemoving(null) });

  return (
    <>
      <PageHeader title={t('nav.favorites')} description={t('favorites.subtitle')} actions={<Link href="/resources" className={buttonClass('outline')}>{t('dashboard.findResources')}</Link>} />
      {query.error ? (
        <Card><ErrorState title={t('common.loadFailed')} message={errorMessage(query.error)} onRetry={() => void query.refetch()} retryLabel={t('common.retry')} /></Card>
      ) : query.isLoading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="aspect-[4/3] w-full rounded-xl" />)}</div>
      ) : !query.data?.length ? (
        <Card><EmptyState icon={Heart} title={t('favorites.empty')} description={t('favorites.emptyHint')} action={<Link href="/resources" className={buttonClass('primary')}>{t('dashboard.findResources')}</Link>} /></Card>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" data-testid="favorites-grid">
          {query.data.map((f) => (
            <li key={f.id}>
              <Card className="overflow-hidden">
                <Thumb src={f.previewUrl} alt="" className="aspect-[16/10] w-full" />
                <CardBody className="pt-3">
                  <p className="line-clamp-2 text-sm font-medium text-fg">{f.title}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <ProviderName providerKey={f.providerKey} />
                    {f.resourceType ? <Badge>{t(`resources.types.${f.resourceType}`, undefined, f.resourceType)}</Badge> : null}
                    <span>{formatDate(f.createdAt, locale)}</span>
                  </div>
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" className="flex-1" onClick={() => setSelected({ providerKey: f.providerKey, id: f.resourceId, type: f.resourceType, title: f.title, previewUrl: f.previewUrl, sourceUrl: f.sourceUrl })}>{t('favorites.open')}</Button>
                    <Button size="sm" variant="outline" aria-label={t('favorites.remove')} onClick={() => setRemoving(f)}><Trash2 aria-hidden className="size-4" /></Button>
                  </div>
                </CardBody>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ResourceDetailDrawer resource={selected} onClose={() => setSelected(null)} />
      <ConfirmDialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} title={t('favorites.removeTitle')} description={removing?.title} destructive confirmLabel={t('favorites.remove')} loading={remove.isPending} onConfirm={() => { if (removing) remove.mutate(removing.id); }} />
    </>
  );
}

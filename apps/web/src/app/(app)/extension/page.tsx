'use client';

import { Download } from 'lucide-react';
import { useI18n } from '@/i18n';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { buttonClass } from '@/components/ui/button';

export default function ExtensionPage() {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t('nav.extension')} description={t('extension.subtitle')} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title={t('extension.installTitle')} />
          <CardBody>
            <a href="/ist-creative-hub-extension.zip" download className={buttonClass('primary', 'lg')} data-testid="extension-download"><Download aria-hidden className="size-4" />{t('extension.download')}</a>
            <ol className="mt-5 list-decimal space-y-2.5 ps-5 text-sm leading-6 text-fg/90">
              {['s1', 's2', 's3', 's4'].map((k) => <li key={k}>{t(`extension.${k}`)}</li>)}
            </ol>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={t('extension.useTitle')} />
          <CardBody>
            <ol className="list-decimal space-y-2.5 ps-5 text-sm leading-6 text-fg/90">
              {['u1', 'u2', 'u3'].map((k) => <li key={k}>{t(`extension.${k}`)}</li>)}
            </ol>
            <p className="mt-5 text-[13px] leading-6 text-muted">{t('extension.privacy')}</p>
          </CardBody>
        </Card>
      </div>
    </>
  );
}

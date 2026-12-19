'use client';

import type { ReactNode } from 'react';
import { BadgeCheck, Layers, ShieldCheck } from 'lucide-react';
import { useI18n } from '@/i18n';
import { Brand } from './brand';
import { LanguageSwitcher, ThemeToggle } from './prefs-controls';

export function AuthFrame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const points = [
    { icon: Layers, title: t('auth.point1Title'), body: t('auth.point1Body') },
    { icon: ShieldCheck, title: t('auth.point2Title'), body: t('auth.point2Body') },
    { icon: BadgeCheck, title: t('auth.point3Title'), body: t('auth.point3Body') },
  ];
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside className="relative hidden overflow-hidden bg-gradient-to-br from-[#12394a] via-[#0f3242] to-[#0a2531] p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div aria-hidden className="pointer-events-none absolute -end-24 -top-24 size-96 rounded-full bg-[#0d9488]/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -start-16 bottom-0 size-80 rounded-full bg-[#5eead4]/10 blur-3xl" />
        <Brand className="relative text-white" />
        <div className="relative max-w-md">
          <h2 className="text-3xl leading-tight font-semibold tracking-tight">{t('auth.heroTitle')}</h2>
          <p className="mt-3 text-[15px] leading-7 text-white/75">{t('auth.heroBody')}</p>
          <ul className="mt-10 space-y-6">
            {points.map((p) => (
              <li key={p.title} className="flex gap-4">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 text-[#5eead4]"><p.icon aria-hidden className="size-5" /></span>
                <div>
                  <p className="text-sm font-semibold">{p.title}</p>
                  <p className="mt-0.5 text-sm leading-6 text-white/70">{p.body}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-xs text-white/60">IST Group · IST Markets · IST Real Estate · IST Securities</p>
      </aside>
      <div className="flex min-w-0 flex-col">
        <header className="flex items-center justify-between px-5 py-4 sm:px-8">
          <Brand className="text-fg lg:invisible" />
          <div className="flex items-center gap-1"><ThemeToggle /><LanguageSwitcher /></div>
        </header>
        <main id="main-content" className="grid flex-1 place-items-center px-5 pb-12 sm:px-8">
          <div className="w-full max-w-[26rem]">{children}</div>
        </main>
      </div>
    </div>
  );
}

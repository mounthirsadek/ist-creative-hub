'use client';

import * as DM from '@radix-ui/react-dropdown-menu';
import { Check, Languages, Monitor, Moon, Sun } from 'lucide-react';
import { useI18n } from '@/i18n';
import { useThemePref, type ThemePref } from '@/lib/theme';
import { usePreferences } from '@/lib/preferences';
import { menuContentClass, menuItemClass } from '@/components/ui/menu';
import { cn } from '@/lib/cn';

const iconBtn = 'grid size-10 shrink-0 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-fg';
const THEME_ICON = { light: Sun, dark: Moon, system: Monitor };

export function ThemeToggle({ className }: { className?: string }) {
  const { t, dir } = useI18n();
  const pref = useThemePref();
  const { setTheme } = usePreferences();
  const Icon = THEME_ICON[pref];
  return (
    <DM.Root dir={dir}>
      <DM.Trigger asChild>
        <button type="button" className={cn(iconBtn, className)} aria-label={t('prefs.theme')} data-testid="theme-toggle">
          <Icon aria-hidden className="size-[18px]" />
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menuContentClass}>
          <DM.Label className="px-2.5 py-1.5 text-xs font-semibold text-muted">{t('prefs.theme')}</DM.Label>
          {(['light', 'dark', 'system'] as ThemePref[]).map((v) => {
            const I = THEME_ICON[v];
            return (
              <DM.Item key={v} onSelect={() => setTheme(v)} className={menuItemClass} data-testid={`theme-${v}`}>
                <I aria-hidden className="size-4" />
                <span className="flex-1">{t(`prefs.themes.${v}`)}</span>
                {pref === v ? <Check aria-hidden className="size-4 text-accent-strong" /> : null}
              </DM.Item>
            );
          })}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

export function LanguageSwitcher({ className }: { className?: string }) {
  const { t, locale, dir } = useI18n();
  const { setLocale } = usePreferences();
  return (
    <DM.Root dir={dir}>
      <DM.Trigger asChild>
        <button type="button" className={cn(iconBtn, className)} aria-label={t('prefs.language')} data-testid="language-switcher">
          <Languages aria-hidden className="size-[18px]" />
        </button>
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className={menuContentClass}>
          <DM.Label className="px-2.5 py-1.5 text-xs font-semibold text-muted">{t('prefs.language')}</DM.Label>
          <DM.Item onSelect={() => setLocale('en')} className={menuItemClass} data-testid="lang-en" lang="en">
            <span className="flex-1">English</span>
            {locale === 'en' ? <Check aria-hidden className="size-4 text-accent-strong" /> : null}
          </DM.Item>
          <DM.Item onSelect={() => setLocale('ar')} className={menuItemClass} data-testid="lang-ar" lang="ar">
            <span className="flex-1">العربية</span>
            {locale === 'ar' ? <Check aria-hidden className="size-4 text-accent-strong" /> : null}
          </DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

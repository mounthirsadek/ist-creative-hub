# UI / UX design system

The interface is an original design built for this product with Tailwind CSS 4 and a small set of in-house components
(`apps/web/src/components/ui`). It does not reproduce the look of any provider's product. Screenshots:
[`screenshots/`](screenshots/).

| | |
| --- | --- |
| ![Dashboard, light](screenshots/dashboard-light.png) | ![Dashboard, dark](screenshots/dashboard-dark.png) |
| ![Dashboard, Arabic RTL](screenshots/dashboard-arabic-rtl.png) | ![AI workspace](screenshots/ai-workspace.png) |

## 1. Principles
1. **Clarity over decoration** — dense business data, calm surfaces, one accent colour.
2. **Honest numbers** — estimates say "estimated"; demonstration data carries a violet MOCK/DEMO treatment that is used
   for nothing else.
3. **Permission-aware** — people only see navigation and actions they can use (the server still enforces everything).
4. **Every state designed** — loading skeletons, empty states with a next step, inline errors with the request id.
5. **Two directions, two themes** — every screen works in LTR and RTL, light and dark.

## 2. Colour tokens (`src/app/globals.css`)
| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--primary` | `#12394A` Deep Petrol | `#2BB5A6` | Primary buttons, sidebar (light) |
| `--accent` | `#0D9488` Teal | `#2DD4BF` | Focus ring, highlights, charts |
| `--accent-strong` | `#0B7268` | `#5EEAD4` | Accent buttons and links (text-safe variant) |
| `--bg` | `#F5F7FA` | `#0A161D` | Page background |
| `--surface` | `#FFFFFF` | `#10232E` | Cards, tables, dialogs |
| `--text` | `#172B3A` | `#E7EFF4` | Body text |
| `--text-muted` | `#51616F` | `#A3B6C2` | Secondary text |
| `--border` | `#DBE2EA` | `#23404F` | Hairlines |
| success / warning / danger / info | `#166534` `#8A4B06` `#B42318` `#1E4FAE` on soft tints | lightened equivalents | Status badges, alerts |
| `--mock` | `#6D28D9` on `#EDE9FE` | `#C4B5FD` on `#2E2259` | Demonstration data only |

In dark mode Deep Petrol cannot serve as a button colour against dark surfaces, so the primary action uses a teal tone
with dark text; the petrol family remains in the sidebar and surfaces.

### Measured contrast (WCAG relative luminance)
| Pair | Ratio | AA (4.5:1 text) |
| --- | --- | --- |
| Text on background / surface | 13.6:1 / 14.6:1 | pass |
| Muted text on surface / background | 6.4:1 / 6.0:1 | pass |
| White on primary (petrol) | 12.3:1 | pass |
| White on accent-strong (buttons) · accent-strong text on surface | 5.8:1 | pass |
| White on raw accent `#0D9488` | 3.7:1 | **not used for text** — fills, indicators and focus rings only (≥ 3:1 for non-text) |
| Sidebar text / muted on sidebar | 10.7:1 / 6.5:1 | pass |
| Status text on soft tints (success, warning, danger, info, mock) | 5.4 – 6.5:1 | pass |
| Dark: text on bg / surface | 15.8:1 / 13.9:1 | pass |
| Dark: muted on surface · button text on primary | 7.7:1 · 6.7:1 | pass |
| Dark: status text on soft tints | 7.4 – 9.2:1 | pass |

## 3. Typography, shape, motion
- **Inter Variable** (Latin) and **Noto Sans Arabic Variable** (Arabic), self-hosted through `@fontsource` — no calls
  to font CDNs. Tabular numerals for figures.
- Card radius 14 px; hairline borders with a very light shadow; pop-overs get a deeper shadow.
- Motion is short (150–220 ms) and functional; `prefers-reduced-motion` disables it. Forced-colours mode is respected.

## 4. Layout
- **App shell**: collapsible sidebar grouped as *Overview · Workspace · Management · Assets & compliance · Analytics ·
  Administration*; top bar with company switcher (organisation-scoped roles), resource search, credit balance,
  notifications, theme and language controls, profile menu.
- **Breakpoints**: mobile (sidebar becomes a drawer, tables scroll inside their card, toolbars wrap), tablet, desktop.
  Verified without horizontal page overflow at 390×844, 820×1180 and 1440×900 on 12 routes.
- **Page pattern**: page header (title, description, primary action) → filters → content card(s) → pagination.

## 5. Components
| Component | Notes |
| --- | --- |
| Button | primary, accent, secondary, outline, ghost, danger, link; loading state; minimum 24 px target, 40 px default height |
| Input, select, switch, checkbox | Labels always visible; errors announced and tied to the field |
| AutoForm | React Hook Form + Zod schema → consistent forms and validation messages |
| Data table | Sticky header, sort, empty/loading/error states, row actions menu |
| Dialog, confirm dialog, drawer | Focus trapped and restored (Radix primitives); Escape closes |
| Badge | Status colours plus the dedicated MOCK badge |
| Stat card, charts | Recharts with token colours, muted grid, text alternatives in the adjacent table/legend |
| Toast, banner, skeleton, empty state | Feedback |
| Wizard | Ten-step provider connection flow with per-step validation |
| Policy acknowledgement | Blocking dialog before first provider use |

## 6. Internationalisation and RTL
- Dictionaries `src/i18n/locales/en.json` and `ar.json` (about 1,200 keys each); a unit test fails the build when the
  two differ or when code references a missing key.
- `<html lang dir>` switches with the language; layout uses CSS logical properties (`ms-`, `pe-`, `start`, `end`), so
  the sidebar, drawers and icons mirror automatically; directional icons flip.
- Numbers, dates and currencies are formatted with `Intl` (Latin digits are kept in Arabic for financial clarity).
- Known gap: report titles, column headings, some notes and alert texts come from the API in English; common labels
  are translated in the client, the rest appear in English in the Arabic interface.

## 7. Accessibility (target: WCAG 2.2 AA)
Implemented: semantic landmarks and headings, skip-to-content link, visible focus ring on every interactive element,
full keyboard operation of menus, dialogs and tabs, labelled form controls, status conveyed by text and icon as well as
colour, colour contrast as measured above, reduced-motion support, 200 % zoom without loss of content on tested pages.

Not done: a formal audit with assistive technology (screen-reader walkthroughs in English and Arabic) and automated
axe scans in CI. Treat AA conformance as a design target that still needs independent verification.

## 8. Security-relevant UI behaviour
- The access token lives in memory only (an end-to-end test asserts nothing is written to web storage).
- Secrets are write-only fields: stored values are never rendered, only "stored / not stored".
- A per-request nonce Content-Security-Policy is set by `src/proxy.ts`.

# Accessibility

StaysGreen aims to meet **WCAG 2.2 AA** across the dashboard and public status
pages, and follows the shared `@staysgreen/ui` token system so fixes reach both
Next.js apps. This document records the audit scope, the concrete fixes in the
codebase, how to run the checks, and known limitations.

## Scope

Audited flows:

- **Dashboard** — login/register, monitor list, new/edit monitor form, monitor
  detail (uptime strip, response-time chart, checks, incidents, dialogs),
  status pages list and designer, maintenance windows (dialog + delete
  confirmation), settings (general, members, notification channels, activity,
  MCP), workspaces, account (profile, password, sessions), invite and OAuth
  consent.
- **Public status page** — landing page, `/[slug]` page, confirm/unsubscribe
  result pages, not-found and loading states, including light/dark mode and
  narrow viewports.
- **Shared primitives** — `packages/ui` tokens, focus rings, dialogs/alert
  dialogs, tables, buttons, inputs, tabs, menus, tooltips, skeleton, toaster,
  and the shared `@staysgreen/status-page-themes` public renderer/preview.

## What was checked and fixed

### Landmarks, headings, language and titles

- Both apps declare `lang="en"`, explicit responsive viewport metadata (zoom
  stays enabled) and per-route `<title>`s (root templates `%s · StaysGreen`).
  Public status pages use the status-page name as the title and expose RSS
  auto-discovery.
- Dashboard layout has a **skip-to-content** link (visible on keyboard focus)
  and wraps page content in the single `<main id="main-content">` landmark.
  Theme previews inside the designer render a plain container (not a nested
  `<main>`), while every public theme renders the single `<main
  id="main-content">` landmark targeted by the status-page skip link.
- Primary navigation, mobile drawer navigation, settings/account navigation and
  monitor tabs are labelled `<nav>` landmarks with `aria-current="page"`.
  Login/invite/OAuth screens have a level-one heading. Card section titles on
  monitor detail (Uptime, Response time, Recent checks, Incidents) render as
  `<h2>`.

### Forms, labels and error association

- Auth form now renders inline `role="alert"` errors, connects them with
  `aria-describedby` + `aria-invalid`, adds autocomplete/input hints, a
  password-length hint, meaningful busy labels and `aria-busy`; OAuth errors
  are shown inline too.
- Monitor form: replaced hardcoded dark-only `neutral-*` colours with
  design tokens (broken contrast in light mode), added helper-text ids and
  `aria-describedby` for keyword/advanced HTTP/grace/threshold hints,
  `aria-controls` for the collapsible advanced section, an accessible name for
  the channels dropdown, `<h2>` for the Notifications section and a form-level
  `role="alert"` error.
- Password form: inline errors with ids, `aria-invalid`/`aria-describedby` on
  the new/confirm fields, and alert announcements for mismatch/length.
- Channel, maintenance-window, incident-notes, import/export, MCP token,
  workspace, invite and OAuth forms expose errors via `role="alert"`, label
  every raw input/textarea/select/unassigned helper, and mark busy state with
  `aria-busy`. The maintenance-window delete now uses the shared accessible
  `ConfirmAction` dialog instead of `window.confirm`.

### Keyboard navigation and dialogs

- Global `:focus-visible` fallback outlines for plain links/buttons/inputs and
  explicit `focus-visible` styles on custom controls (header workspace pill,
  mobile menu, designer preview chrome, chips, copy/refresh buttons).
- Radix Dialog/AlertDialog provide focus trapping, Escape-to-close and focus
  restoration; **Add monitors**, **New channel**, **maintenance dialog** and
  **mobile drawer** were verified with keyboard-only open/trap/Escape/restore.
- Alert dialog content is capped at the dynamic viewport height and scrolls
  instead of overflowing on short/mobile screens. The mobile drawer controls
  and links use larger tap targets (≥36–44 px) and the theme/logout controls
  remain reachable at 390 px.
- Designer preview controls that were hover-only (`remove`, `logo tools`,
  `delete group`) now reveal on `:focus-within`/`:focus-visible`; group names
  can be renamed from the keyboard (Enter or F2), not just double-click.
- `aria-controls` on incident timeline toggles only points to the timeline
  element while it exists.

### Colour contrast and meaning

- **Shared tokens** (light):
  `--status-up-text` darkened to `#187a4d` (≥4.8:1 on tinted badges),
  `--status-down-text` to `#c1282d`, and `--destructive` to `#b42318`
  (≥5.4:1 on destructive button/alert tints). In dark mode `--destructive`
  becomes `#ff8a8a` (≥5.8:1 on tinted dark surfaces). Both themes keep
  `--muted-foreground` above 5.4:1 on canvas/cards.
- **Public status page**: the shared `@staysgreen/status-page-themes` themes
  use per-theme `light-dark()` palettes and pick accessible accent ink via
  `readableInk()` for accent-coloured badges/buttons; status badges use fixed
  contrast-checked semantic pairs (`ok`, `down`, `maintenance`, `degraded`,
  `paused/pending`). The legacy result/404/loading/postmortem styles in
  `status.css` use an accessible variable palette (muted `#525e70` light,
  `#a7b2c4` dark; status badges `#157a43` / `#b42318` / `#4655cc` / `#9a5b00`;
  links and buttons derived from the accent with `color-mix(..., 40%, #000)`).
- **Status page dark mode**: themes support `system`, `light` and `dark` modes
  through `data-spt-mode` / `light-dark()`; legacy pages (`status.css`) define
  full light/dark variable palettes and force the matching palette for custom
  `backgroundColor` values (`sp-theme-light` / `sp-theme-dark`). The public
  postmortem page uses the same theme forcing and skip target.
- Dashboard hardcoded amber/blue status text in the incident table and monitor
  detail now uses the pending/maintenance tokens; the notification unread
  badge uses `bg-primary`/`text-primary-foreground` instead of white on
  `red-500`.
- Status is never conveyed by colour alone: badges include text labels,
  unread notifications include hidden "Unread" text, and uptime bars/charts
  carry `role="img"` + descriptive `aria-label`s (recent checks, 90-day
  history, uptime buckets and response-time chart). The response-time chart is
  keyboard focusable (arrow keys move between buckets) and has a visually
  hidden data table; the legacy public-page form controls use a ≥3:1 boundary
  colour (`--sp-control-border`) and fixed focus outlines. The shared theme
  subscribe form connects errors with `aria-invalid`/`aria-describedby` and
  marks busy state with `aria-busy`.

### Tables, motion and status updates

- `TableHead` sets `scope="col"` by default; every data table has an
  accessible name (`aria-label`). The monitors table exposes sortable column
  headers (`aria-sort`, keyboard-activated buttons, ± indicators) alongside the
  labelled sort select.
- Toasts (sonner) and statuspage subscription results/errors use live regions;
  async loading labels use `role="status"`/`aria-busy`.
- `prefers-reduced-motion: reduce` disables animations/transitions globally in
  the dashboard, public status page, skeleton shimmer and designer preview.
- The status page subscription form stacks on narrow screens; the status-page
  layout no longer relies on the browser's default `body` margin, and tables
  have mobile card alternatives where the desktop table would overflow.

## Automated checks

### Playwright + axe-core (E2E environment)

`apps/dashboard/e2e/accessibility.spec.ts` uses `@axe-core/playwright`
(tags: WCAG 2.0/2.1 A+AA, WCAG 2.2 AA, best-practice) against the live full
stack in the `E2E` GitHub workflow (`pnpm --filter @staysgreen/dashboard
test:e2e`). It covers:

- login (light/dark), skip link, register
- new monitor (light/dark), monitor detail (light/dark), edit monitor
- monitors list (light/dark), status pages list, status page designer
- maintenance windows, settings (general/channels/members), workspaces,
  account profile
- keyboard dialog focus trap + Escape/focus restoration (Add monitors, New
  channel), mobile drawer focus trap, mobile breakpoint (390 px)
- public status page landing and `/[slug]` page in light, dark and mobile

The spec creates its own unique account/monitor/status page and deletes them at
the end. **It requires a live database-backed stack**, so it is intended for CI
or a local `pnpm dev`/Compose stack; it is not runnable in a DB-less sandbox.
Locally without PostgreSQL, the same pages were validated in Chromium
(Playwright) against mocked API data in light/dark mode at 1440, 1280, 768,
390 and 320 px — including keyboard-only dialogs, focus restoration, table
sorting, narrow-width reflow (no horizontal overflow) and console/network
error checks — before merging.

### Unit tests

`apps/statuspage/app/a11y.test.ts` covers the pure accessibility helpers:
background luminance/theme selection (used by the public postmortem page) and
the check/history summary helpers. The shared status-page themes have their
own vitest coverage in `packages/status-page-themes`.

## Known limitations / follow-ups

- Reordering monitors and groups inside the status-page designer is still
  drag-and-drop only (no keyboard reorder alternative yet). Group rename,
  delete, add/remove monitor and all dialogs are keyboard-operable; the
  preview is a WYSIWYG approximation of the public page.
- Public status pages default to the visitor's OS `prefers-color-scheme` and
  can be pinned to light/dark per page by the operator (`themeMode`); there is
  no visitor-facing theme toggle on the public page.
- Automated axe checks catch many contrast and ARIA issues but not every
  WCAG 2.2 criterion (e.g. 2.4.11 focus appearance or cognitive load); manual
  keyboard and zoom checks remain part of review.

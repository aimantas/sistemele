---
name: Sistemėlė
description: The category-standard admin panel and landing for AI-native projects. Cool neutral ground, Inter, one brand green, shadcn/ui tokens, light by default.
colors:
  background: "oklch(0.985 0.002 264)"
  foreground: "oklch(0.205 0.006 264)"
  card: "oklch(1 0 0)"
  muted: "oklch(0.962 0.003 264)"
  muted-foreground: "oklch(0.51 0.012 264)"
  accent: "oklch(0.955 0.004 264)"
  border: "oklch(0.915 0.004 264)"
  input: "oklch(0.88 0.006 264)"
  primary: "#1f5f4a"
  primary-foreground: "oklch(0.99 0 0)"
  destructive: "oklch(0.545 0.2 27)"
  destructive-foreground: "oklch(0.99 0 0)"
  success: "oklch(0.5 0.12 155)"
  warning: "oklch(0.55 0.13 62)"
  info: "oklch(0.5 0.15 258)"
  sidebar: "oklch(0.975 0.003 264)"
  dark-background: "oklch(0.155 0.004 264)"
  dark-card: "oklch(0.19 0.005 264)"
  dark-foreground: "oklch(0.97 0.002 264)"
  dark-muted-foreground: "oklch(0.71 0.012 264)"
  dark-primary: "#319574"
  dark-primary-foreground: "oklch(0.16 0.01 165)"
  dark-destructive: "oklch(0.7 0.18 24)"
  dark-destructive-foreground: "oklch(0.16 0.01 24)"
typography:
  display:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 5.2vw + 0.75rem, 4.5rem)"
    fontWeight: 680
    lineHeight: 1.04
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.625rem, 1.8vw + 1rem, 2.25rem)"
    fontWeight: 650
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  page-title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "24px"
    fontWeight: 600
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 600
  body:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "\"cv11\", \"ss01\""
  body-site:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "Inter Variable, ui-sans-serif, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
  mono:
    fontFamily: "ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "13px"
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  full: "999px"
spacing:
  control-height: "36px"
  card-padding: "20px"
  page-gutter-phone: "16px"
  page-gutter-desktop: "40px"
  site-wrap: "1180px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 16px"
  button-outline:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "36px"
  button-ghost:
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 12px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.xl}"
    padding: "20px"
  badge:
    rounded: "{rounded.md}"
    padding: "2px 8px"
    typography: "{typography.label}"
  nav-item-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.md}"
    height: "32px"
---

# Design System: Sistemėlė

The values are in the front matter above and in `src/app/styles.css`. This page
says how to use them. Building with the kit: `docs/design-system.md`. Live
reference: `/app/design`.

## Overview

**Creative North Star: "The Well-Made Tool"**

Sistemėlė looks like the tools its audience already trusts: Linear's density
and restraint, Resend's quiet confidence. It is category-standard on purpose, so
a developer feels at home and an agent adding a screen has nothing to invent.
Character comes from precision: exact spacing, tabular numbers, crisp 1px lines,
one brand colour used sparingly, real product screenshots.

- **Admin panel:** for operating. Dense enough to scan, calm, obvious about the next action.
- **Public site:** for persuading, with the same tokens. A large tight headline, the product itself as the hero image, ruled rows.
- **Light by default.** Only the admin panel offers dark, by an explicit switch (`.dark` class). The public site is always light.
- **Every copy is its own brand.** Settings → Brand changes the primary colour, surfaces, corners and logo at run time.

## Colors

Cool neutral ground (hue 264, near-zero chroma), white cards, one brand accent
and four status hues.

- **Primary** (Forest Green): the one primary action per screen, links, focus ring (55%), the active nav icon, the logo tile. Dark mode keeps the brand's hue and saturation and lightens it to 5:1 on the dark ground.
- **Neutrals:** `background` is the page, `card` holds cards, tables, inputs and popovers, `muted` and `accent` are quiet fills, `muted-foreground` is secondary text, `border` is every divider, `input` is a control's edge.
- **Status:** `success` is paid, won, accepted, in stock. `warning` is sent, due soon, low stock. `destructive` is overdue, void, delete, errors. `info` is new and neutral notices. Show them as text or as `/10` tints behind text, never as large fills.

**The One Voice Rule.** If two things on a screen are green buttons, one of them is wrong.

**The Token Rule.** Components use token classes (`bg-card`,
`text-muted-foreground`), never hex values, `white` or Tailwind palette colours.
Text on a `destructive` fill is `destructive-foreground`. `tests/tokens.test.ts`
checks this and 4.5:1 contrast.

## Typography

Inter Variable, self-hosted, with features `cv11` and `ss01`. One family:
hierarchy comes from size and weight. The platform monospace stack is for code,
commands and paths.

- **Display** is for the landing headline only, **headline** for landing sections and public page titles, **page-title** for admin pages, **title** for cards and table identifiers.
- **Body** is 14px in the panel and 16px on the site, at most about 62 characters wide.
- **Label** is for field labels, meta, badges and table heads.

**The Tabular Rule.** Money and quantities use `tabular-nums` and align right in tables.

**The Sentence Case Rule.** Labels, headings, buttons and nav are sentence case.
No uppercase tracking labels and no eyebrows above headings. Printed quotes and
invoices keep their small uppercase column heads.

## Layout

**Admin panel:** a 240px sidebar and a content column. Below `lg` the sidebar
becomes a top bar with a sheet. Only the navigation list scrolls: search stays on
top, Settings and the account at the bottom. Grids drop to one column on phones.
Secondary table columns hide below `md`, and a wide table scrolls inside its
card, never the page. The dashboard grid is 4 / 2 / 1 columns.

**Public site:** a centred 1180px wrap with 16px minimum gutters. A 1px hairline
and 56–96px of padding separate sections. The landing alternates full-width
screenshots in browser frames with two-column text and visual rows. Lists are
ruled rows, not card grids.

## Elevation & Depth

**The Lines Before Shadows Rule.** Borders structure the page. A shadow lifts a
card a pixel or floats an overlay; it never separates sections. `shadow-xs` is
for controls and resting cards, `shadow-sm` for raised cards and hover,
`shadow-lg` for dialogs, menus, the command palette and landing screenshots.

## Shapes

One variable, `--radius`: 10px by default, 4px or 16px through Settings → Brand.
Controls and badges use `md`, cards and browser frames `xl`, pills and step
numbers `full`. Every edge is a 1px hairline.

## Components

- **Buttons:** primary fill, outline, secondary, ghost, destructive, link; 32, 36 or 40px high. `loading` swaps the icon for a spinner. An icon-only button has a label.
- **Inputs:** 36px, label above, hint and error below, a 3px focus ring in the brand colour.
- **Cards:** hairline edge, `xl` radius. The header is a ruled row with title, description and actions.
- **Code blocks:** a ruled row with a title and a Copy button over 12px mono text. Long lines wrap.
- **Tables:** inside a card, header row on `muted`, 1px row rules, rows tint on hover. On phones the hidden columns' details go under the name and the row's action stays in view.
- **Badges:** a status with a tone tint (`bg-success/10 text-success`). `outline` means archived.
- **Dialogs and sheets:** focus trap, Escape closes, actions bottom right. A sheet is a dialog docked to an edge; the phone menu is one.
- **Sidebar nav:** 32px items, 40px in the phone menu. The active one sits on `sidebar-accent` with its icon in primary.
- **Section tabs:** one row on a hairline with a 2px primary underline. Where they do not fit, the row scrolls, the open tab moves to the middle and the edge fades.
- **Scrolling rows:** boxes side by side, such as the pipeline's stages, share the width. Where they do not fit, the row scrolls and the edge fades.
- **Toasts:** one line on what happened, at the bottom, for 4 seconds. Something easy to do by accident, such as dropping a card, gets Undo and 8 seconds.
- **Site header** (public site): up to 640px wide, links that should fit one row of a 320px screen stay in view, at least 44px high. More go behind an outline Menu button that opens them as rows, on half the screen at most, with the current page in 600 on `accent`. A long name takes two lines at most there. Focus rings in the header and on the skip link are `foreground`, so they show with any brand colour.
- **Empty states:** a dashed hairline box, an icon, one sentence on what to do, one action.
- **Edit this page** (demo and local only): a dashed brand-tinted card naming the admin screen and the files behind a public page.

**The mark** is a wheel of six modules around a hub on a brand tile, one module
tinted. A square logo is a mark, 28–30px, with the business name beside it in
Inter 650 at a gap of a third of the mark; a wide logo stands alone. Clear space
is a quarter of the mark. Smallest sizes are 16px (favicon) and 24px (interface).

## Do's and Don'ts

**Do**

- Build screens from `@/app/ui`. Add missing pieces with `npx shadcn@latest add` and show them on `/app/design`.
- Show the product: real light-mode screenshots over illustrations.
- Put the one primary action top right.
- Look at every screen at 375px and desktop, and at admin screens in dark mode too.

**Don't**

- Don't hard-code colours, fonts or radii; Settings → Brand must keep working.
- Don't switch the public site to dark or bring back `prefers-color-scheme`.
- Don't recolour, rotate, stretch or add effects to the mark, drop its tile, or draw the business name into it as SVG text.
- Don't use eyebrows, gradient text, glow halos, hard offset shadows or emoji icons.
- Don't build same-size icon-card grids for features; use ruled rows or a product shot.
- Don't add a second typeface, or monospace for prose.

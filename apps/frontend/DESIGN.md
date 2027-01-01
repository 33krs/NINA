---
name: NINA
description: A clinical record for practice, read as one page with its menu at the side.
colors:
  page: '#f8fafc'
  surface: '#ffffff'
  ink: '#111827'
  ink-soft: '#374151'
  ink-muted: '#4b5563'
  rule: '#e5e7eb'
  field-edge: '#848d9c'
  action: '#2563eb'
  action-strong: '#1d4ed8'
  action-edge: '#bfdbfe'
  action-tint: '#eff6ff'
  table-head: '#f1f5f9'
  alert-tint: '#fee2e2'
  alert-ink: '#991b1b'
  error-ink: '#b91c1c'
  warn-tint: '#fef3c7'
  warn-ink: '#78350f'
typography:
  headline:
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.5rem'
    fontWeight: 600
  title:
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1.125rem'
    fontWeight: 600
  body:
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif'
    fontSize: '1rem'
    fontWeight: 400
    lineHeight: 1.5
  data:
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 400
    lineHeight: 1.43
    fontFeature: "'tnum'"
rounded:
  control: '0.5rem'
  card: '0.75rem'
  pill: '9999px'
spacing:
  tight: '0.5rem'
  field: '0.75rem'
  block: '1rem'
  card: '1.25rem'
  page: '2rem'
components:
  button-primary:
    backgroundColor: '{colors.action}'
    textColor: '{colors.surface}'
    rounded: '{rounded.control}'
    padding: '0.5rem 0.75rem'
  button-primary-hover:
    backgroundColor: '{colors.action-strong}'
  button-secondary:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.action-strong}'
    rounded: '{rounded.control}'
    padding: '0.5rem 0.75rem'
  button-secondary-hover:
    backgroundColor: '{colors.action-tint}'
  card:
    backgroundColor: '{colors.surface}'
    rounded: '{rounded.card}'
    padding: '{spacing.card}'
  nav-entry-current:
    backgroundColor: '{colors.action-tint}'
    textColor: '{colors.action-strong}'
    rounded: '{rounded.control}'
    padding: '0.5rem 0.75rem'
---

# Design System: NINA

## Overview

**Creative North Star: "The record on one sheet"**

A conventional clinical application that a nursing student can read at a
glance: white boxes on a near-white page, near-black text and one blue. The menu
stays at the side, and what a screen holds is listed there, not in a row of
tabs. Nothing decorates; colour says what can be pressed, where you are, or what
must not be missed.

**Key Characteristics:**

- A side menu with the areas of the application and, under them, the sections of
  a record or the views of the pharmacy.
- A patient header that stays on screen, with identity, allergies and risk.
- One card per section; lists and filters in their own boxes.
- Everything is served locally: the font ships with the application.

## Colors

A neutral ground with one action colour.

### Primary

- **Action blue** (`action`, `action-strong`): buttons, links, the focus
  outline and the entry of the menu on show (as `action-tint` behind it).

### Neutral

- **Page** and **surface**: the page is a little darker than its boxes, which is
  what separates them.
- **Ink**, **ink-soft**, **ink-muted**: text, secondary text and counts.
- **Rule** divides; **field-edge** outlines a field and is darker, so the edge of
  a field is seen (3:1).

### State

- **Alert** and **warn** tints carry clinical state: allergies, risk, expiry,
  an unconfirmed send. The words always say it; the colour only helps.

### Named Rules

**The One Blue Rule.** Blue means "press this" or "you are here". It is not used
to decorate. The heart of the logo is the one exception.

**The logo.** `NinaLogo` (the heart with a pulse and the name) shows on the
sign-in form, above the menu and on the practice page; the heart alone is the
icon of the tab. The shapes live in `nina-mark.tsx` only.

**The Words First Rule.** A state is never told by colour alone.

## Typography

**Display and body:** Inter (variable, Latin, self-hosted), falling back to the
system sans. One family; weight and size carry the hierarchy.

### Hierarchy

- **Headline** (600, 1.5rem): the title of a screen, once.
- **Title** (600, 1.125rem): the title of a card or a block.
- **Body** (400, 1rem): text and fields; labels are body at 500 where they head a
  field.
- **Data** (400, 0.875rem, tabular figures): tables, menu entries and counts.

## Layout

From 1024px the menu is a 16rem column, full height, and the content is centred
in what it leaves (up to 80rem). Narrow forms are centred inside that (42rem for
accounts, 56rem for patients). Below 1024px the menu stacks above the content:
the record index is one row that scrolls sideways, the pharmacy views wrap.
Cards are 0.75rem to 1rem apart and hold 1.25rem of padding. A wide table scrolls inside its
own box; the page never scrolls sideways.

## Elevation & Depth

Flat. A box is told apart by its white ground and a 1px rule. The only shadow is
under a list of suggestions that floats over the page.

## Shapes

Controls and inner boxes have 0.5rem corners, cards 0.75rem, state badges are
pills.

## Components

### Buttons

- **Primary** (`.btn-primary`): filled blue, one per task.
- **Secondary** (`.btn-secondary`): white with a pale blue edge and blue text;
  pressed state is filled blue.
- **Danger** (`.btn-danger`): filled red, for what cannot be undone.
- Disabled: 60% opacity and a not-allowed cursor.

### Boxes

- **Card** (`.card`): a section of a record, a form or a result. A form opened
  inside a card is divided by rules, never boxed again.
- **Panel** (`.panel`): a notice or a step beside the cards.
- **List** (`.list`) and **table** (`.table-box` with `.data-table`): rows of the
  same kind, with a tinted table head.
- **Filters** (`.filters`): one bar above the list it filters.

### Inputs

White, `field-edge` border, 0.5rem corner. Focus is a 2px blue outline, offset
2px. An error is a sentence in `error-ink` under the field.

### Navigation

`.nav-link` for the areas, `.index-link` for the sections or views under them;
the current one is tinted. A record's sections carry their counts.

### Printed sheet

Every page of a print opens with the letterhead: the mark of NINA (`NinaMark`,
a blue heart crossed by a pulse), the name in rounded lower case
(`NinaWordmark`) with "Hospital Cristo Redentor" under it, and on the right
that it is a simulation and when it was printed. A blue rule parts it from the
document. The logo is drawn in shapes, so it prints without backgrounds and
reads in black and white. Printed sheets have no page margin, so the browser
adds no title, address or date of its own; the sheet keeps 12mm all round.

### Signature: patient header

Pinned at the top of a record: surname and name, identification, age, sex,
insurance, the allergy and risk badges, and the action used most.

## Do's and Don'ts

### Do:

- **Do** add a new screen as cards under one headline, with its own views or
  sections in the side menu.
- **Do** keep a patient's record on one page.
- **Do** write the state in words and add the badge colour on top.

### Don't:

- **Don't** add a row of tabs inside a screen.
- **Don't** put a card inside a card.
- **Don't** mark a box with a coloured bar down one side.
- **Don't** load a font, image or script from another server.
- **Don't** change what prints (`print-button.tsx`) as part of a screen change.

# Design System: "Warehouse Bold"

Chosen by the owner on 2026-10-07: **style B: dark charcoal + safety amber, big and high-contrast.**
Every page must follow this file. If a design need is not covered here, choose the more restrained option and note it in the phase report.

**Feel:** industrial, confident, fast to read. Think of safety signage and a forklift dashboard. Not playful, not decorative.
Staff use it on phones in a warehouse (bad light, gloves, one hand busy). Merchants use it on desktop and phone to check their goods.

---

## 0. Brand: Pinnacle Express

- **Product name:** **Pinnacle Express**. Subtitle "ระบบคลังสินค้า" where context helps (login, browser title: `Pinnacle Express · ระบบคลังสินค้า`).
- **Logo source:** `assets/brand/logo-original.png` (500×396 raster, white background, teal isometric mark + black stripes; its text reads "Pinnacle Source Co.,Ltd."). Until the owner supplies a vector file (SVG/AI/PDF) and confirms the wording:
  - Use the **mark only** (the teal isometric shape) + a typeset wordmark "Pinnacle Express" (IBM Plex Sans Thai 700). Do **not** show the "Pinnacle Source Co.,Ltd." text in the app.
  - In Phase 1, recreate the mark as a clean SVG (`public/brand/mark.svg`, fill `#009999` for the top face, `#3A3A38`/`#8A8A86` for the side faces as in the original) and generate the favicon/app icons from it. Put the SVG next to the original in the phase report for the owner to approve. If it is not approved, fall back to the cropped raster.
  - Never stretch, recolor (except the single-color versions below) or add effects to the logo.
- **Logo versions:** full color (on white/light), **single-color light** `#F1EFE8` (on the charcoal sidebar), **black** (print).
- **Brand teal** `#009999` is an identity color: logo, login page accent, the "info" semantic role (darkened for contrast, see §1). It does **not** replace amber as the action color. Amber = "do this now", teal = "this is Pinnacle Express".
- Placement:
  - Sidebar header: mark (light version) + "Pinnacle Express" in `#F1EFE8`.
  - Login: white card, full-color mark + wordmark, 4px teal top border.
  - Merchant portal top bar: mark + wordmark + merchant name.
  - Public tracking: "จัดส่งโดย Pinnacle Express" with the mark.
  - Printed documents (GR note, pick list, packing slip, invoice): black logo at the top-left.

---

## 1. Color tokens

Define these as CSS variables in `src/app/globals.css` and map them to the shadcn/ui token names (Tailwind v4 `@theme inline`). **Never hard-code hex values in components.** Use the tokens only.

### Core
| Token | Hex | Use |
|---|---|---|
| `--background` | `#F1EFE8` | page background (warm light gray) |
| `--foreground` | `#2C2C2A` | main text |
| `--card` / `--popover` | `#FFFFFF` | cards, tables, dialogs |
| `--card-foreground` | `#2C2C2A` | |
| `--muted` | `#F1EFE8` | subtle fills, table header |
| `--muted-foreground` | `#5F5E5A` | secondary text (lowest gray allowed for text on white) |
| `--border` / `--input` | `#D3D1C7` | hairlines, input borders |
| `--primary` | `#EF9F27` | **amber**: the one main action per view, active nav, current step |
| `--primary-foreground` | `#412402` | text/icons on amber (contrast ≈ 6:1) |
| `--primary-hover` | `color-mix(in oklab, #EF9F27 88%, black)` | |
| `--primary-soft` | `#FAEEDA` | amber tint (highlights, selected row) |
| `--secondary` | `#FFFFFF` | secondary button bg (with charcoal border) |
| `--secondary-foreground` | `#2C2C2A` | |
| `--ring` | `#2C2C2A` | focus ring: **charcoal**, 2px + 2px offset (amber rings vanish on amber buttons) |

### Sidebar / dark chrome
| Token | Hex |
|---|---|
| `--sidebar` | `#2C2C2A` |
| `--sidebar-foreground` | `#D3D1C7` |
| `--sidebar-muted` | `#888780` (icons only, not body text) |
| `--sidebar-active-bg` | `#444441` |
| `--sidebar-active-fg` | `#EF9F27` |

### Semantic
| Role | Solid bg / text | Soft bg / text | Use |
|---|---|---|---|
| success | `#3B6D11` / `#FFFFFF` | `#EAF3DE` / `#27500A` | completed, stock in (+) |
| danger | `#A32D2D` / `#FFFFFF` | `#FCEBEB` / `#791F1F` | errors, stock out (−), overdue, damaged |
| warning | `#EF9F27` / `#412402` | `#FAEEDA` / `#633806` | attention (FEFO warning, low stock) |
| info (brand teal) | `#006B6B` / `#FFFFFF` | `#E0F2F2` / `#004D4D` | neutral information, receiving area, links. `#009999` itself is only for the logo and large decorative accents (white text on it fails contrast) |

**Never use `#888780` or lighter grays for text on white.** It fails contrast.

---

## 2. Status map (`src/lib/status.ts`, the single source)

Every status = **icon + Thai text + color**. Never use color alone (some users are color-blind).

| Status | Thai label | Style | Icon (lucide) |
|---|---|---|---|
| order `pending` | รอดำเนินการ | soft gray `#F1EFE8` / `#444441`, border `#D3D1C7` | `clock` |
| order `picking` | กำลังหยิบ | solid amber `#EF9F27` / `#412402` | `hand` |
| order `packed` | แพ็กแล้ว | solid charcoal `#444441` / `#F1EFE8` | `package` |
| order `shipped` | ส่งแล้ว | solid green `#3B6D11` / `#FFFFFF` | `truck` |
| order `cancelled` | ยกเลิก | soft red `#FCEBEB` / `#791F1F` | `x-circle` |
| overdue (flag) | เกินกำหนด | solid red `#A32D2D` / `#FFFFFF` | `alert-triangle` |
| receipt `open` / `closed` | เปิดอยู่ / ปิดแล้ว | amber soft / gray soft | `clipboard-list` / `clipboard-check` |
| low stock (flag) | ใกล้หมด | soft amber `#FAEEDA` / `#633806` | `alert-circle` |
| location `storage` / `receiving` / `damaged` / `shipping` | จัดเก็บ / รับเข้า / ชำรุด / รอส่ง | gray / info soft / danger soft / charcoal | `layers` / `inbox` / `ban` / `send` |
| movement qty | `+5` / `−3` | green text / red text, **always show the sign**, tabular numbers | — |

Badges: height 24px (28px on scan pages), radius 3px, 12–13px text, weight 600, icon 14px.

---

## 3. Typography

- **Font:** `IBM Plex Sans Thai` (400, 500, 600, 700) for everything. `IBM Plex Mono` (500) for codes: SKU, QR codes, location codes, order/receipt numbers.
- **Numbers:** `font-variant-numeric: tabular-nums` on every quantity, money and date column (digits line up and do not jump when they update in real time).
- Thai needs room for stacked vowels and tone marks: body `line-height: 1.6`, headings `1.3`. **No letter-spacing** on Thai text.

| Name | Size / weight | Use |
|---|---|---|
| display | 40 / 700 | KPI numbers on the dashboard |
| scan-qty | 56 / 700 | quantity on scan screens |
| h1 | 28 / 700 | page title |
| h2 | 22 / 600 | section title |
| h3 | 18 / 600 | card title |
| body | 16 / 400 | default (never smaller on mobile) |
| table | 14 / 400 | desktop tables only |
| caption | 13 / 500 | labels, metadata (minimum size anywhere) |

---

## 4. Shape, spacing and depth

- **Radius:** 4px for buttons and inputs, 6px for cards and dialogs, 3px for badges. Sharp and industrial: no pills, no big rounded corners.
- **Spacing:** 4px base. Page padding 24px desktop, 16px mobile. Card padding 20px desktop, 16px mobile. Gap between cards 16px.
- **Depth:** flat. Cards are white on the warm gray page with a 1px `--border`. No shadows except dialogs/popovers (`0 8px 24px rgb(0 0 0 / 0.12)`).
- **Touch targets:** ≥ 44px on desktop, **≥ 56px on scan pages**.

---

## 5. Layouts

### 5.1 Staff on desktop (admin/staff, width ≥ 1024px)
- **Left sidebar** in charcoal, 240px wide (collapsible to 64px icons + tooltip). Pinnacle Express mark + wordmark at the top (see §0). Nav items: icon 20px + Thai label; the active item has an amber text/icon and a `#444441` background with a 3px amber left bar.
- **Top bar** in white: page title, warehouse selector (hidden when there is only one warehouse), global search (SKU / order / tracking), notification bell, user menu.
- Content max-width 1440px. Dashboard: a KPI row (big numbers), then two columns (lists/charts).

### 5.2 Staff on phone: scan screens (`/receiving/[id]`, `/scan/*`, pick, pack, ship, counts)
Designed for one thumb:
```
┌──────────────────────────────┐
│ ▓ charcoal bar: context       │  ← "ใบรับ GR-…" / "ออเดอร์ …" + location chip (amber)
├──────────────────────────────┤
│ [ scan input — 56px, mono ]  │  ← always focused; camera button on the right
│                              │
│ ███ result band ███████████  │  ← full-width: green success / red error / amber warning
│                              │     20px+ text: "รับเข้า +5 · คงเหลือ 25"
│ product card (name, SKU, lot)│
│                              │
│   [ − ]    56px qty    [ + ] │  ← 64px stepper buttons
│                              │
├──────────────────────────────┤
│ ███ AMBER PRIMARY ACTION ███ │  ← fixed bottom, 64px tall, full width
└──────────────────────────────┘
```
- Bottom navigation (charcoal) on staff mobile pages that are not mid-flow: รับเข้า · หยิบ · แพ็ก · ย้าย · เมนู.
- No modals inside scan flows. Use inline panels instead (the camera panel opens inline too).
- The success band auto-fades after 1.5s. The error band stays until the next scan. Warnings require tapping "ยืนยัน".

### 5.3 Merchant portal
- The same palette, but **calmer**: charcoal top bar with the merchant name (no dark sidebar). On mobile, a hamburger menu for nav.
- Amber is used only for the main action and the "current" highlight. More white space, larger charts.

### 5.4 Public tracking page
- White page, thin charcoal header with the merchant name, a vertical timeline: done steps charcoal with a check icon, the current step amber, future steps gray outline. One column, mobile-first, no navigation.

### 5.5 Print (labels, receipts, pick lists, packing slips, invoices)
- **Black and white only.** No amber, no gray backgrounds (thermal and laser printers). Use bold weight and borders for emphasis. Hide all app chrome with `@media print`.

---

## 6. Components (shadcn/ui based)

- **Buttons**
  - primary: amber, max one per view
  - secondary: white with a 1px charcoal border
  - ghost: for toolbars
  - destructive: red outline; the confirm dialog's final button is solid red
  - always icon + text (no icon-only buttons except in the collapsed sidebar, which has tooltips)
- **Inputs:** 44px tall (56px on scan pages), 1px `--border`, charcoal focus ring, Thai label above, help/error text below (errors in `#A32D2D` with an icon). Number inputs use `inputMode="numeric"`.
- **Tables:** white card. Header row `--muted` background with 13px/600 text. Row hover `#F1EFE8`. Selected row `--primary-soft`. Numbers right-aligned and tabular. Codes in mono. Sticky header. Below 768px tables become stacked cards.
- **KPI card:** white, label 13px `--muted-foreground`, number 40/700. Danger KPIs (overdue, low stock > 0) get a charcoal card with an amber number, as in the preview the owner chose.
- **Charts (Recharts):** in = `#3B6D11`, out = `#A32D2D`, neutral series = `#444441`, highlight = `#EF9F27`, brand series = `#009999`. Light gridlines `#D3D1C7`, Thai axis labels, a legend always visible, no 3D or pie charts.
- **Empty state:** 32px icon, one Thai line saying what goes here, plus the action button.
- **Loading:** skeletons with the same shape as the content (no spinners for whole pages).
- **Toasts:** top-center on mobile, bottom-right on desktop. The scan result band replaces toasts on scan pages.
- **Icons:** lucide-react, 20px (desktop), 24–28px (scan pages), stroke 2.

---

## 7. Motion and feedback
- Transitions ≤ 150ms, opacity/color only. Honor `prefers-reduced-motion`.
- A real-time value change gets a brief `--primary-soft` background flash (600ms) on the changed cell so staff notice it.
- Scan sounds: a short high beep for success, a low double buzz for errors (Web Audio, generated, no audio files), plus `navigator.vibrate(60)` / `[80,60,80]`.

---

## 8. Do not
- No gradients, glassmorphism, blur, glow or neon.
- No pastel rainbow palettes. Use only the colors in this file.
- No text lighter than `#5F5E5A` on white, and no text below 13px.
- No color-only status (always icon + text).
- No icon-only buttons (except the collapsed sidebar with tooltips).
- No pill-shaped buttons or radius > 6px.
- No decorative illustrations, stock photos or emoji in the UI.
- No centered body text in tables or forms.
- No dark mode in v1 (tokens are structured so it can be added later; listed as a proposed addition).

---

## 9. Living style guide
Build a page **`/dev/design`** (returns 404 when `APP_ENV=production`) that shows every token, the type scale, all buttons, inputs, badges for every status, a sample table, KPI cards, the scan screen result bands, an empty state and a skeleton. Screenshot it at desktop and mobile for every phase report. Reviewers use it to catch drift.

---

# v2: simple (Phase 3b, owner decision 2026-10-08)

The owner found the "Warehouse Bold" screens too heavy (10 KPI cards, several dark; a long repetitive movement feed; codes and owner names wrapping in table cells; a long subtitle on every page). v2 keeps the same tokens file and the same status map, and changes how they are used. **Where v2 and sections 1 to 9 disagree, v2 wins.** The goal: calm, clean, obvious screens that a small-business owner understands at a glance, in the spirit of everyday Thai business software (FlowAccount).

## v2.1 Layout and colour
- **Surfaces:** a very light grey page (`--background`), white content cards with a 1px `--border`. No dark KPI cards, no dark sidebar.
- **Sidebar (desktop):** light. Items are 44px tall, icon + Thai label. The active item has a teal text and icon, a light teal background (`--info-soft`) and a 3px teal left bar, so it can be seen at a glance.
- **Colour roles:**
  - brand teal (`--info`) is identity and links;
  - amber (`--primary`) is **only the single primary action of a screen** (never a KPI, never a nav item, never a status);
  - status colours are green (OK), amber-soft (warning) and red (problem), always with an icon and a Thai word.
- **KPI cards:** white, one number, a small caption. A warning KPI turns its number red or amber, never its background.

## v2.2 Type and numbers
- Same fonts. Body line height 1.6, headings 1.3, comfortable row height (44px) in tables.
- Numbers are **right-aligned and tabular** (qty, money, percentages).
- **Codes (material codes, document numbers, location codes) are monospace and never wrap.** A cell that is too narrow truncates the code with an ellipsis and shows the full value in a tooltip (\`title\`).
- Owner (customer) names appear as a small chip, not as a column of long text.

## v2.3 Words
- No page subtitle that only describes the page. A short helper text stays only where a user could make a mistake (for example "การปรับยอดจะบันทึกเป็นรายการใหม่ แก้ย้อนหลังไม่ได้").

## v2.4 Navigation
- The staff menu has exactly **6 items**: สินค้า, รับสินค้า, เบิก/ขาย, โอนย้าย, สต็อกคงเหลือ, รายงาน. The dashboard is the logo/home link.
- Everything else (ปรับยอด, นำเข้าไฟล์, Serial, พิมพ์ QR, ตั้งค่า, ผู้ใช้, ลูกค้า, คลัง) is under one **"เพิ่มเติม"** menu; admin items appear only for admins.
- The header of every staff page has three actions: **สแกน**, **+ รับสินค้า**, **− เบิกสินค้า**. On a phone the same three plus **เมนู** are a bottom bar.
- Features can be switched off (lots, serials, receiving by invoice, the brand-owner portal): the menu items, fields, columns, KPI cards and report filters that need them disappear (see PLAN / phase 3b report).

## v2.5 Dashboard
- At most **4 KPI cards**: สินค้าในคลัง (EA), มูลค่าสต็อก, ยอดขายเดือนนี้, ต้องดำเนินการ (a count).
- One **"ต้องดำเนินการ"** list with a single action link per row (near-expiry and expired lots, low stock, receipts with differences, issues missing delivery info).
- A compact 30-day chart (in and out, and the sales line).
- Recent activity **grouped per document** (for example "GR-20261008-0004 · รับเข้า 3 รายการ · +96 EA"), 8 rows and a "ดูทั้งหมด" link.

## v2.6 Lists
- **Stock** defaults to one row per product (code and name, owner chip, total EA with the pack display, value, nearest BBD, a status chip); a row expands to its locations and lots. A toggle shows the detailed per-location view.
- **Products** look like a catalogue: thumbnail placeholder, name and code, stock in EA and packs, cost and price, status; search is always visible; the primary action is "+ เพิ่มสินค้า".

## v2.7 Forms
- One column on a phone, two on desktop; related fields grouped; optional fields collapsed under "เพิ่มเติม"; inline validation in Thai.

## v2.8 Accessibility
- Text contrast at least 4.5:1, visible focus rings (charcoal, 2px), touch targets at least 44px on scan screens.

---

# v2.1: Pinnacle theme (owner decision 2026-10-12)

The app takes the company **colours** (not the website's look): **deep teal** as the main colour, a **bronze/gold** accent used sparingly, near-black text on white, a full-height teal sidebar and pill buttons. The goal is the cleanest, most readable app: no decorative fonts and no decorations. v2.1 changes only how things look (tokens, component variants, fonts, CSS): no behaviour, route, data, label or test selector changes. **Where v2.1 and anything above disagree, v2.1 wins.** The product name stays **Pinnacle Express** and the logo is not touched (the logo teal `--brand` `#009999` is unchanged).

## v2.1.1 Colour tokens (`src/app/globals.css`)

| Token | Value | Use |
|---|---|---|
| `--primary` | `#0E7C7B` | the main action (primary button), links, active navigation, focus ring |
| `--primary-hover` | `#0A6463` | hover and pressed state of primary; also the text of a secondary button |
| `--primary-foreground` | `#FFFFFF` | text on teal |
| `--primary-soft` | `#E4F3F2` | teal tint: selected row, live-change flash, active nav background |
| `--secondary` / `--secondary-foreground` | `#FFFFFF` / `#0A6463` | secondary button: white fill, teal text, soft shadow |
| `--foreground` | `#1A1A1A` | text (near-black); headings are bold |
| `--background` | `#F5F6F6` | page surface (very light grey) |
| `--card` / `--popover` | `#FFFFFF` | cards, tables, dialogs, inputs |
| `--muted` / `--accent` | `#F1F3F3` | subtle fills, table header, hover |
| `--muted-foreground` | `#57595C` | secondary text |
| `--border` | `#DADEDF` | decorative hairlines (cards, table rows) |
| `--input` | `#80868C` | border of a control (input, select, checkbox): at least 3:1 on white and on the page |
| `--ring` | `#0E7C7B` | focus ring (2px) |
| `--bronze` | `#B8863B` | secondary accent: key numbers (large text only, 3:1), the current step of a timeline, highlights |
| `--bronze-strong` | `#8A6224` | bronze when it is small text (4.5:1) |
| `--bronze-soft` | `#F6EBD6` | bronze tint |
| `--info` family | `#0E7C7B` / `#FFFFFF` · soft `#E4F3F2` / `#0A5E5D` | neutral information; same teal as primary |
| `--warning` family | `#F2D100` / `#1A1A1A` · soft `#FFF8CC` / `#5E4500` | **the only amber/yellow in the app: a warning** (FEFO, low stock, near expiry). It is a clear yellow, so it is never confused with the bronze accent |
| `--success` family | unchanged `#3B6D11` · soft `#EAF3DE` / `#27500A` | OK |
| `--danger` family | unchanged `#A32D2D` · soft `#FCEBEB` / `#791F1F` | problem |
| `--charcoal` | `#3F4547` | neutral dark (neutral series, "packed" badge) |
| `--sidebar` family | `#0B4443` bar, `#E4F3F2` text, `#B0D5D3` muted, hover/active `#0F5A59`, active text `#FFFFFF`, `#D9AE63` indicator, `#1F6665` divider, `#FFFFFF` ring | the deep teal chrome: the desktop sidebar, the phone menu sheet, the portal top bar and the context bar of scan screens |
| `--nav` family | white, active `#E4F3F2` / `#0A6463`, border `#DADEDF` | the white phone bottom bar |
| `--chart-1…5` | `#3B6D11` in · `#A32D2D` out · `#3F4547` neutral · `#B8863B` highlight · `#0E7C7B` brand series | charts |

Rules:
- **Amber no longer means "the primary action".** The primary action is teal. Yellow (`--warning`) means warning only, and always comes with an icon and a Thai word.
- **Bronze is rare:** big KPI numbers, the highlight chip on dark bars, the current step of an order timeline. Never a button, never a status.
- Every text/background pair is checked by `tests/unit/contrast.test.ts`: 4.5:1 for text, 3:1 for large text and for the border of a control.

## v2.1.2 Shape and depth
- **Buttons are pills** (fully rounded). Primary = teal fill, white text. Secondary = white fill, teal text and a soft shadow. Ghost and destructive keep their meaning. Heights are unchanged (44px; 56px on scan screens; 44px for small buttons on a phone).
- Radius: badges 4px, inputs 8px, cards and dialogs 12px. Pills only for buttons and button-like choice chips.
- Depth stays flat (1px `--border`). The only shadows: dialogs, popovers and the secondary button.

## v2.1.3 Type
- **One font family.** Headings (h1 to h4), body text and labels all use **IBM Plex Sans Thai**; headings are semibold or bold (600/700). Codes stay **IBM Plex Mono**. (The first version of v2.1 used Kanit for headings and put a short orange underline under page titles; the owner dropped both on 2026-10-12: only the colours of the company are wanted. `@fontsource/kanit` and the `--accent-line` token are removed.)
- No decoration under or around titles.

## v2.1.4 Navigation
- **Desktop sidebar (changed 2026-10-12, owner request):** filled with the deep teal `--sidebar` (`#0B4443`) from top to bottom, including the "เพิ่มเติม" section and the empty space below.
  - Item text and icons: `--sidebar-foreground` (`#E4F3F2`). Hover: `--sidebar-accent` (`#0F5A59`).
  - Active item: `--sidebar-accent` background, white bold text (`--sidebar-accent-foreground`) and a **4px bronze bar on the left** (`--sidebar-primary` `#D9AE63`).
  - Dividers: `--sidebar-border`. Focus ring: white (`--sidebar-ring`).
  - The logo (mark + "Pinnacle Express") sits on a **white rounded tile** at the top, so the logo keeps its own colours (its teal and grey faces would vanish on dark teal; never recolour the logo).
- **Phone:** the bottom bar stays white: the active item has a teal icon and label, a `--primary-soft` background and a 3px teal bar on top. The "เมนู" sheet uses the same teal style as the desktop sidebar.
- Header quick actions (สแกน, รับสินค้า, เบิกสินค้า) are secondary pills.

## v2.1.5 Components
- **KPI card:** white card, big number in bronze (danger KPI: red), label and hint in `--muted-foreground`.
- **Badges:** the status map is unchanged (icon + Thai label + colour); the "in progress" tone is now teal, "warning" is the new yellow.
- **Inputs:** 8px radius, `--input` border (3:1), teal focus ring.
- **Tables:** unchanged structure; header `--muted`, hover `--muted`, selected `--primary-soft`.
- **Choice chips** (unit, tab and mode toggles): pills; the selected one is teal fill with white text.
- **Charts:** series colours are the `--chart-*` tokens (see the table).

---

# v2.2: portal UI (2026-10-19)

The customer portal was refined for readability (branch `portal-ui`). Same tokens and status map; these
shared pieces now carry the look, and new list screens should reuse them instead of one-off styles.

- **Heading:** a short greeting with the user's name, then "ภาพรวมสต็อกของ{ชื่อร้าน}"; the live status
  (`LiveStatus`) sits in a pill with a small dot (green live, grey connecting, yellow reconnecting, red
  failed). The dot is never the only signal: reconnecting and failed also show a Thai badge.
- **KPI cards** (`LiveKpiCard`): icon in a soft teal tile, label, big bronze number, one hint line,
  equal heights; a linked card opens the related tab or filter. **Deviation from v2.1:** the
  near-expiry card gets the soft yellow warning fill (`--warning-soft`, `--warning` border, a warning
  icon and a dark-yellow number) as soon as a lot needs checking: the owner asked for an amber card.
  Its hint says how many lots are already expired.
- **Section tabs** (`PortalTabs`): one segmented bar (white pill container, the current tab teal with
  white text), an icon per section and a count where it is free (products with stock). On a phone the
  bar scrolls sideways and never wraps.
- **Filter bar** (`FilterBar`, `SearchField`, `FilterField`, `ActiveFilters`): quick date ranges as a
  segmented control (`PresetLinks variant="segmented"`) with the secondary action (Excel) on the same
  row; then dates, other fields, the search box (icon + clear button) and the one primary button. On a
  phone the search box and the buttons stay visible and the other fields fold into "ตัวกรอง (n)".
  Filters in use are chips under the bar; a chip removes its filter.
- **Tables** (`ResponsiveTable`, `Th`): English field name with the Thai name under it, sticky header
  from 1024px, 48px+ rows with a soft hover, numbers right-aligned and tabular, codes mono. Below 768px
  every row is a card laid out by the row's own grid (no sideways scrolling for the main facts).
  Tracking numbers come with a copy button and a link to the carrier's page; activities are a neutral tag.
- **Timeline** (`Timeline`): one vertical timeline for orders and shipments: done teal with a check,
  current bronze ring, next grey outline, a problem red with a cross, a stopped step grey with a cross.
- **Empty and error states** (`EmptyState`): icon in a soft circle, a title, one line saying what to do,
  and an action ("ลองใหม่", "ดูสินค้าทั้งหมด"). Loading uses skeletons shaped like the screen.

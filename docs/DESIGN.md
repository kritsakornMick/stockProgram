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

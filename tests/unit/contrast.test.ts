import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { LIMITED_HTML } from "@/features/tracking/gate";

// Contrast of the Pinnacle theme tokens (docs/DESIGN.md v2.1; WCAG AA). The tokens are read from
// globals.css, so changing a colour there is checked here:
//   text           4.5:1
//   large text     3:1  (24px, or 18.66px bold, and up: headings and the big KPI numbers)
//   UI parts       3:1  (the border of a control, the focus ring, graphics such as chart lines)

const css = readFileSync(
  path.join(process.cwd(), "src", "app", "globals.css"),
  "utf8",
);
const rootStart = css.indexOf(":root {");
const root = css.slice(rootStart, css.indexOf("\n}", rootStart));

function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(root);
  if (!match?.[1]) throw new Error(`token --${name} is not a plain hex colour`);
  return match[1].toLowerCase();
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((index) =>
    parseInt(hex.slice(index, index + 2), 16),
  ) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => {
    const unit = value / 255;
    return unit <= 0.03928 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(foreground: string, background: string): number {
  const a = luminance(token(foreground));
  const b = luminance(token(background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function hue(name: string): number {
  const [r, g, b] = channels(token(name)).map((value) => value / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (delta === 0) return 0;
  const sector =
    max === r
      ? ((g - b) / delta) % 6
      : max === g
        ? (b - r) / delta + 2
        : (r - g) / delta + 4;
  return (sector * 60 + 360) % 360;
}

// [text token, background token]
const TEXT_PAIRS: [string, string][] = [
  // body text
  ["foreground", "background"],
  ["foreground", "card"],
  ["foreground", "muted"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["accent-foreground", "accent"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  // the teal primary: button text, links, active navigation
  ["primary-foreground", "primary"],
  ["primary-foreground", "primary-hover"],
  ["primary", "card"],
  ["primary", "background"],
  ["secondary-foreground", "secondary"],
  ["secondary-foreground", "background"],
  ["secondary-foreground", "primary-soft"],
  ["secondary-foreground", "muted"],
  ["info", "card"],
  ["info", "background"],
  ["nav-foreground", "nav"],
  ["nav-foreground", "nav-hover"],
  ["nav-active-foreground", "nav-active"],
  ["nav-active-foreground", "nav"],
  // status colours: solid and soft badges, messages
  ["success-foreground", "success"],
  ["danger-foreground", "danger"],
  ["warning-foreground", "warning"],
  ["info-foreground", "info"],
  ["success-soft-foreground", "success-soft"],
  ["danger-soft-foreground", "danger-soft"],
  ["warning-soft-foreground", "warning-soft"],
  ["info-soft-foreground", "info-soft"],
  ["success", "card"],
  ["danger", "card"],
  ["danger", "background"],
  ["charcoal", "muted"],
  // the bronze accent as small text must use the strong shade
  ["bronze-strong", "card"],
  ["bronze-strong", "bronze-soft"],
  ["foreground", "bronze-soft"],
  // the dark bars (portal top bar, scan context bar)
  ["sidebar-foreground", "sidebar"],
  ["sidebar-foreground", "sidebar-accent"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["sidebar-primary-foreground", "sidebar-primary"],
  // the desktop sidebar and the phone menu sheet: item text, hover, active item, role label
  ["sidebar-accent-foreground", "sidebar"],
  ["sidebar-muted", "sidebar"],
  ["sidebar-muted", "sidebar-accent"],
  // the logo tile: dark text on white
  ["card-foreground", "card"],
];

// Large text and graphics: 3:1
const LARGE_PAIRS: [string, string][] = [
  // headings
  ["foreground", "background"],
  ["primary", "background"],
  // the big KPI numbers sit on a white card
  ["bronze", "card"],
  ["danger", "card"],
  ["primary", "card"],
  // the orange title underline (decoration, kept visible on the page and on a card)
  ["accent-line", "background"],
  ["accent-line", "card"],
  // chart series on a white card
  ["chart-1", "card"],
  ["chart-2", "card"],
  ["chart-3", "card"],
  ["chart-4", "card"],
  ["chart-5", "card"],
  // the highlight chip on the dark bar
  ["sidebar-primary", "sidebar"],
];

// UI parts: 3:1
const UI_PAIRS: [string, string][] = [
  // the border of an input, a select, a checkbox
  ["input", "card"],
  ["input", "background"],
  ["input", "muted"],
  // the focus ring
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "nav-active"],
  ["ring", "primary-soft"],
  // the teal indicator of the active phone bottom bar item
  ["primary", "nav-active"],
  ["primary", "nav"],
  // the desktop sidebar: icons (same colour as the text), the bronze active bar, the white focus
  // ring, and the white logo tile against the teal
  ["sidebar-foreground", "sidebar"],
  ["sidebar-foreground", "sidebar-accent"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["sidebar-muted", "sidebar"],
  ["sidebar-primary", "sidebar"],
  ["sidebar-primary", "sidebar-accent"],
  ["sidebar-ring", "sidebar"],
  ["sidebar-ring", "sidebar-accent"],
  ["card", "sidebar"],
];

describe("Pinnacle colour tokens", () => {
  it.each(TEXT_PAIRS)(
    "text %s on %s has a contrast of at least 4.5:1",
    (foreground, background) => {
      expect(ratio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it.each(LARGE_PAIRS)(
    "large text or graphic %s on %s has a contrast of at least 3:1",
    (foreground, background) => {
      expect(ratio(foreground, background)).toBeGreaterThanOrEqual(3);
    },
  );

  it.each(UI_PAIRS)(
    "UI part %s on %s has a contrast of at least 3:1",
    (foreground, background) => {
      expect(ratio(foreground, background)).toBeGreaterThanOrEqual(3);
    },
  );

  it("the primary is the deep teal and the old amber is gone from the primary role", () => {
    expect(token("primary")).toBe("#0e7c7b");
    expect(token("primary-hover")).toBe("#0a6463");
    expect(token("primary-foreground")).toBe("#ffffff");
    expect(token("foreground")).toBe("#1a1a1a");
    expect(token("bronze")).toBe("#b8863b");
  });

  it("warning, bronze and the title underline stay distinct from each other", () => {
    const difference = (a: string, b: string) => {
      const gap = Math.abs(hue(a) - hue(b));
      return Math.min(gap, 360 - gap);
    };
    // the yellow warning is clearly lighter and a different hue than the bronze accent
    expect(difference("warning", "bronze")).toBeGreaterThanOrEqual(10);
    expect(luminance(token("warning"))).toBeGreaterThan(
      luminance(token("bronze")) * 2,
    );
    // the orange underline is not the warning yellow
    expect(difference("warning", "accent-line")).toBeGreaterThanOrEqual(15);
    // warning, success and danger keep three different hues
    expect(difference("warning", "success")).toBeGreaterThanOrEqual(30);
    expect(difference("warning", "danger")).toBeGreaterThanOrEqual(30);
  });
});

// The static page the proxy serves when the tracking lookup is rate limited carries a copy of the
// tokens it uses. It must not drift from globals.css, and its text must stay readable.
describe("tracking rate-limit page", () => {
  const copy = new Map(
    [...LIMITED_HTML.matchAll(/--([a-z-]+):(#[0-9a-fA-F]{6})/g)].map(
      (match) => [match[1] as string, (match[2] as string).toLowerCase()],
    ),
  );

  it.each([...copy.keys()])("--%s equals the token in globals.css", (name) => {
    expect(copy.get(name)).toBe(token(name));
  });

  it("has no hard-coded colour outside its variable block", () => {
    const styles = /<style>([\s\S]*?)<\/style>/.exec(LIMITED_HTML)?.[1] ?? "";
    const withoutVariables = styles.replace(/:root\{[^}]*\}/, "");
    expect(withoutVariables).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it("its note and its page text are readable", () => {
    expect(
      ratio("warning-soft-foreground", "warning-soft"),
    ).toBeGreaterThanOrEqual(4.5);
    expect(ratio("foreground", "card")).toBeGreaterThanOrEqual(4.5);
  });
});

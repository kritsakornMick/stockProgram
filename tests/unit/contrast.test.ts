import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Text contrast of the colour tokens (docs/phase-3b F9, WCAG AA: 4.5:1 for text, 3:1 for the focus
// ring). The tokens are read from globals.css, so changing a colour there is checked here.

const css = readFileSync(
  path.join(process.cwd(), "src", "app", "globals.css"),
  "utf8",
);
const root = css.slice(
  css.indexOf(":root {"),
  css.indexOf("}", css.indexOf(":root {")),
);

function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(root);
  if (!match?.[1]) throw new Error(`token --${name} is not a plain hex colour`);
  return match[1];
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [r, g, b] = channels as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(foreground: string, background: string): number {
  const a = luminance(token(foreground));
  const b = luminance(token(background));
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const TEXT_PAIRS: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "muted"],
  ["primary-foreground", "primary"],
  ["success-foreground", "success"],
  ["danger-foreground", "danger"],
  ["warning-foreground", "warning"],
  ["info-foreground", "info"],
  ["success-soft-foreground", "success-soft"],
  ["danger-soft-foreground", "danger-soft"],
  ["warning-soft-foreground", "warning-soft"],
  ["info-soft-foreground", "info-soft"],
  ["nav-foreground", "nav"],
  ["nav-foreground", "nav-hover"],
  ["nav-active-foreground", "nav-active"],
  // links and messages on a white card or on the page
  ["info", "card"],
  ["info", "background"],
  ["danger", "card"],
  ["danger", "background"],
  ["success", "card"],
  // the dark bar of the scan screens
  ["sidebar-foreground", "sidebar"],
];

describe("colour tokens", () => {
  it.each(TEXT_PAIRS)(
    "%s on %s has a contrast of at least 4.5:1",
    (foreground, background) => {
      expect(ratio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    },
  );

  it("the focus ring is visible on the page and on a card (3:1)", () => {
    expect(ratio("ring", "background")).toBeGreaterThanOrEqual(3);
    expect(ratio("ring", "card")).toBeGreaterThanOrEqual(3);
  });
});

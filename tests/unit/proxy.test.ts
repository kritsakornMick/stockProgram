import { describe, expect, it } from "vitest";

import { config } from "@/proxy";

// The matcher is a path pattern; anchoring it turns it into a plain regular expression we can test.
const matcher = new RegExp(`^${config.matcher[0]}$`);

describe("proxy matcher", () => {
  it("runs the proxy for pages", () => {
    expect(matcher.test("/")).toBe(true);
    expect(matcher.test("/products")).toBe(true);
  });

  it("runs the proxy for a route that merely ends in an image extension", () => {
    expect(matcher.test("/labels/print-svg")).toBe(true);
    expect(matcher.test("/reports/export-png")).toBe(true);
  });

  it("skips static files", () => {
    expect(matcher.test("/logo.svg")).toBe(false);
    expect(matcher.test("/brand/mark.png")).toBe(false);
    expect(matcher.test("/favicon.ico")).toBe(false);
    expect(matcher.test("/_next/static/chunks/app.js")).toBe(false);
  });
});

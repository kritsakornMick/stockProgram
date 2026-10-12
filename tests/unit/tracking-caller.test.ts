import { describe, expect, it } from "vitest";

import { callerHash, clientAddress } from "@/features/tracking/caller";

const headers = (values: Record<string, string>) => (name: string) =>
  values[name] ?? null;

describe("clientAddress", () => {
  it("uses the last entry of X-Forwarded-For (the one the proxy appended)", () => {
    expect(
      clientAddress(headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" })),
    ).toBe("203.0.113.9");
  });

  it("cannot be steered by a forged first entry", () => {
    const a = clientAddress(
      headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }),
    );
    const b = clientAddress(
      headers({ "x-forwarded-for": "2.2.2.2, 203.0.113.9" }),
    );
    expect(a).toBe(b);
  });

  it("falls back to X-Real-IP, then to a shared bucket", () => {
    expect(clientAddress(headers({ "x-real-ip": "198.51.100.4" }))).toBe(
      "198.51.100.4",
    );
    expect(clientAddress(headers({}))).toBe("unknown");
  });

  it("ignores values that are not addresses", () => {
    expect(clientAddress(headers({ "x-forwarded-for": "evil<script>" }))).toBe(
      "unknown",
    );
    expect(clientAddress(headers({ "x-real-ip": "x".repeat(100) }))).toBe(
      "unknown",
    );
  });

  it("accepts IPv6", () => {
    expect(clientAddress(headers({ "x-forwarded-for": "2001:db8::1" }))).toBe(
      "2001:db8::1",
    );
  });
});

describe("callerHash", () => {
  const secret = "a".repeat(64);

  it("is 64 hex characters and never holds the address", () => {
    const hash = callerHash("203.0.113.9", secret);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain("203");
  });

  it("is stable for one visitor and different for another", () => {
    expect(callerHash("203.0.113.9", secret)).toBe(
      callerHash("203.0.113.9", secret),
    );
    expect(callerHash("203.0.113.9", secret)).not.toBe(
      callerHash("203.0.113.10", secret),
    );
  });

  it("depends on the secret", () => {
    expect(callerHash("203.0.113.9", secret)).not.toBe(
      callerHash("203.0.113.9", "b".repeat(64)),
    );
  });
});

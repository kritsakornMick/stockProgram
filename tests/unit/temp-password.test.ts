import { describe, expect, it } from "vitest";

import {
  TEMP_PASSWORD_CHARSET,
  TEMP_PASSWORD_LENGTH,
  generateTempPassword,
} from "@/lib/temp-password";

describe("generateTempPassword", () => {
  it("is 16 characters long by default", () => {
    expect(generateTempPassword()).toHaveLength(TEMP_PASSWORD_LENGTH);
    expect(TEMP_PASSWORD_LENGTH).toBe(16);
  });

  it("uses only the allowed charset and no confusing characters", () => {
    for (let i = 0; i < 200; i++) {
      const password = generateTempPassword();
      for (const char of password) {
        expect(TEMP_PASSWORD_CHARSET).toContain(char);
      }
      expect(password).not.toMatch(/[0OIl1]/);
    }
  });

  it("always has an upper-case letter, a lower-case letter, a digit and a symbol", () => {
    for (let i = 0; i < 200; i++) {
      const password = generateTempPassword();
      expect(password).toMatch(/[A-Z]/);
      expect(password).toMatch(/[a-z]/);
      expect(password).toMatch(/[0-9]/);
      expect(password).toMatch(/[!@#$%&*?]/);
    }
  });

  it("does not repeat", () => {
    const seen = new Set(
      Array.from({ length: 500 }, () => generateTempPassword()),
    );
    expect(seen.size).toBe(500);
  });

  it("refuses a dangerously short length", () => {
    expect(() => generateTempPassword(4)).toThrow();
  });
});

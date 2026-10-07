import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ERROR_MESSAGES,
  actionError,
  toActionError,
  type ErrorCode,
} from "@/lib/errors";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ERROR_MESSAGES", () => {
  it("has a non-empty Thai message for every code", () => {
    for (const [code, message] of Object.entries(ERROR_MESSAGES)) {
      expect(message, code).toMatch(/[฀-๿]/);
    }
  });
});

describe("toActionError", () => {
  const knownCodes: ErrorCode[] = [
    "FORBIDDEN",
    "IDEMPOTENCY_CONFLICT",
    "IMMUTABLE_RECORD",
    "NOT_FOUND",
    "CUSTOMER_LOCKED",
    "SERIAL_MODE_LOCKED",
    "CUSTOMER_INACTIVE",
    "LOCATION_PROTECTED",
    "LAST_ADMIN",
  ];

  it.each(knownCodes)(
    "maps a PostgREST error with message %s to its Thai message",
    (code) => {
      const postgrestError = {
        message: code,
        code: "P0001",
        details: "ctx",
        hint: null,
      };
      expect(toActionError(postgrestError)).toEqual({
        code,
        message: ERROR_MESSAGES[code],
      });
    },
  );

  it.each([
    "VALIDATION_FAILED",
    "DUPLICATE_SKU_IN_FILE",
    "SKU_EXISTS",
  ] as const)(
    "keeps the database detail for %s so the UI can show row numbers and SKUs",
    (code) => {
      expect(
        toActionError({ message: code, code: "P0001", details: "row 3: sku" }),
      ).toEqual({ code, message: ERROR_MESSAGES[code], detail: "row 3: sku" });
    },
  );

  it("drops the database detail for other codes", () => {
    expect(
      toActionError({ message: "FORBIDDEN", details: "staff only" }),
    ).toEqual(actionError("FORBIDDEN"));
  });

  it("maps a node-postgres style Error whose message is a known code", () => {
    expect(toActionError(new Error("FORBIDDEN"))).toEqual(
      actionError("FORBIDDEN"),
    );
  });

  it.each(["40P01", "40001"])(
    "maps SQLSTATE %s (deadlock / serialization failure) to a retry message",
    (code) => {
      expect(toActionError({ message: "deadlock detected", code })).toEqual(
        actionError("DEADLOCK_RETRY"),
      );
    },
  );

  it("returns UNKNOWN with the generic Thai message for an unrecognised database error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      toActionError({ message: "relation does not exist", code: "42P01" }),
    ).toEqual({
      code: "UNKNOWN",
      message: "เกิดข้อผิดพลาด กรุณาลองใหม่",
    });
  });

  it("returns UNKNOWN for non-object inputs and objects without a message", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const input of [
      null,
      undefined,
      "FORBIDDEN",
      42,
      {},
      { message: 7 },
    ]) {
      expect(toActionError(input).code).toBe("UNKNOWN");
    }
  });

  it("does not treat inherited object properties as error codes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(toActionError({ message: "constructor" }).code).toBe("UNKNOWN");
    expect(toActionError({ message: "toString" }).code).toBe("UNKNOWN");
  });

  it("does not return the raw database message to the caller", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const result = toActionError({
      message: 'duplicate key value violates unique constraint "x"',
    });
    expect(result.message).not.toContain("duplicate");
  });

  it("logs unknown errors once, with message and code but never details or hints", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    toActionError({
      message: "something broke",
      code: "XX000",
      details: "Key (email)=(somchai@example.com) already exists.",
      hint: "secret hint",
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const logged = String(spy.mock.calls[0]?.[0]);
    expect(logged).toContain("something broke");
    expect(logged).toContain("XX000");
    expect(logged).not.toContain("somchai@example.com");
    expect(logged).not.toContain("secret hint");
  });

  it("does not log when the error maps to a known code", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    toActionError({ message: "NOT_FOUND" });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("toActionError for constraint violations", () => {
  it("maps a unique violation to DUPLICATE_CODE without logging", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      toActionError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "x"',
      }),
    ).toEqual(actionError("DUPLICATE_CODE"));
    expect(spy).not.toHaveBeenCalled();
  });

  it("maps a check violation to VALIDATION_FAILED", () => {
    expect(toActionError({ code: "23514", message: "check" }).code).toBe(
      "VALIDATION_FAILED",
    );
  });
});

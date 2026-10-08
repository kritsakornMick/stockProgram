import { describe, expect, it } from "vitest";

import { isFormBusy, type FieldFacts } from "@/lib/realtime/form-idle";

const field = (overrides: Partial<FieldFacts>): FieldFacts => ({
  editable: true,
  focused: false,
  touched: false,
  value: "",
  ...overrides,
});

describe("isFormBusy (a live refresh must not eat what the user is typing)", () => {
  it("is idle with no fields", () => {
    expect(isFormBusy([])).toBe(false);
  });

  it("is busy while a field the user typed into holds text", () => {
    expect(isFormBusy([field({ touched: true, value: "12" })])).toBe(true);
  });

  it("is busy while a focused field holds text, even if it was prefilled", () => {
    expect(isFormBusy([field({ focused: true, value: "1" })])).toBe(true);
  });

  it("is idle again once the field is cleared (saved) or the form was submitted", () => {
    expect(isFormBusy([field({ touched: true, value: "" })])).toBe(false);
    expect(isFormBusy([field({ touched: true, value: "   " })])).toBe(false);
    // the form was submitted: touched is forgotten, the field is not focused any more
    expect(isFormBusy([field({ touched: false, value: "12" })])).toBe(false);
  });

  it("an empty focused field (the scan box waiting for a scan) does not block", () => {
    expect(isFormBusy([field({ focused: true, value: "" })])).toBe(false);
  });

  it("a prefilled value the user never touched or focused does not block", () => {
    expect(isFormBusy([field({ value: "30" })])).toBe(false);
  });

  it("read-only and disabled fields never block", () => {
    expect(
      isFormBusy([field({ editable: false, touched: true, value: "x" })]),
    ).toBe(false);
  });

  it("is busy if any one of several fields is busy", () => {
    expect(
      isFormBusy([field({ value: "a" }), field({ touched: true, value: "b" })]),
    ).toBe(true);
  });
});

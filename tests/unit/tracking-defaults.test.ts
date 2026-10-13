import { describe, expect, it } from "vitest";

import {
  explicitTrackingValues,
  initialTrackingState,
  resolveTrackingDefaults,
  setTrackingFlag,
  type CustomerTrackingDefaults,
} from "@/features/products/tracking-defaults";

const customer = (
  lots: boolean,
  expiry: boolean,
  serial: boolean | null,
): CustomerTrackingDefaults => ({
  defaultTrackLots: lots,
  defaultTrackExpiry: expiry,
  defaultTrackSerial: serial,
});

describe("resolveTrackingDefaults (mirrors private.apply_product_defaults)", () => {
  // customer lots, expiry, serial, app setting -> expected lots, expiry, serial
  const cases: [boolean, boolean, boolean | null, boolean, boolean[]][] = [
    [false, false, false, true, [false, false, false]],
    [false, false, false, false, [false, false, false]],
    [false, false, true, false, [false, false, true]],
    [false, false, null, true, [false, false, true]],
    [false, false, null, false, [false, false, false]],
    [true, false, null, true, [true, false, true]],
    [true, true, null, true, [true, true, true]],
    [true, true, null, false, [true, true, false]],
    [true, true, false, true, [true, true, false]],
    [true, false, true, false, [true, false, true]],
  ];
  it.each(cases)(
    "customer lots=%s expiry=%s serial=%s, app setting %s",
    (lots, expiry, serial, setting, expected) => {
      const result = resolveTrackingDefaults(
        customer(lots, expiry, serial),
        setting,
      );
      expect([result.lots, result.expiry, result.serial]).toEqual(expected);
    },
  );

  it("customer value wins over the app setting; the app setting only fills a null", () => {
    expect(
      resolveTrackingDefaults(customer(false, false, false), true).serial,
    ).toBe(false);
    expect(
      resolveTrackingDefaults(customer(false, false, null), true).serial,
    ).toBe(true);
  });

  it("expiry needs lots", () => {
    expect(
      resolveTrackingDefaults(customer(false, true, null), true).expiry,
    ).toBe(false);
  });

  it("with no customer chosen yet only the app setting applies to serial", () => {
    expect(resolveTrackingDefaults(null, true)).toEqual({
      lots: false,
      expiry: false,
      serial: true,
    });
    expect(resolveTrackingDefaults(null, false).serial).toBe(false);
  });

  it("a switched-off feature turns its flags off, as the database does", () => {
    const all = customer(true, true, true);
    expect(
      resolveTrackingDefaults(all, true, { lots: false, serials: true }),
    ).toEqual({
      lots: false,
      expiry: false,
      serial: true,
    });
    expect(
      resolveTrackingDefaults(all, true, { lots: true, serials: false }).serial,
    ).toBe(false);
  });
});

describe("explicitTrackingValues", () => {
  const trial = customer(false, false, false);
  const nesle = customer(true, true, null);

  it("sends nothing when the user changed no box (the database defaults apply)", () => {
    expect(explicitTrackingValues(initialTrackingState(trial, true))).toEqual(
      {},
    );
    expect(explicitTrackingValues(initialTrackingState(nesle, true))).toEqual(
      {},
    );
    expect(explicitTrackingValues(initialTrackingState(null, true))).toEqual(
      {},
    );
  });

  it("sends only the boxes that were changed", () => {
    const state = setTrackingFlag(
      initialTrackingState(trial, true),
      "serial",
      true,
    );
    expect(explicitTrackingValues(state)).toEqual({ trackSerial: "yes" });
    const off = setTrackingFlag(
      initialTrackingState(nesle, true),
      "serial",
      false,
    );
    expect(explicitTrackingValues(off)).toEqual({ trackSerial: "no" });
  });

  it("changing a box and changing it back still counts as a choice", () => {
    let state = setTrackingFlag(
      initialTrackingState(trial, true),
      "serial",
      true,
    );
    state = setTrackingFlag(state, "serial", false);
    expect(explicitTrackingValues(state)).toEqual({ trackSerial: "no" });
  });

  it("switching lots off clears expiry; the database derives expiry from lots", () => {
    const state = setTrackingFlag(
      initialTrackingState(nesle, true),
      "lots",
      false,
    );
    expect(state.flags).toEqual({ lots: false, expiry: false, serial: true });
    expect(explicitTrackingValues(state)).toEqual({ trackLots: "no" });
  });

  it("switching expiry on also switches lots on and sends both", () => {
    const state = setTrackingFlag(
      initialTrackingState(trial, false),
      "expiry",
      true,
    );
    expect(state.flags).toEqual({ lots: true, expiry: true, serial: false });
    expect(explicitTrackingValues(state)).toEqual({
      trackLots: "yes",
      trackExpiry: "yes",
    });
  });

  it("an expiry the user set and then lots turned off is sent as off", () => {
    let state = setTrackingFlag(
      initialTrackingState(trial, false),
      "expiry",
      true,
    );
    state = setTrackingFlag(state, "lots", false);
    expect(explicitTrackingValues(state)).toEqual({
      trackLots: "no",
      trackExpiry: "no",
    });
  });

  it("picking another customer shows that customer's defaults and forgets earlier changes", () => {
    let state = setTrackingFlag(
      initialTrackingState(trial, true),
      "serial",
      true,
    );
    state = initialTrackingState(nesle, true);
    expect(state.flags).toEqual({ lots: true, expiry: true, serial: true });
    expect(explicitTrackingValues(state)).toEqual({});
  });
});

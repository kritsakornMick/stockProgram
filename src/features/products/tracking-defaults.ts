// What a new product's tracking boxes show, and what the form sends. It mirrors the database
// trigger private.apply_product_defaults (customer default first, then the app setting for
// serials) so the form shows what the database will do. A box the user did not touch is NOT sent:
// the database fills it, which stays the single source of truth.

export type CustomerTrackingDefaults = {
  defaultTrackLots: boolean;
  defaultTrackExpiry: boolean;
  // null = use the app setting serial_default_new_products
  defaultTrackSerial: boolean | null;
};

export type TrackingFlags = { lots: boolean; expiry: boolean; serial: boolean };

type Field = keyof TrackingFlags;

export type TrackingState = {
  flags: TrackingFlags;
  touched: TrackingFlags;
};

export type FeatureGate = { lots: boolean; serials: boolean };

const NOTHING_TOUCHED: TrackingFlags = {
  lots: false,
  expiry: false,
  serial: false,
};

export function resolveTrackingDefaults(
  customer: CustomerTrackingDefaults | null,
  serialSetting: boolean,
  gate: FeatureGate = { lots: true, serials: true },
): TrackingFlags {
  const lots = gate.lots && (customer?.defaultTrackLots ?? false);
  const expiry = lots && (customer?.defaultTrackExpiry ?? false);
  const serial =
    gate.serials && (customer?.defaultTrackSerial ?? serialSetting);
  return { lots, expiry, serial };
}

// The boxes right after a customer is chosen (or changed): the customer's defaults, nothing touched.
export function initialTrackingState(
  customer: CustomerTrackingDefaults | null,
  serialSetting: boolean,
  gate?: FeatureGate,
): TrackingState {
  return {
    flags: resolveTrackingDefaults(customer, serialSetting, gate),
    touched: { ...NOTHING_TOUCHED },
  };
}

export function setTrackingFlag(
  state: TrackingState,
  field: Field,
  checked: boolean,
): TrackingState {
  const flags = { ...state.flags, [field]: checked };
  const touched = { ...state.touched, [field]: true };
  // Expiry dates belong to lots: no lots, no expiry; expiry on needs lots on.
  if (field === "lots" && !checked && flags.expiry) {
    flags.expiry = false;
    touched.expiry = state.touched.expiry;
  }
  if (field === "expiry" && checked && !flags.lots) {
    flags.lots = true;
    touched.lots = true;
  }
  return { flags, touched };
}

export type ExplicitTracking = {
  trackLots?: "yes" | "no";
  trackExpiry?: "yes" | "no";
  trackSerial?: "yes" | "no";
};

// Only the boxes the user changed. An empty result means "use the defaults".
export function explicitTrackingValues(state: TrackingState): ExplicitTracking {
  const yesNo = (value: boolean) => (value ? "yes" : "no");
  return {
    ...(state.touched.lots ? { trackLots: yesNo(state.flags.lots) } : {}),
    ...(state.touched.expiry ? { trackExpiry: yesNo(state.flags.expiry) } : {}),
    ...(state.touched.serial ? { trackSerial: yesNo(state.flags.serial) } : {}),
  };
}

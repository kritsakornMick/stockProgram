import type { CarrierCode } from "@/lib/carriers";

// What a carrier API can tell us about a parcel, in OUR vocabulary. A provider translates the
// carrier's own statuses to these codes (docs/carrier-integration.md has the table). The database
// (ingest_carrier_events) only accepts these codes from a carrier; "created" and "cancelled" are
// ours alone.
export const CARRIER_EVENT_CODES = [
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "returned",
  "exception",
  "note",
] as const;

export type CarrierEventCode = (typeof CARRIER_EVENT_CODES)[number];

export type CarrierEvent = {
  trackingNo: string;
  // ISO 8601 with a time zone, as the carrier reports it.
  occurredAt: string;
  code: CarrierEventCode;
  // Text shown to staff and customers (Thai or English).
  message: string;
  location?: string;
  // The carrier's own payload for this event. Kept for staff only; customers never see it.
  raw: unknown;
};

export type CreateShipmentInput = {
  issueNo: string;
  recipient: {
    name: string;
    phone: string | null;
    address: string;
    postcode: string | null;
  };
  // Parcel weight in grams when the carrier needs it.
  weightGrams?: number;
};

// One carrier. A carrier without a booking API only has track(); a provider that only books has a
// track() that returns []. Nothing in the app calls createShipment yet (stage A reads the labels
// from the counter program).
export interface CarrierProvider {
  // The same code as src/lib/carriers.ts and outbound_issues.carrier.
  code: CarrierCode;
  label: string;
  createShipment?(
    input: CreateShipmentInput,
  ): Promise<{ trackingNo: string; labelUrl?: string }>;
  // The events of these tracking numbers (at most `maxBatch`). Events the app already has are
  // harmless: the database stores each event once.
  track(trackingNos: string[]): Promise<CarrierEvent[]>;
  // How many numbers one track() call takes. Default 50.
  maxBatch?: number;
}

export type ProviderRegistry = {
  register(provider: CarrierProvider): void;
  list(): CarrierProvider[];
  clear(): void;
};

export function createProviderRegistry(): ProviderRegistry {
  const providers = new Map<string, CarrierProvider>();
  return {
    register(provider) {
      providers.set(provider.code, provider);
    },
    list() {
      return [...providers.values()];
    },
    clear() {
      providers.clear();
    },
  };
}

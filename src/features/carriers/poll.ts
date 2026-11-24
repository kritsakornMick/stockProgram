import { toIngestEvent, type IngestEvent } from "@/features/carriers/events";
import type { CarrierProvider } from "@/features/carriers/providers/types";

// One polling round (POST /api/carriers/poll): for every registered provider, take the parcels of
// that carrier that are still on the way, ask the carrier about them, and hand the events to the
// database. The database function stores each event once and moves the status forward only, so a
// round can be repeated or overlap with another without harm. The two I/O steps are injected: the
// route uses the secret-key client, the unit tests use plain functions.

export type PollDeps = {
  providers: readonly CarrierProvider[];
  // Tracking numbers of the shipped (not final) shipments of one carrier.
  loadShipped: (carrier: string) => Promise<string[]>;
  // ingest_carrier_events; returns its counts.
  ingest: (events: IngestEvent[]) => Promise<Record<string, number>>;
};

export type PollSummary =
  | { providers: 0 }
  | {
      providers: number;
      polled: number;
      events: number;
      ingested: Record<string, number>;
      failed: string[];
    };

const DEFAULT_BATCH = 50;
const INGEST_BATCH = 1000;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export async function pollCarriers(deps: PollDeps): Promise<PollSummary> {
  if (deps.providers.length === 0) return { providers: 0 };

  let polled = 0;
  let events = 0;
  const ingested: Record<string, number> = {};
  const failed: string[] = [];

  for (const provider of deps.providers) {
    try {
      const trackingNos = await deps.loadShipped(provider.code);
      const collected: IngestEvent[] = [];
      for (const batch of chunks(
        trackingNos,
        provider.maxBatch ?? DEFAULT_BATCH,
      )) {
        const found = await provider.track(batch);
        polled += batch.length;
        for (const event of found) {
          collected.push(toIngestEvent(provider.code, event));
        }
      }
      events += collected.length;
      for (const batch of chunks(collected, INGEST_BATCH)) {
        const counts = await deps.ingest(batch);
        for (const [key, value] of Object.entries(counts)) {
          ingested[key] = (ingested[key] ?? 0) + value;
        }
      }
    } catch {
      // One carrier being down must not stop the others. The error text is not returned: it may
      // hold a URL or a key of the carrier.
      failed.push(provider.code);
    }
  }
  return { providers: deps.providers.length, polled, events, ingested, failed };
}

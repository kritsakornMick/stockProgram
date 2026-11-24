import type {
  CarrierEvent,
  CarrierProvider,
} from "@/features/carriers/providers/types";
import type { CarrierCode } from "@/lib/carriers";

// A provider for tests only: it answers with the events it was given for each number, and
// remembers what it was asked. Never registered in the real registry.
export function createFakeProvider(
  events: readonly CarrierEvent[],
  code: CarrierCode = "FLASH",
): CarrierProvider & { calls: string[][] } {
  const calls: string[][] = [];
  return {
    code,
    label: "Fake carrier",
    maxBatch: 2,
    calls,
    track(trackingNos) {
      calls.push([...trackingNos]);
      return Promise.resolve(
        events.filter((event) => trackingNos.includes(event.trackingNo)),
      );
    },
  };
}

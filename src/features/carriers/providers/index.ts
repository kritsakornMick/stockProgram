import { createProviderRegistry } from "@/features/carriers/providers/types";

// The providers the polling route asks. EMPTY on purpose: there is no carrier API yet. A real
// provider is added with one line here (docs/carrier-integration.md); tests use their own registry
// and the fake provider in ./fake.ts, which is never registered here.
export const carrierProviders = createProviderRegistry();

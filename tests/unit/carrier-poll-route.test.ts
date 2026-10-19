import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeProvider } from "@/features/carriers/providers/fake";
import { carrierProviders as registry } from "@/features/carriers/providers";

const mocks = vi.hoisted(() => ({
  secret: undefined as string | undefined,
  rpc: vi.fn(),
  shipped: ["TH1", "TH2"] as string[],
}));

vi.mock("@/lib/env.server", () => ({
  serverEnv: {
    get CRON_SECRET() {
      return mocks.secret;
    },
  },
}));

vi.mock("@/features/carriers/providers", async () => {
  const { createProviderRegistry } =
    await import("@/features/carriers/providers/types");
  return { carrierProviders: createProviderRegistry() };
});

// A tiny stand-in for the secret-key client: the shipped parcels of the carrier, and the rpc.
vi.mock("@/lib/db/server", () => {
  const query = {
    select: () => query,
    eq: () => query,
    not: () => query,
    order: () => query,
    limit: () =>
      Promise.resolve({
        data: mocks.shipped.map((no) => ({ carrier_tracking_no: no })),
        error: null,
      }),
  };
  return {
    createAdminDb: () => ({ from: () => query, rpc: mocks.rpc }),
  };
});

import { POST } from "@/app/api/carriers/poll/route";

const SECRET = "0123456789abcdef0123456789abcdef";

function call(token?: string): Promise<Response> {
  return POST(
    new Request("http://localhost/api/carriers/poll", {
      method: "POST",
      headers: token === undefined ? {} : { authorization: token },
    }),
  );
}

beforeEach(() => {
  mocks.secret = SECRET;
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({
    data: { inserted: 1, delivered: 1 },
    error: null,
  });
  registry.clear();
});

describe("POST /api/carriers/poll", () => {
  it("is a 404 while CRON_SECRET is not set, even with a token", async () => {
    mocks.secret = undefined;
    expect((await call(`Bearer ${SECRET}`)).status).toBe(404);
    expect((await call()).status).toBe(404);
  });

  it("is a 401 without a token, with a wrong token and with the wrong scheme", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer nope")).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    expect((await call(SECRET)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("does nothing with no providers", async () => {
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ providers: 0 });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("sends the events of a registered provider to ingest_carrier_events", async () => {
    registry.register(
      createFakeProvider([
        {
          trackingNo: "TH1",
          occurredAt: "2026-10-20T03:00:00Z",
          code: "delivered",
          message: "Delivered",
          raw: { id: 7 },
        },
      ]),
    );
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      providers: 1,
      polled: 2,
      events: 1,
      ingested: { inserted: 1, delivered: 1 },
      failed: [],
    });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("ingest_carrier_events", {
      p_events: [
        {
          carrier: "FLASH",
          tracking_no: "TH1",
          occurred_at: "2026-10-20T03:00:00Z",
          code: "delivered",
          message: "Delivered",
          raw: { id: 7 },
        },
      ],
    });
  });
});

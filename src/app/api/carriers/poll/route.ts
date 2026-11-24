import { timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import { z } from "zod";

import { pollCarriers } from "@/features/carriers/poll";
import { carrierProviders } from "@/features/carriers/providers";
import { createAdminDb } from "@/lib/db/server";
import { serverEnv } from "@/lib/env.server";
import { logger } from "@/lib/logger";

// Polls the carrier APIs for tracking events. Called by a scheduler with
// `Authorization: Bearer <CRON_SECRET>`. Without CRON_SECRET the route does not exist (404). With
// no provider registered it does nothing and answers { providers: 0 }.

function sameSecret(given: string | null, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(given ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const countsSchema = z.record(z.string(), z.number());

export async function POST(request: Request) {
  const secret = serverEnv.CRON_SECRET;
  if (!secret) return new NextResponse(null, { status: 404 });
  if (!sameSecret(request.headers.get("authorization"), secret)) {
    return new NextResponse(null, { status: 401 });
  }

  // Secret-key client: a scheduled job has no signed-in user, and ingest_carrier_events is
  // executable by the service role only. It reads the shipped parcels of one carrier and writes
  // the events the carrier reported.
  const db = createAdminDb();
  const summary = await pollCarriers({
    providers: carrierProviders.list(),
    loadShipped: async (carrier) => {
      const { data, error } = await db
        .from("outbound_issues")
        .select("carrier_tracking_no")
        .eq("carrier", carrier)
        .eq("delivery_status", "shipped")
        .not("carrier_tracking_no", "is", null)
        .not("recipient_name", "is", null)
        .order("created_at")
        .limit(2000);
      if (error) throw new Error("load shipped parcels failed");
      return data.flatMap((row) =>
        row.carrier_tracking_no ? [row.carrier_tracking_no] : [],
      );
    },
    ingest: async (events) => {
      const { data, error } = await db.rpc("ingest_carrier_events", {
        p_events: events as never,
      });
      if (error) throw new Error("ingest failed");
      const parsed = countsSchema.safeParse(data);
      return parsed.success ? parsed.data : {};
    },
  });
  if ("failed" in summary && summary.failed.length > 0) {
    logger.warn("carriers.poll_failed", { carriers: summary.failed.join(",") });
  }
  return NextResponse.json(summary);
}

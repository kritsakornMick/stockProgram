import type { ReactNode } from "react";

import { listCustomerOptions } from "@/features/customers/queries";
import { PresetLinks } from "@/features/stock/components/preset-links";
import { ReportFilterForm } from "@/features/stock/components/report-filter-form";
import { daysBetween, resolvePreset } from "@/lib/report-dates";
import { dateParam, uuidParam, type RawParams } from "@/lib/search-params";

// The filters shared by the three order reports (orders, SLA, returns): an optional customer and a
// date range, this month by default. The range is checked here (at most 366 days) and again by the
// database functions.
export async function loadOrderReportFilters(
  params: RawParams,
  basePath: string,
): Promise<{
  from: string;
  to: string;
  customerId: string;
  valid: boolean;
  controls: ReactNode;
  query: URLSearchParams;
}> {
  const defaults = resolvePreset("this-month");
  const from = dateParam(params.from, defaults.from);
  const to = dateParam(params.to, defaults.to);
  const customers = await listCustomerOptions({ activeOnly: false });
  const requested = uuidParam(params.customer);
  const customerId = customers.some((c) => c.id === requested) ? requested : "";
  const range = daysBetween(from, to);
  const query = new URLSearchParams({ from, to });
  if (customerId) query.set("customer", customerId);
  return {
    from,
    to,
    customerId,
    valid: range !== null && range >= 0 && range <= 365,
    query,
    controls: (
      <>
        <PresetLinks
          basePath={basePath}
          params={customerId ? { customer: customerId } : {}}
          from={from}
          to={to}
          now={new Date()}
        />
        <ReportFilterForm
          action={basePath}
          customers={customers}
          customerId={customerId}
          allowAllCustomers
          range={{ from, to }}
        />
      </>
    ),
  };
}

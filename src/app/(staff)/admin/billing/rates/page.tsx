import { CoinsIcon, SearchIcon } from "lucide-react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";

import { EmptyState } from "@/components/empty-state";
import { NativeSelect } from "@/components/form-controls";
import { BILLING_HUB_TABS, HubTabs } from "@/components/hub-tabs";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { RateCardForm } from "@/features/billing/components/rate-card-form";
import { loadRateCards } from "@/features/billing/queries";
import { listCustomerOptions } from "@/features/customers/queries";
import { ACTIVITIES } from "@/lib/billing";
import { formatDate } from "@/lib/dates";
import { formatUnitCost } from "@/lib/money";
import { bangkokDateString } from "@/lib/report-dates";
import { uuidParam, type RawParams } from "@/lib/search-params";

export const metadata: Metadata = {
  title: "อัตราค่าบริการ · Pinnacle Express",
};

async function Rates({ params }: { params: RawParams }) {
  await connection();
  const customers = await listCustomerOptions({ activeOnly: false });
  const requested = uuidParam(params.customer);
  const customer =
    customers.find((item) => item.id === requested) ?? customers[0];
  if (!customer) {
    return <EmptyState icon={CoinsIcon} title="ยังไม่มีเจ้าของสินค้า" />;
  }
  const cards = await loadRateCards(customer.id);
  if (cards === null) {
    return (
      <EmptyState
        icon={CoinsIcon}
        title="โหลดอัตราค่าบริการไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"
      />
    );
  }
  const current = cards[0];

  return (
    <div className="flex flex-col gap-6">
      <form
        method="get"
        action="/admin/billing/rates"
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1.5 text-base font-semibold">
          ร้านค้า
          <NativeSelect
            name="customer"
            defaultValue={customer.id}
            className="w-72"
            data-testid="rates-customer"
          >
            {customers.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} · {item.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <Button type="submit" variant="secondary">
          <SearchIcon aria-hidden="true" />
          แสดง
        </Button>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-xl font-semibold">
          ประวัติอัตราของ {customer.code}
        </h2>
        {cards.length === 0 ? (
          <EmptyState icon={CoinsIcon} title="ยังไม่มีอัตราค่าบริการ" />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table
              className="w-full min-w-[48rem] text-left text-[14px]"
              data-testid="rate-history"
            >
              <caption className="sr-only">ประวัติอัตราค่าบริการ</caption>
              <thead>
                <tr className="bg-muted text-[13px] font-semibold">
                  <th scope="col" className="px-3 py-2.5">
                    ใช้ตั้งแต่
                  </th>
                  {ACTIVITIES.map((activity) => (
                    <th
                      key={activity.key}
                      scope="col"
                      className="px-3 py-2.5 text-right"
                    >
                      {activity.label}
                    </th>
                  ))}
                  <th scope="col" className="px-3 py-2.5">
                    หมายเหตุ
                  </th>
                </tr>
              </thead>
              <tbody>
                {cards.map((card) => (
                  <tr
                    key={card.id}
                    className="border-t border-border"
                    data-testid="rate-card-row"
                    data-sample={card.isSample ? "true" : undefined}
                  >
                    <td className="px-3 py-2.5 font-semibold">
                      {formatDate(card.effectiveFrom)}
                      {card.isSample ? (
                        <span className="ml-2 rounded-sm bg-warning-soft px-1.5 py-0.5 text-[12px] font-semibold text-warning-soft-foreground">
                          ตัวอย่าง
                        </span>
                      ) : null}
                    </td>
                    {ACTIVITIES.map((activity) => (
                      <td
                        key={activity.key}
                        className="px-3 py-2.5 text-right tabular-nums"
                      >
                        {card.rates[activity.key] === undefined
                          ? "ไม่คิด"
                          : formatUnitCost(card.rates[activity.key])}
                      </td>
                    ))}
                    <td className="px-3 py-2.5">{card.note ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {current?.isSample ? (
          <p
            className="rounded-md bg-warning-soft p-3 text-base text-warning-soft-foreground"
            data-testid="rates-sample-note"
          >
            อัตราตอนนี้เป็นตัวอย่าง ยังไม่ใช่อัตราจริง
            ใส่อัตราจริงด้านล่างแล้วบันทึก
          </p>
        ) : null}
      </section>

      <RateCardForm
        key={`${customer.id}:${current?.id ?? ""}`}
        customerId={customer.id}
        defaults={current?.rates ?? {}}
        defaultDate={
          current?.isSample ? current.effectiveFrom : bangkokDateString()
        }
      />
    </div>
  );
}

async function RatesFromParams({
  searchParams,
}: {
  searchParams: PageProps<"/admin/billing/rates">["searchParams"];
}) {
  return <Rates params={await searchParams} />;
}

export default function RatesPage(props: PageProps<"/admin/billing/rates">) {
  return (
    <>
      <PageHeader title="ค่าบริการ" />
      <HubTabs tabs={BILLING_HUB_TABS} active="rates" label="หมวดค่าบริการ" />
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <RatesFromParams searchParams={props.searchParams} />
      </Suspense>
    </>
  );
}

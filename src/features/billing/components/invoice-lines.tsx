import { bahtText } from "@/lib/baht-text";
import { formatDateCe } from "@/lib/dates";
import { formatAmount, formatUnitCost } from "@/lib/money";
import type { InvoiceHeader, InvoiceLine } from "@/features/billing/types";

// The lines of an invoice as a list: description, quantity, price and amount, and for lines that
// came from the ledger a "ดูรายวัน" drill-down with the quantity of every day behind the line.
// Plain HTML (<details>), so it works without JavaScript and prints fine.
export function InvoiceLines({ lines }: { lines: InvoiceLine[] }) {
  if (lines.length === 0) {
    return (
      <p
        className="rounded-md bg-muted p-3 text-base"
        data-testid="invoice-no-lines"
      >
        เดือนนี้ไม่มีรายการที่ต้องคิดเงิน
      </p>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="hidden grid-cols-[1fr_8rem_8rem_9rem] gap-3 bg-muted px-4 py-2.5 text-[13px] font-semibold md:grid">
        <span>รายการ</span>
        <span className="text-right">จำนวน</span>
        <span className="text-right">ราคาต่อหน่วย</span>
        <span className="text-right">จำนวนเงิน (บาท)</span>
      </div>
      <ul data-testid="invoice-lines">
        {lines.map((line) => (
          <li
            key={line.id}
            className="border-t border-border first:border-t-0 md:first:border-t"
            data-testid="invoice-line"
            data-line-type={line.lineType}
          >
            <details>
              <summary
                className={`grid cursor-pointer gap-1 px-4 py-3 md:grid-cols-[1fr_8rem_8rem_9rem] md:gap-3 ${line.detail.length === 0 ? "list-none" : ""}`}
              >
                <span className="text-base font-semibold">
                  {line.description}
                  {line.detail.length > 0 ? (
                    <span className="ml-2 text-[13px] font-medium text-info">
                      ดูรายวัน
                    </span>
                  ) : null}
                </span>
                <span className="text-base tabular-nums md:text-right">
                  {line.quantity.toLocaleString("th-TH")} {line.unit}
                </span>
                <span className="text-base tabular-nums md:text-right">
                  <span className="text-[13px] text-muted-foreground md:hidden">
                    ราคาต่อหน่วย{" "}
                  </span>
                  {formatUnitCost(line.unitPrice)}
                </span>
                <span
                  className="text-base font-semibold tabular-nums md:text-right"
                  data-testid="line-amount"
                >
                  <span className="text-[13px] font-normal text-muted-foreground md:hidden">
                    เป็นเงิน{" "}
                  </span>
                  {formatAmount(line.amount)}
                </span>
              </summary>
              {line.detail.length > 0 ? (
                <div className="border-t border-border bg-muted px-4 py-3">
                  <table className="w-full max-w-md text-left text-[13px]">
                    <caption className="sr-only">
                      จำนวนรายวันของ {line.description}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col" className="py-1">
                          วันที่
                        </th>
                        <th scope="col" className="py-1 text-right">
                          จำนวน ({line.unit})
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {line.detail.map((entry) => (
                        <tr key={entry.day} className="border-t border-border">
                          <td className="py-1">{formatDateCe(entry.day)}</td>
                          <td className="py-1 text-right tabular-nums">
                            {entry.quantity.toLocaleString("th-TH")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </details>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Subtotal, VAT and total, and the total in Thai words.
export function InvoiceTotals({ invoice }: { invoice: InvoiceHeader }) {
  return (
    <dl
      className="ml-auto flex w-full max-w-md flex-col gap-1.5 rounded-xl border border-border bg-card p-4"
      data-testid="invoice-totals"
    >
      <div className="flex justify-between gap-3 text-base">
        <dt>รวมเป็นเงิน</dt>
        <dd className="tabular-nums" data-testid="invoice-subtotal">
          {formatAmount(invoice.subtotal)}
        </dd>
      </div>
      <div className="flex justify-between gap-3 text-base">
        <dt>ภาษีมูลค่าเพิ่ม {invoice.vatRate.toLocaleString("th-TH")}%</dt>
        <dd className="tabular-nums" data-testid="invoice-vat">
          {formatAmount(invoice.vatAmount)}
        </dd>
      </div>
      <div className="flex justify-between gap-3 border-t border-border pt-2 text-xl font-bold">
        <dt>รวมทั้งสิ้น (บาท)</dt>
        <dd className="tabular-nums" data-testid="invoice-total">
          {formatAmount(invoice.total)}
        </dd>
      </div>
      <p
        className="text-right text-[14px] text-muted-foreground"
        data-testid="invoice-baht-text"
      >
        ({bahtText(invoice.total)})
      </p>
    </dl>
  );
}

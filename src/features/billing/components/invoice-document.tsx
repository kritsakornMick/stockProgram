import { DocumentSheet } from "@/components/document-sheet";
import type {
  InvoiceHeader,
  InvoiceLine,
  InvoiceStatus,
} from "@/features/billing/types";
import { bahtText } from "@/lib/baht-text";
import { periodLabel } from "@/lib/billing";
import { formatDate, formatDateTime } from "@/lib/dates";
import { formatAmount, formatUnitCost } from "@/lib/money";

const STATUS_TEXT: Record<InvoiceStatus, string> = {
  draft: "ฉบับร่าง (ยังไม่ใช่เอกสารจริง)",
  finalized: "ออกแล้ว",
  void: "ยกเลิกแล้ว",
};

// The printable "ใบแจ้งค่าบริการ" (A4, black and white). It is a service statement and NOT a tax
// invoice: the note says so. The seller block is the company profile as it was when the invoice was
// computed; the buyer block likewise. Used by the admin and by the customer (portal) print pages.
export function InvoiceDocument({
  invoice,
  lines,
  backHref,
}: {
  invoice: InvoiceHeader;
  lines: InvoiceLine[];
  backHref: string;
}) {
  const { seller, buyer } = invoice;
  const issued = invoice.finalizedAt ?? invoice.generatedAt;
  return (
    <DocumentSheet
      title="ใบแจ้งค่าบริการ"
      documentNo={invoice.invoiceNo ?? "ฉบับร่าง"}
      backHref={backHref}
      fields={[
        { label: "ประจำเดือน", value: periodLabel(invoice.periodMonth) },
        {
          label: invoice.finalizedAt ? "วันที่ออก" : "คำนวณเมื่อ",
          value: invoice.finalizedAt
            ? formatDate(issued)
            : formatDateTime(issued),
        },
        { label: "สถานะ", value: STATUS_TEXT[invoice.status] },
      ]}
    >
      {invoice.status !== "finalized" ? (
        <p
          className="mb-3 border-2 border-black p-2 text-center text-lg font-bold"
          data-testid="invoice-watermark"
        >
          {invoice.status === "draft"
            ? invoice.isPreview
              ? "ฉบับร่าง (ตัวอย่างระหว่างเดือน) ยังไม่ใช่เอกสารจริง"
              : "ฉบับร่าง ยังไม่ใช่เอกสารจริง"
            : "ยกเลิกแล้ว ใช้เป็นเอกสารไม่ได้"}
        </p>
      ) : null}

      <section className="mb-3 grid grid-cols-2 gap-4">
        <div data-testid="invoice-seller">
          <h2 className="font-bold">ผู้ให้บริการ</h2>
          <p className="font-semibold">{seller.name || "-"}</p>
          {seller.address ? <p>{seller.address}</p> : null}
          {seller.taxId ? (
            <p>
              เลขประจำตัวผู้เสียภาษี {seller.taxId}
              {seller.branch ? ` (${seller.branch})` : ""}
            </p>
          ) : null}
          {seller.phone ? <p>โทร {seller.phone}</p> : null}
          {seller.email ? <p>{seller.email}</p> : null}
          {seller.sample ? (
            <p className="font-bold">(ข้อมูลบริษัทเป็นตัวอย่าง)</p>
          ) : null}
        </div>
        <div data-testid="invoice-buyer">
          <h2 className="font-bold">ผู้รับบริการ</h2>
          <p className="font-semibold">
            {buyer.name || invoice.customerName}{" "}
            <span className="font-mono">
              ({buyer.code || invoice.customerCode})
            </span>
          </p>
          {buyer.address ? <p>{buyer.address}</p> : null}
          {buyer.contactName ? <p>ผู้ติดต่อ {buyer.contactName}</p> : null}
          {buyer.phone ? <p>โทร {buyer.phone}</p> : null}
        </div>
      </section>

      <table data-testid="print-lines">
        <thead>
          <tr>
            <th>#</th>
            <th>รายการ</th>
            <th>จำนวน</th>
            <th>หน่วย</th>
            <th>ราคาต่อหน่วย</th>
            <th>จำนวนเงิน (บาท)</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 ? (
            <tr>
              <td colSpan={6} className="text-center">
                ไม่มีรายการที่ต้องคิดเงินในเดือนนี้
              </td>
            </tr>
          ) : (
            lines.map((line, index) => (
              <tr key={line.id}>
                <td>{index + 1}</td>
                <td>{line.description}</td>
                <td className="text-right">
                  {line.quantity.toLocaleString("th-TH")}
                </td>
                <td>{line.unit}</td>
                <td className="text-right">{formatUnitCost(line.unitPrice)}</td>
                <td className="text-right">{formatAmount(line.amount)}</td>
              </tr>
            ))
          )}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={5} className="text-right font-bold">
              รวมเป็นเงิน
            </td>
            <td className="text-right" data-testid="print-subtotal">
              {formatAmount(invoice.subtotal)}
            </td>
          </tr>
          <tr>
            <td colSpan={5} className="text-right font-bold">
              ภาษีมูลค่าเพิ่ม {invoice.vatRate.toLocaleString("th-TH")}%
            </td>
            <td className="text-right" data-testid="print-vat">
              {formatAmount(invoice.vatAmount)}
            </td>
          </tr>
          <tr>
            <td colSpan={5} className="text-right font-bold">
              รวมทั้งสิ้น
            </td>
            <td className="text-right font-bold" data-testid="print-total">
              {formatAmount(invoice.total)}
            </td>
          </tr>
        </tfoot>
      </table>

      <p className="mt-2 font-bold" data-testid="print-baht-text">
        ตัวอักษร: {bahtText(invoice.total)}
      </p>
      {seller.paymentNote ? (
        <p className="mt-2" data-testid="print-payment-note">
          {seller.paymentNote}
        </p>
      ) : null}
      <p
        className="mt-4 border-t border-black pt-2 font-bold"
        data-testid="print-not-tax-invoice"
      >
        เอกสารนี้ไม่ใช่ใบกำกับภาษี
      </p>
    </DocumentSheet>
  );
}

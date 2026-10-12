// Shapes the billing pages work with (Phase 5). The database computes every number; nothing is
// calculated in the browser. Money values arrive as numbers from numeric columns and are only
// formatted.

export type InvoiceStatus = "draft" | "finalized" | "void";

export type CompanyProfile = {
  // true while the owner has not filled the profile in yet (it holds placeholders)
  sample: boolean;
  name: string;
  taxId: string;
  branch: string;
  address: string;
  phone: string;
  email: string;
  paymentNote: string;
};

export type BuyerProfile = {
  code: string;
  name: string;
  address: string;
  contactName: string;
  phone: string;
  email: string;
};

export type InvoiceHeader = {
  id: string;
  invoiceNo: string | null;
  customerId: string;
  customerCode: string;
  customerName: string;
  periodMonth: string;
  status: InvoiceStatus;
  isPreview: boolean;
  subtotal: number;
  vatRate: number;
  vatAmount: number;
  total: number;
  seller: CompanyProfile;
  buyer: BuyerProfile;
  generatedAt: string;
  finalizedAt: string | null;
  voidedAt: string | null;
  voidReason: string | null;
};

export type InvoiceLineDetail = { day: string; quantity: number };

export type InvoiceLine = {
  id: string;
  sortOrder: number;
  lineType: string;
  description: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  amount: number;
  detail: InvoiceLineDetail[];
  adjustmentId: string | null;
};

export type InvoiceAdjustment = {
  id: string;
  description: string;
  quantity: number;
  unitPrice: number;
  reason: string;
  // the amount of its invoice line, as the database rounded it
  amount: number;
};

export type BillingMonthRow = {
  customerId: string;
  customerCode: string;
  customerName: string;
  isActive: boolean;
  invoice: {
    id: string;
    status: InvoiceStatus;
    invoiceNo: string | null;
    isPreview: boolean;
    subtotal: number;
    total: number;
    generatedAt: string;
  } | null;
  // invoices of this month that were voided before
  voided: number;
};

export type RateCardView = {
  id: string;
  effectiveFrom: string;
  isSample: boolean;
  note: string | null;
  // activity -> unit price as the database holds it, e.g. "1.5000"
  rates: Record<string, string>;
};

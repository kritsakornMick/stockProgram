import "server-only";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { getFeatures } from "@/lib/features.server";
import { listCustomerOptions } from "@/features/customers/queries";
import { consumerAction } from "./actions";
import {
  detailSchema,
  reportSchema,
  searchSchema,
  tagSchema,
  type ConsumerBoot,
  type ConsumerFilters,
} from "./types";
import { z } from "zod";

export async function loadConsumers(
  portal: boolean,
  id?: string,
): Promise<ConsumerBoot> {
  const user = await requireRole(portal ? ["customer"] : ["admin", "staff"]);
  const features = await getFeatures();
  if (
    !features.consumers ||
    (!portal && !user.adminRights && !user.consumerAccess)
  )
    notFound();
  if (id && !z.uuid().safeParse(id).success) notFound();
  const memberResult = id
    ? await consumerAction({ op: "consumer_get", args: { p_id: id } })
    : null;
  if (memberResult && !memberResult.ok) notFound();
  const memberDetail = memberResult?.ok
    ? detailSchema.parse(memberResult.data)
    : null;
  const brands = portal ? [] : await listCustomerOptions();
  const now = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const filters: ConsumerFilters = {
    brand: portal
      ? null
      : (brands.find((b) => b.code === "BRAND-DEMO")?.id ??
        brands[0]?.id ??
        null),
    from: now.slice(0, 4) + "-01-01",
    to: now,
    channel: null,
    tag: null,
    text: "",
  };
  if (!portal && memberDetail) filters.brand = memberDetail.member.customer_id;
  const f = {
    p_customer_id: filters.brand,
    p_from: filters.from,
    p_to: filters.to,
    p_channel: null,
    p_tag_id: null,
  };
  const [report, search, tags] = await Promise.all([
    consumerAction({ op: "consumer_report", args: f }),
    consumerAction({
      op: "consumer_search",
      args: { ...f, p_text: null, p_cursor: null, p_limit: 50 },
    }),
    consumerAction({
      op: "consumer_tags_list",
      args: { p_customer_id: filters.brand },
    }),
  ]);
  if (!report.ok || !search.ok || !tags.ok)
    throw Error("โหลดฐานข้อมูลผู้บริโภคไม่สำเร็จ กรุณาลองอีกครั้ง");
  return {
    brands,
    filters,
    report: reportSchema.parse(report.data),
    search: searchSchema.parse(search.data),
    tags: z.array(tagSchema).parse(tags.data),
    detail: memberDetail,
    isAdmin: user.adminRights,
    isDemo: user.isDemoAccount,
    portal,
    showOrders: features.orders,
  };
}

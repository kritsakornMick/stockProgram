import { z } from "zod";
export const CHANNELS = {
  line_oa: "LINE OA",
  website: "เว็บไซต์",
  online_campaign: "แคมเปญออนไลน์",
  offline_activation: "กิจกรรมออฟไลน์",
  ces: "CES",
  key_in: "คีย์ข้อมูล",
  other: "อื่นๆ",
} as const;
export const channelSchema = z.enum([
  "line_oa",
  "website",
  "online_campaign",
  "offline_activation",
  "ces",
  "key_in",
  "other",
]);
export type Channel = z.infer<typeof channelSchema>;
export const channelType = (c: Channel) =>
  ["line_oa", "website", "online_campaign"].includes(c)
    ? ("online" as const)
    : ("offline" as const);
export const tagSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  kind: z.string(),
  starts_on: z.string().nullable(),
  ends_on: z.string().nullable(),
});
export type ConsumerTag = z.infer<typeof tagSchema>;
export const memberSchema = z.object({
  id: z.uuid(),
  customer_id: z.uuid(),
  member_no: z.string(),
  full_name: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  last_seen: z.string(),
  erased_at: z.string().nullable(),
  merged_into: z.string().nullable(),
  first_channel_type: z.string(),
  first_channel: channelSchema,
  first_tag_id: z.string().nullable(),
  channels: z.array(channelSchema),
  tags: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type ConsumerMember = z.infer<typeof memberSchema>;
export const searchSchema = z.object({
  rows: z.array(memberSchema),
  next_cursor: z.string().nullable(),
});
export const detailSchema = z.object({
  member: memberSchema,
  touches: z.array(
    z.object({
      id: z.number(),
      occurred_at: z.string(),
      channel_type: z.string(),
      channel: channelSchema,
      result: z.string(),
      changed_fields: z.array(z.string()),
      campaign: z.string().nullable(),
    }),
  ),
  changes: z.array(
    z.object({
      field: z.string(),
      old_value: z.string().nullable(),
      new_value: z.string().nullable(),
      changed_at: z.string(),
    }),
  ),
});
export type ConsumerDetail = z.infer<typeof detailSchema>;
const count = z.number();
export const campaignSchema = z.object({
  name: z.string(),
  tag_id: z.string().nullable(),
  channel_type: z.string(),
  channel: channelSchema,
  starts_on: z.string().nullable(),
  ends_on: z.string().nullable(),
  received: count,
  new: count,
  updated: count,
  duplicates: count,
  invalid: count,
  skipped: count,
  valid_percent: z.number().nullable(),
});
export const reportSchema = z.object({
  summary: z.object({
    active: count,
    with_phone: count,
    with_email: count,
    with_both: count,
    erased: count,
    merged: count,
    new: count,
    updated: count,
    duplicates: count,
    multi_channel: count,
    key_in_added: count,
    key_in_edited: count,
  }),
  channels: z.array(
    z.object({
      channel_type: z.string(),
      channel: channelSchema,
      members: count,
    }),
  ),
  months: z.array(
    z.object({ month: z.string(), online: count, offline: count }),
  ),
  campaigns: z.array(campaignSchema),
  batches: z.array(
    z.object({
      id: z.uuid(),
      batch_no: z.string(),
      occurred_at: z.string(),
      channel_type: z.string(),
      channel: channelSchema,
      received: count,
      new: count,
      updated: count,
      duplicates: count,
      invalid: count,
      skipped: count,
      phone_invalid: count,
      email_invalid: count,
      name_missing: count,
      similar_name: count,
    }),
  ),
  tags: z.array(z.object({ id: z.uuid(), name: z.string(), members: count })),
  processing: z.array(
    z.object({
      month: z.string(),
      received: count,
      new: count,
      updated: count,
      duplicates: count,
      invalid: count,
      skipped: count,
      key_in_added: count,
      key_in_edited: count,
    }),
  ),
});
export type ConsumerReport = z.infer<typeof reportSchema>;
export const importSchema = z.object({
  batch: z.object({
    id: z.uuid(),
    batch_no: z.string(),
    status: z.string(),
    rows_total: count,
    rows_new: count,
    rows_update: count,
    rows_review: count,
    rows_invalid: count,
    rows_duplicate_in_file: count,
    rows_skipped: count,
  }),
  rows: z.array(
    z.object({
      row_no: count,
      name: z.string().nullable(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
      issues: z.array(z.string()),
      match: z.string(),
      decision: z.string(),
      decision_consumer_id: z.string().nullable(),
      candidates: z.array(memberSchema),
    }),
  ),
});
export type ConsumerImport = z.infer<typeof importSchema>;
export const duplicateSchema = z.array(
  z.object({ keep: memberSchema, merge: memberSchema, similarity: z.number() }),
);
export const logsSchema = z.array(
  z.object({
    id: count,
    user_id: z.string(),
    action: z.string(),
    row_count: count,
    reason: z.string().nullable(),
    at: z.string(),
  }),
);
export const exportSchema = z.object({
  report: reportSchema,
  members: z.array(memberSchema),
  journey: z.array(
    z.object({
      id: count,
      member_no: z.string(),
      occurred_at: z.string(),
      channel_type: z.string(),
      channel: channelSchema,
      campaign: z.string().nullable(),
      result: z.string(),
      changed_fields: z.array(z.string()),
    }),
  ),
});
export type ConsumerExport = z.infer<typeof exportSchema>;
export type ConsumerScreen =
  "overview" | "reports" | "import" | "tags" | "duplicates" | "logs" | "member";
export type ConsumerFilters = {
  brand: string | null;
  from: string;
  to: string;
  channel: Channel | null;
  tag: string | null;
  text: string;
};
export type ConsumerBoot = {
  brands: { id: string; code: string; name: string }[];
  filters: ConsumerFilters;
  tags: ConsumerTag[];
  report: ConsumerReport;
  search: z.infer<typeof searchSchema>;
  detail: ConsumerDetail | null;
  isAdmin: boolean;
  isDemo: boolean;
  portal: boolean;
  showOrders: boolean;
};

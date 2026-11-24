import { z } from "zod";
import { channelSchema } from "./types";
const id = z.uuid(),
  nullable = id.nullable(),
  key = { p_idempotency_key: id },
  brand = { p_customer_id: nullable },
  reason = z
    .string()
    .trim()
    .min(5)
    .max(200)
    .refine((v) => !/@|[0-9][0-9 .()+-]{7,}[0-9]/.test(v)),
  date = z.iso.date();
const filters = {
  ...brand,
  p_from: date,
  p_to: date,
  p_channel: channelSchema.nullable(),
  p_tag_id: nullable,
};
const request = <N extends string, S extends z.ZodRawShape>(op: N, args: S) =>
  z.object({ op: z.literal(op), args: z.object(args) });
export const consumerRequest = z.discriminatedUnion("op", [
  request("consumer_report", filters),
  request("consumer_search", {
    ...filters,
    p_text: z.string().max(200).nullable(),
    p_cursor: nullable,
    p_limit: z.number().int().min(1).max(200),
  }),
  request("consumer_tags_list", brand),
  request("consumer_get", { p_id: id }),
  request("consumer_reveal", { p_id: id, p_reason: reason }),
  request("consumer_duplicate_candidates", {
    ...brand,
    p_limit: z.number().int().min(1).max(200),
  }),
  request("consumer_access_logs", {
    ...brand,
    p_limit: z.number().int().min(1).max(200),
  }),
  request("consumer_tag_save", {
    ...brand,
    ...key,
    p_id: nullable,
    p_name: z.string().trim().min(1).max(100),
    p_kind: z.enum(["ces", "online_campaign", "offline_activation", "other"]),
    p_starts_on: date.nullable(),
    p_ends_on: date.nullable(),
  }),
  request("consumer_import_start", {
    ...brand,
    ...key,
    p_channel_type: z.enum(["online", "offline"]),
    p_channel: channelSchema,
    p_source_note: z.string().max(200).nullable(),
    p_file_name: z.string().max(200).nullable(),
    p_tag_id: nullable,
  }),
  request("consumer_import_add_rows", {
    ...key,
    p_batch_id: id,
    p_rows: z
      .array(
        z.object({
          row_no: z.number().int().min(1).max(20000),
          name: z.string().max(2000),
          phone: z.string().max(200),
          email: z.string().max(500),
        }),
      )
      .min(1)
      .max(2000),
  }),
  request("consumer_import_check", { ...key, p_batch_id: id }),
  request("consumer_import_commit", { ...key, p_batch_id: id }),
  request("consumer_import_discard", { ...key, p_batch_id: id }),
  request("consumer_import_detail", {
    p_batch_id: id,
    p_match: z
      .enum(["review", "invalid", "new", "update", "duplicate_in_file"])
      .nullable(),
    p_after: z.number().int().min(0),
    p_limit: z.number().int().min(1).max(200),
  }),
  request("consumer_import_decide", {
    ...key,
    p_batch_id: id,
    p_row_no: z.number().int().min(1).max(20000),
    p_decision: z.enum(["create_new", "merge", "skip"]),
    p_consumer_id: nullable,
  }),
  request("consumer_upsert", {
    ...brand,
    ...key,
    p_consumer_id: nullable,
    p_full_name: z.string().min(1).max(200),
    p_phone: z.string().max(200).nullable(),
    p_email: z.string().max(500).nullable(),
    p_tag_ids: z.array(id).max(50),
    p_reason: reason,
    p_channel_type: z.enum(["online", "offline"]),
    p_channel: channelSchema,
  }),
  request("consumer_merge", {
    ...key,
    p_keep_id: id,
    p_merge_id: id,
    p_reason: reason,
  }),
  request("consumer_erase", { ...key, p_id: id, p_reason: reason }),
  request("consumer_purge_customer", {
    ...brand,
    ...key,
    p_confirm_code: z.string().min(1).max(100),
    p_reason: reason,
  }),
  request("set_consumer_access", {
    ...key,
    p_user_id: id,
    p_allowed: z.boolean(),
  }),
]);
export type ConsumerRequest = z.infer<typeof consumerRequest>;
export const consumerExportRequest = z.object({
  ...filters,
  p_reason: reason,
  p_reveal: z.boolean(),
});

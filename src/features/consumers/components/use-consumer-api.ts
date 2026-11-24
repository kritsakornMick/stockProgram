"use client";
import { useRef, useState, useTransition } from "react";
import { z } from "zod";
import { consumerAction } from "../actions";

export class ConsumerUiError extends Error {}
const WRITES = new Set([
  "consumer_tag_save",
  "consumer_import_start",
  "consumer_import_add_rows",
  "consumer_import_check",
  "consumer_import_commit",
  "consumer_import_discard",
  "consumer_import_decide",
  "consumer_upsert",
  "consumer_merge",
  "consumer_erase",
  "consumer_purge_customer",
  "set_consumer_access",
]);
export function useConsumerApi() {
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const keys = useRef(new Map<string, string>());
  async function call<T>(
    op: string,
    args: Record<string, unknown>,
    schema: z.ZodType<T>,
  ): Promise<T> {
    if (WRITES.has(op)) {
      const fingerprint = JSON.stringify({ op, args });
      let key = keys.current.get(fingerprint);
      if (!key) {
        key = crypto.randomUUID();
        keys.current.set(fingerprint, key);
      }
      args = { ...args, p_idempotency_key: key };
    }
    const result = await consumerAction({ op, args });
    if (!result.ok) throw new ConsumerUiError(result.error.message);
    const parsed = schema.safeParse(result.data);
    if (!parsed.success)
      throw new ConsumerUiError("อ่านผลรายการไม่สำเร็จ กรุณาลองอีกครั้ง");
    return parsed.data;
  }
  function run(task: () => Promise<void>) {
    setError("");
    setNotice("");
    startTransition(async () => {
      try {
        await task();
      } catch (e) {
        setError(
          e instanceof ConsumerUiError
            ? e.message
            : "ทำรายการไม่สำเร็จ กรุณาลองอีกครั้ง",
        );
      }
    });
  }
  return {
    call,
    run,
    error,
    notice,
    setNotice,
    pending,
    resetKeys: () => keys.current.clear(),
  };
}
export type ConsumerApi = ReturnType<typeof useConsumerApi>;

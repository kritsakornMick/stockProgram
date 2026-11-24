"use client";

import { useEffect, useState } from "react";

import { suggestProductsAction } from "@/features/stock/suggest-actions";
import type { ProductSuggestion } from "@/features/stock/types";

// Wait this long after the last key before asking the server (a scanner types a whole code in
// less time, and then presses Enter, which cancels the request).
export const SUGGEST_DEBOUNCE_MS = 200;

type Result = { key: string; items: ProductSuggestion[]; failed: boolean };

// Products that match what is typed, for the quick receive combobox and the product picker.
//  * `items` keeps the previous answer while a newer one is on its way (no flicker); `ready` says
//    the items belong to the current query, so a keyboard choice never picks a stale row.
//  * A blank query asks for nothing when `minChars` is 1 (the combobox) and lists products by SKU
//    when `minChars` is 0 (the picker).
export function useProductSuggestions({
  query,
  customerId,
  limit,
  minChars,
}: {
  query: string;
  customerId: string | null;
  limit: number;
  minChars: 0 | 1;
}): {
  items: ProductSuggestion[];
  ready: boolean;
  loading: boolean;
  failed: boolean;
} {
  const q = query.trim();
  const active = q.length >= minChars;
  const key = `${customerId ?? ""}|${limit}|${q}`;
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        void suggestProductsAction({ q, customerId, limit }).then((answer) => {
          if (cancelled) return;
          setResult({
            key,
            items: answer.ok ? answer.data : [],
            failed: !answer.ok,
          });
        });
      },
      q === "" ? 0 : SUGGEST_DEBOUNCE_MS,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [active, key, q, customerId, limit]);

  const ready = active && result?.key === key;
  return {
    items: active && result ? result.items : [],
    ready,
    loading: active && !ready,
    failed: ready && (result?.failed ?? false),
  };
}

"use client";

import { useEffect, useRef, useState } from "react";

import { productImageUrlsAction } from "@/features/products/image-actions";

// The photo links of the products a client screen is showing (the receive and ship-out screens find
// their products after the page has loaded). Each product is asked for once; a product without a
// photo, or a setup without photos, simply has no entry.
export function useProductImages(productIds: string[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const key = [...new Set(productIds)].sort().join(",");

  useEffect(() => {
    const wanted = key === "" ? [] : key.split(",");
    const fresh = wanted.filter((id) => !asked.current.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) asked.current.add(id);
    let cancelled = false;
    void productImageUrlsAction({ productIds: fresh.slice(0, 100) }).then(
      (result) => {
        if (cancelled || !result.ok) return;
        setUrls((current) => ({ ...current, ...result.data }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key]);

  return urls;
}

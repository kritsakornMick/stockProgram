"use client";

import { createContext, useContext, type ReactNode } from "react";

import { ALL_FEATURES_ON, type Features } from "@/lib/features";

const FeaturesContext = createContext<Features>(ALL_FEATURES_ON);

// Hands the switches of this request to client components, so they can hide what a switched-off
// feature needs (lot and BBD fields, columns, KPI cards). Hiding is a convenience: the database
// refuses the work either way.
export function FeaturesProvider({
  features,
  children,
}: {
  features: Features;
  children: ReactNode;
}) {
  return (
    <FeaturesContext.Provider value={features}>
      {children}
    </FeaturesContext.Provider>
  );
}

export function useFeatures(): Features {
  return useContext(FeaturesContext);
}

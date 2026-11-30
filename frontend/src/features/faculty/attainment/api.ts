/** Course-level attainment: hooks and the small helpers every attainment screen shares. */
import { useQuery } from "@tanstack/react-query";

import { api, unwrap, type Schemas } from "@/api/client";

export type CourseAttainment = Schemas["CourseAttainment"];
export type CoRow = CourseAttainment["outcomes"][number];
export type PoRow = CourseAttainment["programme_outcomes"][number];
export type ActionRow = CourseAttainment["actions"][number];
export type Part = NonNullable<CoRow["internal"]>;

export const attainmentKey = (offeringId: string) => ["attainment", offeringId] as const;

export function useAttainment(offeringId: string | undefined) {
  return useQuery({
    queryKey: attainmentKey(offeringId ?? ""),
    queryFn: () =>
      unwrap(api.GET("/api/v1/offerings/{offering_id}/attainment", { params: { path: { offering_id: offeringId! } } })),
    enabled: !!offeringId,
  });
}

/** 2 → "2", 1.28 → "1.28". */
export const level = (n: number | null | undefined) => (n == null ? "–" : String(Math.round(n * 100) / 100));

export const share = (n: number | null | undefined) => (n == null ? "–" : `${Math.round(n * 10) / 10}%`);

/** How a figure stands against the target: met, close (within half a level), or well short. */
export function standing(value: number | null | undefined, target: number): "none" | "met" | "close" | "short" {
  if (value == null) return "none";
  if (value >= target - 1e-9) return "met";
  return value >= target - 0.5 ? "close" : "short";
}

export const STANDING_TONE = { none: "slate", met: "green", close: "amber", short: "rose" } as const;
export const STANDING_LABEL = { none: "Not assessed yet", met: "Attained", close: "Just below target", short: "Below target" } as const;

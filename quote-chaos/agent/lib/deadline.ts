import { addDays, daysBetween } from "./clock";
import type { DeliveryKind } from "./schemas";

export type DeliveryState = "confirmed_in_time" | "possible" | "late" | "unknown";
export type ValidityState = "valid" | "expiring" | "expired" | "unknown";

/**
 * days = the supplier's stated number (use the UPPER bound of ranges like "4-5 days")
 */
export function deliveryState(opts: {
  now: Date;
  deadline: Date | null;
  kind: DeliveryKind;
  days?: number | null;
  arrivalDate?: Date | null;
}): DeliveryState {
  const { now, deadline, kind, days, arrivalDate } = opts;
  if (!deadline) return "unknown";
  if (arrivalDate) return arrivalDate <= deadline ? "confirmed_in_time" : "late";
  if (days == null || kind === "unknown") return "unknown";
  const earliest = addDays(now, days);
  if (earliest > deadline) return "late"; // even the stated best case misses it
  return kind === "arrival" ? "confirmed_in_time" : "possible"; // dispatch/unclear != delivery
}

export function validityState(
  receivedAt: Date | null,
  validDays: number | null,
  now: Date
): ValidityState {
  if (!receivedAt || validDays == null) return "unknown";
  const expires = addDays(receivedAt, validDays);
  if (expires < now) return "expired";
  return daysBetween(now, expires) <= 1 ? "expiring" : "valid";
}

export function parseDateOrNull(iso?: string | null): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

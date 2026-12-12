import { addDays, daysBetween } from "./clock";
import type { DeliveryKind } from "./schemas";

export type DeliveryState = "confirmed_in_time" | "possible" | "late" | "unknown";
export type ValidityState = "valid" | "expiring" | "expired" | "unknown";

export function toIstDateString(d: Date): string {
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

/**
 * minDays / days = lower / upper bounds of stated delivery window (e.g. "4-5 days").
 */
export function deliveryState(opts: {
  now: Date;
  deadline: Date | null;
  kind: DeliveryKind;
  minDays?: number | null;
  days?: number | null;
  arrivalDate?: Date | null;
}): DeliveryState {
  const { now, deadline, kind, minDays, days, arrivalDate } = opts;
  if (!deadline) return "unknown";
  const deadlineDay = toIstDateString(deadline);
  if (arrivalDate) {
    return toIstDateString(arrivalDate) <= deadlineDay ? "confirmed_in_time" : "late";
  }
  if (days == null || kind === "unknown") return "unknown";
  const earliestDay = toIstDateString(addDays(now, minDays ?? days));
  if (earliestDay > deadlineDay) return "late";
  const latestDay = toIstDateString(addDays(now, days));
  if (kind === "arrival" && latestDay <= deadlineDay) {
    return "confirmed_in_time";
  }
  return "possible";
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

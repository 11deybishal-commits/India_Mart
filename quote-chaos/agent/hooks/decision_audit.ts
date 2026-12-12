import { call } from "eve/events";
import { defineHook } from "eve/hooks";
import { caseState } from "../lib/case_state";
import { now } from "../lib/clock";

export default defineHook({
  events: {
    "call.settled"(event, ctx) {
      try {
        const observed = call(ctx.view, event.data.callId);
        if (!observed) return;
        const entry = {
          time: now().toISOString(),
          tool: observed.name,
          status: observed.state,
        };
        caseState.update((prev) => ({
          ...prev,
          auditLog: [...prev.auditLog.slice(-49), entry],
        }));
        console.info("[decision_audit]", entry);
      } catch {
        // Never fail a turn due to audit logging
      }
    },
    "interaction.settled"(event, ctx) {
      try {
        const entry = {
          time: now().toISOString(),
          tool: "interaction",
          status: "settled",
          detail: `session=${ctx.session.id} interaction=${event.data.interactionId}`,
        };
        caseState.update((prev) => ({
          ...prev,
          auditLog: [...prev.auditLog.slice(-49), entry],
        }));
        console.info("[decision_audit]", entry);
      } catch {
        // Never fail a turn due to audit logging
      }
    },
  },
});

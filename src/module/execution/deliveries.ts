import type { DeliveryTrigger, EffectDelivery } from "../items/action-authoring.js";

// ── When a delivered Effect applies (Phase 19.5) ────────────────────────
//
// An execution produces events: one use, each completed initiating Test
// (with its target, or none), and later the confirmed events nobody can
// know at roll time — a hit that got through, actual damage, a response's
// result. A known event applies its deliveries at once; the rest are kept
// pending on the card. Critical results also satisfy their ordinary
// category. Each authored delivery applies once per qualifying event, to
// the event's recipient: the user, or the event's actual target. A
// target-bound delivery with no linked target is reported for manual
// resolution, never applied to someone guessed.
//
// A round's own deliveries (origin "round") belong to the round that
// carries them: only that round's Test, hit or damage triggers them.

export type DeliverySource = EffectDelivery & {
  origin: "action" | "magazine" | "round";
  source: string;
  // The fired round's position (1-based) for a round's own delivery.
  round: number | null;
};

export type TestEvent = {
  test: number;
  outcome: "success" | "failure";
  critical: boolean;
  // The Test's recipients: an Attack Test's one target, or every target of
  // a Healing or Other use (a token id, or null for none).
  targets: readonly (string | null)[];
  // Rounds this Test fired (1-based positions).
  rounds: readonly number[];
};

export type ConfirmedEvent =
  | { kind: "hit"; test: number; hit: number; target: string | null; round: number | null }
  | { kind: "damage"; test: number; hit: number; target: string | null; round: number | null }
  | { kind: "response"; responseId: string; success: boolean; target: string | null };

export type Application = {
  delivery: DeliverySource;
  // "user", a target token id, or null when the recipient is unknown.
  recipient: "user" | string | null;
  event: string;
};

export type PendingDelivery = { delivery: DeliverySource; reason: "hit" | "damage" | "response" };

const TEST_TRIGGERS: Record<string, (event: TestEvent) => boolean> = {
  success: (e) => e.outcome === "success",
  failure: (e) => e.outcome === "failure",
  criticalSuccess: (e) => e.outcome === "success" && e.critical,
  criticalFailure: (e) => e.outcome === "failure" && e.critical,
};

function recipientOf(delivery: DeliverySource, target: string | null): Application["recipient"] {
  return delivery.recipient === "user" ? "user" : target;
}

// What applies now, from the use and its completed Tests (`targets` are
// the use's distinct targets, in order), and what waits for later events.
export function immediateDeliveries(
  deliveries: readonly DeliverySource[],
  tests: readonly TestEvent[],
  targets: readonly (string | null)[],
): { apply: Application[]; pending: PendingDelivery[] } {
  const apply: Application[] = [];
  const pending: PendingDelivery[] = [];
  const firedRounds = new Set(tests.flatMap((t) => t.rounds));
  for (const delivery of deliveries) {
    // A round's delivery exists only if that round was fired.
    if (delivery.origin === "round" && (delivery.round === null || !firedRounds.has(delivery.round))) continue;
    const trigger: DeliveryTrigger = delivery.trigger;
    if (trigger === "use") {
      if (delivery.recipient === "user") apply.push({ delivery, recipient: "user", event: "use" });
      else for (const target of targets.length > 0 ? targets : [null]) apply.push({ delivery, recipient: target, event: "use" });
      continue;
    }
    const matches = TEST_TRIGGERS[trigger];
    if (matches) {
      for (const test of tests) {
        if (delivery.origin === "round" && !test.rounds.includes(delivery.round!)) continue;
        if (!matches(test)) continue;
        if (delivery.recipient === "user") apply.push({ delivery, recipient: "user", event: `test:${test.test}` });
        else for (const target of test.targets.length > 0 ? test.targets : [null]) apply.push({ delivery, recipient: target, event: `test:${test.test}` });
      }
      continue;
    }
    pending.push({ delivery, reason: trigger === "hit" ? "hit" : trigger === "damage" ? "damage" : "response" });
  }
  return { apply, pending };
}

// What a later confirmed event applies: hit and damage deliveries of the
// event's round (or the Action's and Magazine's), and response deliveries
// linked to that response.
export function confirmedDeliveries(deliveries: readonly DeliverySource[], event: ConfirmedEvent): Application[] {
  const out: Application[] = [];
  for (const delivery of deliveries) {
    if (event.kind === "response") {
      const trigger = event.success ? "responseSuccess" : "responseFailure";
      if (delivery.trigger === trigger && delivery.responseId === event.responseId)
        out.push({ delivery, recipient: recipientOf(delivery, event.target), event: `response:${event.responseId}` });
      continue;
    }
    if (delivery.trigger !== event.kind) continue;
    if (delivery.origin === "round" && delivery.round !== event.round) continue;
    out.push({ delivery, recipient: recipientOf(delivery, event.target), event: `${event.kind}:${event.test}.${event.hit}` });
  }
  return out;
}

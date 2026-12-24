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
  origin: "action" | "magazine" | "round" | "use";
  source: string;
  // The fired round's position (1-based) for a round's own delivery.
  round: number | null;
};

export type TestEvent = {
  test: number;
  outcome: "success" | "failure";
  critical: boolean;
  // The Test's recipients: an Attack Test's one target, or every target of
  // a Healing or Other use (a token id, or null for none). Exhaustive: an
  // area that caught nobody has none, and [null] means no target.
  targets: readonly (string | null)[];
  // Rounds this Test fired (1-based positions).
  rounds: readonly number[];
  // Who each fired round reached, when that differs from `targets`: an
  // area round's final coverage. A round's own delivery goes only there.
  byRound?: Readonly<Record<number, readonly (string | null)[]>>;
};

// One hit of an Attack Test: the round it fired (null for none) and who it
// reached — its target, or the final coverage of its area.
export type HitReach = { round: number | null; recipients: readonly (string | null)[] };

const distinct = <T>(values: Iterable<T>): T[] => [...new Set(values)];

// An Attack Test's event from what each of its hits reached.
export function attackEvent(test: number, outcome: TestEvent["outcome"], critical: boolean, hits: readonly HitReach[]): TestEvent {
  const byRound: Record<number, (string | null)[]> = {};
  for (const hit of hits) if (hit.round !== null) byRound[hit.round] = distinct([...(byRound[hit.round] ?? []), ...hit.recipients]);
  return { test, outcome, critical, targets: distinct(hits.flatMap((h) => h.recipients)), rounds: hits.flatMap((h) => (h.round === null ? [] : [h.round])), byRound };
}

const roundTargets = (test: TestEvent, round: number) => test.byRound?.[round] ?? test.targets;

export type ConfirmedEvent =
  | { kind: "hit"; test: number; hit: number; target: string | null; round: number | null }
  | { kind: "damage"; test: number; hit: number; target: string | null; round: number | null }
  // One attempted response: the Test it answered, the rounds of that
  // Test's children that reached the responder (null for a round-less
  // child), and the attempt's own identity (its card and Test), so two
  // attempts never collapse and only a retry of the same one deduplicates.
  | { kind: "response"; responseId: string; success: boolean; target: string | null; test: number; rounds: (number | null)[]; attempt: string };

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

// An explicit Self (19.9): the Action's target is its user, so whatever
// goes to the target goes to the user, now and on any later event, with or
// without a token. Whoever happens to be targeted is no part of it.
export const targetsSelf = (action: { target: string }): boolean => /^\s*self\s*$/i.test(action.target);
export const selfDeliveries = (deliveries: readonly DeliverySource[]): DeliverySource[] => deliveries.map((d) => ({ ...d, recipient: "user" }));

// What applies now, from the use and its completed Tests (`targets` are
// the use's distinct recipients, in order: [null] for none), and what
// waits for later events. A round's own delivery reaches only who that
// round reached, through the Tests that fired it.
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
    const round = delivery.origin === "round" ? delivery.round! : null;
    const trigger: DeliveryTrigger = delivery.trigger;
    if (trigger === "use") {
      if (delivery.recipient === "user") apply.push({ delivery, recipient: "user", event: "use" });
      else {
        const reached = round === null ? targets : distinct(tests.filter((t) => t.rounds.includes(round)).flatMap((t) => roundTargets(t, round)));
        for (const target of reached) apply.push({ delivery, recipient: target, event: "use" });
      }
      continue;
    }
    const matches = TEST_TRIGGERS[trigger];
    if (matches) {
      for (const test of tests) {
        if (round !== null && !test.rounds.includes(round)) continue;
        if (!matches(test)) continue;
        if (delivery.recipient === "user") apply.push({ delivery, recipient: "user", event: `test:${test.test}` });
        else for (const target of round === null ? test.targets : roundTargets(test, round)) apply.push({ delivery, recipient: target, event: `test:${test.test}` });
      }
      continue;
    }
    pending.push({ delivery, reason: trigger === "hit" ? "hit" : trigger === "damage" ? "damage" : "response" });
  }
  return { apply, pending };
}

// What a later confirmed event applies: hit and damage deliveries of the
// event's round (or the Action's and Magazine's), and response deliveries
// linked to that response: a round's own only when that round was among
// the attempted Test's children that reached the responder.
export function confirmedDeliveries(deliveries: readonly DeliverySource[], event: ConfirmedEvent): Application[] {
  const out: Application[] = [];
  for (const delivery of deliveries) {
    if (event.kind === "response") {
      const trigger = event.success ? "responseSuccess" : "responseFailure";
      if (delivery.trigger !== trigger || delivery.responseId !== event.responseId) continue;
      if (delivery.origin === "round" && (delivery.round === null || !event.rounds.includes(delivery.round))) continue;
      out.push({ delivery, recipient: recipientOf(delivery, event.target), event: `response:${event.responseId}:${event.attempt}` });
      continue;
    }
    if (delivery.trigger !== event.kind) continue;
    if (delivery.origin === "round" && delivery.round !== event.round) continue;
    out.push({ delivery, recipient: recipientOf(delivery, event.target), event: `${event.kind}:${event.test}.${event.hit}` });
  }
  return out;
}

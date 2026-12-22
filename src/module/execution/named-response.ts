import type { Contribution } from "../contribution.js";
import { resolveAttackTest } from "./attack-resolution.js";
import type { ConfirmedEvent } from "./deliveries.js";
import { recipientKey } from "./recipients.js";
import type { RecipientRef, ResolutionSnapshot } from "./resolution.js";
import { type OppositionReason, type ResponseDice, type ResponseMethod, type Side, methodTarget, oppose } from "./responses.js";

// ── Responding to a Healing or Other use (Phase 19.9) ──────────────────
//
// One Test by one responder against one execution: no Attack rows, shots,
// locations or earlier-response penalties. An Opposed response is judged by
// the same opposition an Attack's is (responses.ts `oppose`): critical
// precedence, whole Degrees of Success, the Characteristic modifiers used,
// then D10s until they differ. A failed Test never wins, so when both fail
// nobody does. A Resistance response stands alone, and never cancels or
// halves damage. Pure: the dice are supplied, the snapshot never changes.

// A side of the comparison, frozen: its Test and how it came out. `margin`
// is exact (TN − roll) and only explains; whole Degrees decide.
export type TestedSide = {
  name: string;
  tn: number;
  roll: number;
  success: boolean;
  critical: boolean;
  degrees: number;
  margin: number;
  modifier: number | null;
};

// "neither": both Tests failed.
export type NamedOutcome = "won" | "lost" | "neither" | "resisted" | "unresisted";

export type NamedAttempt = {
  responseId: string;
  // The authored name, and the Test it was made with.
  name: string;
  resolution: "opposed" | "resistance";
  test: string;
  contributions: Contribution[];
  responder: TestedSide;
  // The initiating Test, for an Opposed response.
  initiator: TestedSide | null;
  outcome: NamedOutcome;
  reason: OppositionReason;
  // Paired D10s in order, the last pair deciding.
  rolloff: { initiator: number; responder: number }[];
};

// The execution's own Test as an opposing side, or null without one.
export function initiatorSide(snapshot: ResolutionSnapshot): TestedSide | null {
  const test = snapshot.tests[0];
  if (!test || !snapshot.opposition) return null;
  return {
    name: snapshot.shooter?.name ?? snapshot.source.itemName,
    tn: test.tn,
    roll: test.roll,
    success: test.outcome === "success",
    critical: test.critical,
    degrees: test.degrees,
    margin: test.tn - test.roll,
    modifier: snapshot.opposition.characteristicModifier,
  };
}

// The card's named responses in authored order: each with a Test option,
// and an Opposed one only against an initiating Test.
export function namedMethods(snapshot: ResolutionSnapshot): { id: string; name: string; resolution: "opposed" | "resistance" }[] {
  const opposable = initiatorSide(snapshot) !== null;
  return snapshot.responses.named
    .filter((r) => r.options.length > 0 && (r.resolution === "resistance" || opposable))
    .map((r) => ({ id: r.id, name: r.name, resolution: r.resolution }));
}

// The response's target number: the prepared Test with its bonus, the
// Situational Modifier and the chosen Conditionals.
export function namedTarget(method: Pick<ResponseMethod, "value" | "contributions" | "conditionals">, situational: number, label: string): { tn: number | null; contributions: Contribution[] } {
  const target = methodTarget(method);
  if (target === null) return { tn: null, contributions: [] };
  const contributions = [...method.contributions, ...(situational !== 0 ? [{ label, value: situational }] : []), ...(method.conditionals ?? [])];
  return { tn: target + situational, contributions };
}

// One Test, rolled once.
export async function rollNamed(
  snapshot: ResolutionSnapshot,
  method: ResponseMethod,
  input: { name: string; test: string; tn: number; contributions: readonly Contribution[] },
  dice: ResponseDice,
): Promise<NamedAttempt> {
  const initiator = method.resolution === "opposed" ? initiatorSide(snapshot) : null;
  if (method.resolution === "opposed" && !initiator) throw new Error("An Opposed response needs an initiating Test");
  const roll = await dice.d100();
  const judged = resolveAttackTest(roll, { ordinary: input.tn, target: input.tn, called: false }, method.critical, method.characteristicModifier);
  const responder: TestedSide = {
    name: input.name,
    tn: input.tn,
    roll,
    success: judged.outcome === "success",
    critical: judged.critical,
    degrees: judged.degrees,
    margin: judged.margin,
    modifier: method.characteristicModifier,
  };
  const facts = { responseId: method.responseId, name: method.label, resolution: method.resolution, test: input.test, contributions: input.contributions.map((c) => ({ ...c })), responder, initiator };
  if (!initiator) return { ...facts, outcome: responder.success ? "resisted" : "unresisted", reason: responder.success ? "resisted" : "failed", rolloff: [] };
  const side = (s: TestedSide): Side => ({ success: s.success, critical: s.critical, degrees: s.degrees, modifier: s.modifier });
  const result = await oppose({ ...side(initiator), hit: initiator.success }, side(responder), dice.d10);
  return {
    ...facts,
    outcome: result.won ? "won" : !responder.success && !initiator.success ? "neither" : "lost",
    reason: result.reason,
    rolloff: result.rolloff.map((r) => ({ initiator: r.attack, responder: r.defense })),
  };
}

// Whether the response succeeded: it won, or resisted.
export const responseSucceeded = (attempt: Pick<NamedAttempt, "outcome">): boolean => attempt.outcome === "won" || attempt.outcome === "resisted";

// Whether Apply Damage starts included after it: only a won opposition
// starts it excluded. Resistance never cancels damage by itself.
export const damageAfter = (attempt: Pick<NamedAttempt, "outcome">): boolean => attempt.outcome !== "won";

// The one confirmed event it establishes, for its own response's Effects:
// scoped to this responder and execution, identified by its card.
export function namedEvent(attempt: NamedAttempt, responder: RecipientRef, card: string): ConfirmedEvent {
  return { kind: "response", responseId: attempt.responseId, success: responseSucceeded(attempt), target: recipientKey(responder), test: 1, rounds: [], attempt: card };
}

// What a response card keeps of its execution: enough to apply its damage
// and Effects after the original card and its source are gone, reduced to
// this responder. No other recipient is ever named in it.
export function namedSnapshot(snapshot: ResolutionSnapshot, responder: RecipientRef): ResolutionSnapshot {
  return { ...snapshot, recipients: [responder], tests: snapshot.tests.map((t) => ({ ...t, target: null })) };
}

export type NamedResponseFlag = {
  version: 1;
  id: string;
  source: { messageId: string; execution: string };
  responder: RecipientRef;
  mode: string;
  attempt: NamedAttempt;
  snapshot: ResolutionSnapshot;
};

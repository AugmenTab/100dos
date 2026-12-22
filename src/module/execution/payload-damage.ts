import { DAMAGE_TYPES, type DamageType, isDamageType } from "../items/damage.js";
import { type RunReport, type ShieldWrite } from "./apply-damage-run.js";
import { type DamageWrites, damageWrites } from "./apply-damage.js";
import { type DamageEvent, type DefenderState, type SequenceResult, applyDirect, resolveSequence, sameResult } from "./damage-engine.js";
import type { ConfirmedEvent } from "./deliveries.js";
import type { DeliveryLine } from "../chat/action-card-view.js";
import type { ResolutionSnapshot, RolledPayload } from "./resolution.js";

// ── Applying a non-Attack payload's damage (Phase 19.9), pure ───────────
//
// One recipient's share of a use's one damage roll. Nothing says where it
// lands, so nothing is invented:
//
//   Direct    past every Energy Shield and all DR; Pierce doesn't matter;
//             Temporary Wounds first, then Wounds, below 0 if need be. No
//             location, so no Special Damage and nothing embeds.
//   Location  a main location chosen on this recipient's own anatomy, then
//             exactly the damage calculation an Attack's hit takes. Without
//             one it is blocked; it never falls back to Direct.
//
// The damage and (in Location) Pierce start at what was rolled and may be
// corrected to nonnegative whole numbers; the original dice stay as rolled
// for the rules that read them. Damage confirmed here is damage, never a
// hit: no Attack happened.

export type DamageMode = "direct" | "location";

export type PayloadDraft = { include: boolean; mode: DamageMode; damage: string; pierce: string; location: string | null };

const FACES = { d5: 5, d10: 10 } as const;
export const PAYLOAD_KEY = "1.1";

// The damage a card rolled, or null: an older card, healing, withheld on
// failure, or none. A rolled zero is still a roll.
export function rolledDamage(snapshot: ResolutionSnapshot): RolledPayload | null {
  const payload = snapshot.payload;
  return payload?.state === "rolled" && payload.kind === "damage" ? payload : null;
}

export const initialPayloadDraft = (payload: RolledPayload, include: boolean): PayloadDraft => ({
  include,
  mode: "direct",
  damage: String(Math.max(0, payload.total)),
  pierce: String(Math.max(0, payload.pierce)),
  location: null,
});

// Reset: the frozen figures; the choices stay.
export const resetPayloadDraft = (draft: PayloadDraft, payload: RolledPayload): PayloadDraft => {
  const { damage, pierce } = initialPayloadDraft(payload, draft.include);
  return { ...draft, damage, pierce };
};

const whole = (value: string): number | null => {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
};

export type PayloadProblem = "excluded" | "damage" | "pierce" | "anatomy" | "location" | "unprotected";

export type PayloadPlan = {
  problem: PayloadProblem | null;
  event: DamageEvent | null;
  // The recipient unchanged when excluded or blocked.
  result: SequenceResult;
};

export function planPayload(state: DefenderState, payload: RolledPayload, draft: PayloadDraft): PayloadPlan {
  const none = (problem: PayloadProblem, event: DamageEvent | null = null, result: SequenceResult = { start: state, end: state, costs: [] }): PayloadPlan => ({ problem, event, result });
  if (!draft.include) return none("excluded");
  const damage = whole(draft.damage);
  if (damage === null) return none("damage");
  const direct = draft.mode === "direct";
  // Pierce is never read in Direct, a correction made in Location included.
  const pierce = direct ? 0 : whole(draft.pierce);
  if (pierce === null) return none("pierce");
  const types = payload.types.filter(isDamageType) as DamageType[];
  const event: DamageEvent = {
    key: PAYLOAD_KEY,
    test: 1,
    hit: 1,
    part: null,
    damage,
    dice: [...payload.dice],
    faces: FACES[payload.die],
    pierce,
    types: types.length ? types : ["universal"],
    rules: Object.fromEntries((payload.rules ?? []).map((r) => [r.id, r.value ?? true])),
    bonus: payload.specialDamage,
    kinetic: null,
    location: direct ? null : draft.location,
    zone: null,
  };
  if (direct) {
    const { state: end, cost } = applyDirect(state, event);
    return { problem: null, event, result: { start: state, end, costs: [cost] } };
  }
  if (state.locations.length === 0) return none("anatomy", event);
  if (!draft.location || !state.locations.some((l) => l.key === draft.location)) return none("location", event);
  const result = resolveSequence(state, [event]);
  const problem = result.costs[0]!.problem;
  return problem ? none(problem, event, result) : { problem: null, event, result };
}

// The damage it confirms: only Wounds actually lost (Temporary Wounds
// included), the same condition an Attack's damage has. Never a hit.
export function payloadEvents(plan: PayloadPlan, target: string): ConfirmedEvent[] {
  const lost = plan.problem === null ? (plan.result.costs[0]?.woundsLost ?? 0) : 0;
  return lost > 0 ? [{ kind: "damage", test: 1, hit: 1, target, round: null }] : [];
}

export const damageTypeKeys = (payload: RolledPayload): string[] => (payload.types.filter(isDamageType) as DamageType[]).map((t) => DAMAGE_TYPES[t]);

// ── The one application ──────────────────────────────────────────────────

export type PayloadPorts = {
  read(): DefenderState | null;
  shields(edits: DamageWrites["shields"]): Promise<ShieldWrite>;
  wounds(writes: Pick<DamageWrites, "wounds" | "temp">): Promise<boolean>;
  deliver(events: ConfirmedEvent[]): Promise<DeliveryLine[]>;
};

// Re-reads the recipient, and writes only what was reviewed: shields, then
// Wounds, then the Effects its damage delivers. The first write that fails
// stops the rest, and both what was written and what wasn't are reported.
export async function runPayloadDamage(
  input: { payload: RolledPayload; draft: PayloadDraft; reviewed: SequenceResult; recipient: string; owesEffects: (event: ConfirmedEvent) => boolean },
  ports: PayloadPorts,
): Promise<RunReport> {
  const committed: RunReport["committed"] = [];
  let attempted = false;
  let step = "read";
  let events: ConfirmedEvent[] = [];
  let costs: RunReport["costs"] = [];
  const report = (outcome: RunReport["outcome"], parts: Partial<RunReport> = {}): RunReport => ({ outcome, committed, outstanding: [], attempted, attention: [], blast: [], costs, special: [], ...parts });
  const fail = (at: string) => {
    const wounds = at === "shields" && writes && (writes.wounds || writes.temp) ? ["wounds"] : [];
    return report(committed.length ? "partial" : "failed", { outstanding: [at, ...wounds, ...(at !== "effects" && events.some(input.owesEffects) ? ["effects"] : [])] });
  };
  let writes: DamageWrites | null = null;
  try {
    const live = ports.read();
    if (!live) return report("gone");
    const plan = planPayload(live, input.payload, input.draft);
    if (plan.problem === "excluded") return report("nothing");
    if (plan.problem) return report("location");
    if (!sameResult(input.reviewed, plan.result)) return report("stale");
    events = payloadEvents(plan, input.recipient);
    writes = damageWrites(plan.result);
    if (writes.shields.length) {
      step = "shields";
      attempted = true;
      const result = await ports.shields(writes.shields);
      if (result === "conflict") {
        attempted = false;
        return report("stale");
      }
      if (result !== "applied" && result !== "unchanged") return fail("shields");
      committed.push({ kind: "shields", stage: 0 });
    }
    if (writes.wounds || writes.temp) {
      step = "wounds";
      attempted = true;
      if (!(await ports.wounds(writes))) {
        // Refused with nothing before it: nothing was written at all.
        if (committed.length === 0) attempted = false;
        return fail("wounds");
      }
      committed.push({ kind: "wounds", stage: 0 });
    }
    costs = plan.result.costs;
    step = "effects";
    const lines = events.length ? await ports.deliver(events) : [];
    if (lines.some((l) => l.state === "applied")) committed.push({ kind: "effects" });
    return report("applied", { attention: lines.filter((l) => l.state === "manual" || l.state === "failed") });
  } catch (error) {
    console.error("100DOS | Apply Damage stopped", error);
    return fail(step);
  }
}

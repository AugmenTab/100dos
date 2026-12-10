import type { PcDerivation } from "./derivation/prepare-pc.js";
import { type EligibleShieldSource, prospectivePrimaryStatistics } from "./derivation/energy-shields.js";
import { derivationLabels } from "./derivation/labels.js";
import { gameText } from "./derivation/foundry-adapter.js";
import type { EnergyShieldState, EnergyShieldsSource } from "./energy-shield.js";
import {
  type ShieldDecision,
  type ShieldPlanningInput,
  type ShieldResolution,
  adjustShields,
  reconcileShields,
  refreshShields,
  selectPrimaryShield,
  shieldDecision,
  shieldStateDiff,
} from "./energy-shield-lifecycle.js";

// ── Energy Shield lifecycle: the Foundry side ───────────────────────────
//
// Shield state follows Item operations (acquisition, activation, equip,
// containment, grant links, Race and Soldier Type selection, grant edits,
// deletion, Gear exhaustion), however they arrive. One operation often
// cascades (a parent's activation updates its children; a Race selection
// deactivates the old one), so the Item lifecycle marks each write's start
// and end on the initiating client, and the Actor is reconciled once the
// cascade settles:
//   - the first write of a burst records which sources were eligible
//     before it (the baseline), from the prepared Actor;
//   - when no write is pending, a short quiet period later, the prepared
//     Actor's sources are compared with the baseline: what's new was
//     introduced by this operation (the pure plan's `introduced`);
//   - a needed decision is asked once for the whole burst, then the plan
//     is written as one Actor update touching only what changed.
// A write that never completes (refused) is given up on after a while, so
// a burst can't stall forever. Reconciliations of one Actor run one at a
// time. Preparation and rendering never prompt or write.

const QUIET_MS = 60;
const STALL_MS = 3000;

type Burst = { baseline: ReadonlySet<string>; pending: number; last: number; timer: ReturnType<typeof setTimeout> | null };

const bursts = new WeakMap<Actor, Burst>();
const queues = new WeakMap<Actor, Promise<void>>();

type ShieldActor = Actor & { derivation?: PcDerivation };

// The answer to a decision, from whoever asks the user (the sheet layer
// registers the dialog; see registerShieldDecisionPrompt).
export type ShieldDecisionPrompt = (actor: Actor, decision: ShieldDecision, input: ShieldPlanningInput) => Promise<ShieldResolution | null>;

let prompt: ShieldDecisionPrompt = async () => null;

export function registerShieldDecisionPrompt(handler: ShieldDecisionPrompt): void {
  prompt = handler;
}

function shieldActor(actor: Actor | null | undefined): ShieldActor | null {
  return actor && actor.type === "pc" ? (actor as ShieldActor) : null;
}

function eligibleIds(actor: ShieldActor): Set<string> {
  return new Set((actor.derivation?.collection.energyShields ?? []).map((source) => source.itemId));
}

// Called by an Item write's pre-hook on the initiating client.
export function beginShieldOperation(owner: Actor | null | undefined): void {
  const actor = shieldActor(owner);
  if (!actor) return;
  let burst = bursts.get(actor);
  if (!burst) {
    burst = { baseline: eligibleIds(actor), pending: 0, last: Date.now(), timer: null };
    bursts.set(actor, burst);
  }
  burst.pending += 1;
  burst.last = Date.now();
  schedule(actor, burst);
}

// Called by an Item write's post-hook on the initiating client.
export function endShieldOperation(owner: Actor | null | undefined): void {
  const actor = shieldActor(owner);
  const burst = actor ? bursts.get(actor) : undefined;
  if (!actor || !burst) return;
  burst.pending = Math.max(0, burst.pending - 1);
  burst.last = Date.now();
  schedule(actor, burst);
}

function schedule(actor: ShieldActor, burst: Burst): void {
  if (burst.timer !== null) clearTimeout(burst.timer);
  burst.timer = setTimeout(() => settle(actor), QUIET_MS);
}

function settle(actor: ShieldActor): void {
  const burst = bursts.get(actor);
  if (!burst) return;
  burst.timer = null;
  if (burst.pending > 0 && Date.now() - burst.last < STALL_MS) {
    schedule(actor, burst);
    return;
  }
  bursts.delete(actor);
  enqueue(actor, () => reconcileActor(actor, burst.baseline));
}

function enqueue(actor: ShieldActor, task: () => Promise<void>): Promise<void> {
  const next = (queues.get(actor) ?? Promise.resolve()).then(task).catch((error: unknown) => console.error("100DOS | Energy Shield reconciliation failed", error));
  queues.set(actor, next);
  return next;
}

// A newly created Actor, on its creating client. Created without shield
// state, every eligible source is new, as if acquired in one operation
// (one exclusive is selected, several candidates ask). Created with state
// (a duplicate, an exported Actor), it keeps it: nothing is introduced,
// and only sources without state start at their baselines.
export function reconcileCreatedActor(created: Actor): void {
  const actor = shieldActor(created);
  if (!actor) return;
  const state = storedState(actor);
  const fresh = state.primarySourceId === null && Object.keys(state.sources).length === 0;
  void enqueue(actor, () => reconcileActor(actor, fresh ? new Set() : eligibleIds(actor)));
}

// Resolves once every queued reconciliation of the Actor has finished.
export function shieldReconciliationSettled(actor: Actor): Promise<void> {
  return queues.get(actor) ?? Promise.resolve();
}

function storedState(actor: ShieldActor): EnergyShieldsSource {
  return (actor.toObject().system as { energyShields: EnergyShieldsSource }).energyShields;
}

// The planning input for the Actor as prepared now.
export function shieldPlanningInput(actor: Actor, introduced: ReadonlySet<string> = new Set()): ShieldPlanningInput | null {
  const shielded = shieldActor(actor);
  const derivation = shielded?.derivation;
  if (!shielded || !derivation) return null;
  const context = { changes: derivation.collection.changes, scope: derivation.characteristics.scope, labels: derivationLabels(gameText()) };
  const eligible = derivation.collection.energyShields;
  return {
    state: storedState(shielded),
    eligible,
    introduced: new Set([...introduced].filter((id) => eligible.some((source) => source.itemId === id))),
    primaryMaximum: (source: EligibleShieldSource) => prospectivePrimaryStatistics(source, context).integrity.value,
  };
}

// Whether this is the Actor as stored: a world Actor, or a token's own.
// During creation, embedded Items can see a not-yet-stored copy.
function isStoredActor(actor: Actor): boolean {
  return (actor as Actor & { isToken?: boolean }).isToken === true || game.actors.get(actor.id) === actor;
}

async function reconcileActor(actor: ShieldActor, baseline: ReadonlySet<string>): Promise<void> {
  if (!actor.isOwner || !isStoredActor(actor)) return;
  const introduced = new Set([...eligibleIds(actor)].filter((id) => !baseline.has(id)));
  const first = shieldPlanningInput(actor, introduced);
  if (!first) return;
  const decision = shieldDecision(first);
  const resolution = decision ? await prompt(actor, decision, first) : null;
  // Plan from the Actor as it is now: the prompt may have waited a while.
  const input = shieldPlanningInput(actor, introduced);
  if (input) await writeShieldState(actor, input.state, reconcileShields(input, resolution));
}

// Writes the difference between two states as one Actor update. Sources
// the plan keeps unchanged are not written, so nothing overwrites a
// concurrent manual adjustment with a stale copy.
export async function writeShieldState(actor: Actor, before: EnergyShieldsSource, after: EnergyShieldsSource): Promise<boolean> {
  const diff = shieldStateDiff(before, after);
  if (!diff) return false;
  const sources: Record<string, EnergyShieldState | foundry.data.operators.ForcedDeletion> = { ...diff.set };
  for (const id of diff.remove) sources[id] = new foundry.data.operators.ForcedDeletion();
  const update: Record<string, unknown> = { "system.energyShields.sources": sources };
  if (diff.primarySourceId !== undefined) update["system.energyShields.primarySourceId"] = diff.primarySourceId;
  await actor.update(update);
  return true;
}

// The manual refresh (the Dashboard's control, and later the Combat
// tab's): every participating source, or only those named, whose Rate
// isn't zero returns to its resolved maximum with no remaining delay. One
// Actor update; nothing is selected, activated or authored.
export async function refreshEnergyShields(actor: Actor, itemIds?: readonly string[]): Promise<boolean> {
  const shielded = shieldActor(actor);
  const stage = shielded?.derivation?.energyShields;
  if (!shielded || !stage) return false;
  await shieldReconciliationSettled(shielded);
  const participants = [...(stage.primary ? [stage.primary] : []), ...stage.overshields]
    .filter((source) => !itemIds || itemIds.includes(source.itemId))
    .map((source) => ({ itemId: source.itemId, maximum: source.maximum.value, rechargeRate: source.rechargeRate.value }));
  const before = storedState(shielded);
  return writeShieldState(shielded, before, refreshShields(before, participants));
}

// The source-management dialog's answer, as one Actor update: the primary
// chosen (a declined exclusive source starts at its baseline; a promoted
// Overshield keeps its state), then each contributing source's manual
// Integrity and remaining delay.
export async function manageEnergyShields(actor: Actor, primary: string | null, edits: Readonly<Record<string, Partial<EnergyShieldState>>>): Promise<boolean> {
  await shieldReconciliationSettled(actor);
  const input = shieldPlanningInput(actor);
  if (!input) return false;
  const selected = primary !== null && primary !== input.state.primarySourceId ? (selectPrimaryShield(input, primary) ?? input.state) : input.state;
  return writeShieldState(actor, input.state, adjustShields(selected, edits));
}

// An explicit choice of primary (the source-management dialog, an owned
// Item's sheet): a declined exclusive source, or an Overshield promoted
// without replenishing it.
export async function selectPrimaryEnergyShield(actor: Actor, itemId: string): Promise<boolean> {
  await shieldReconciliationSettled(actor);
  const input = shieldPlanningInput(actor);
  const next = input ? selectPrimaryShield(input, itemId) : null;
  if (!input || !next) return false;
  return writeShieldState(actor, input.state, next);
}

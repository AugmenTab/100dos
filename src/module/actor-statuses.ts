import type { PcSystem } from "./actors/pc.js";
import { type EffectData, durationReading, grantedStatuses } from "./items/effect.js";
import { type MedicalSource, medicalStateUpdate } from "./medical.js";
import { CONTROL_STATUSES, type ControlStatusId, type StatusId, isControlStatus, isStatusId } from "./status.js";
import {
  CONTROL_TRACKER_IDS,
  ITEM_TRACKER_ID,
  MANAGED_TRACKER,
  type SourceEntry,
  type StatusSource,
  controlRemaining,
  controlTrackerData,
  controlTransition,
  groupStatusSources,
  itemTrackerData,
  nativeRemaining,
  planClear,
  planLegacyReconcile,
  trackerFlag,
} from "./status-grants.js";

// The Foundry side of Status membership (status-grants.ts): reading an
// Actor's sources, toggling a Status from the palette or Token HUD, and
// the writes that create trackers. Every write here is made by the client
// whose user asked for the change.

type Control = (typeof CONTROL_STATUSES)[ControlStatusId];

const systemId = () => game.system.id;

function medicalOf(actor: Actor): MedicalSource {
  return (actor.system as PcSystem).medical;
}

// Every Status the Actor has, with each one's sources, in palette order.
export function statusSources(actor: Actor): Map<StatusId, StatusSource[]> {
  const entries: SourceEntry[] = [];
  const medical = medicalOf(actor);
  for (const effect of actor.effects) {
    if (!effect.active) continue;
    const flag = trackerFlag(effect, systemId());
    if (flag?.kind === "control") {
      entries.push({ status: flag.status, source: { kind: "control", control: CONTROL_STATUSES[flag.status], state: medical[CONTROL_STATUSES[flag.status]].state, remaining: controlRemaining(flag.status, medical) } });
      continue;
    }
    if (flag) continue;
    for (const status of effect.statuses) {
      if (isStatusId(status)) entries.push({ status, source: { kind: "manual", effectId: effect.id, label: effect.name, remaining: nativeRemaining(effect.duration) } });
    }
  }
  for (const item of actor.items) {
    for (const effect of item.effects) {
      if (!effect.active || trackerFlag(effect, systemId())?.kind !== "item") continue;
      const remaining = durationReading((item.system as EffectData).duration);
      for (const status of effect.statuses) {
        if (isStatusId(status)) entries.push({ status, source: { kind: "item", itemId: item.id, label: item.name, remaining } });
      }
    }
  }
  return groupStatusSources(entries);
}

// Hands a pre-Phase 18 manual Bleeding Out, Unconscious or Choking effect
// to its control (planLegacyReconcile): the control's state, with its
// episode rules and tracker, is written before the old effect is deleted,
// so the Status never drops in between. Run for every PC when the world
// loads (by the designated GM), and by an owner on first use: opening the
// sheet, or recording a control. Returns whether anything was written.
export async function reconcileLegacyControlStatuses(actor: Actor): Promise<boolean> {
  if (actor.type !== "pc" || !actor.isOwner) return false;
  const effects = Array.from(actor.effects).map((effect) => ({ id: effect.id, disabled: effect.disabled, statuses: [...effect.statuses], tracker: trackerFlag(effect, systemId()) !== null }));
  const system = actor.system as PcSystem;
  const plan = planLegacyReconcile(effects, system.medical);
  if (!plan) return false;
  let medical: MedicalSource = system.medical;
  const update: Record<string, unknown> = {};
  for (const { control, state } of plan.states) {
    const changes = medicalStateUpdate(medical, control, state, system.medical.statistics?.breathCapacity?.value ?? null);
    if (!changes) continue;
    medical = { ...medical, [control]: { ...medical[control], state } } as MedicalSource;
    for (const [path, value] of Object.entries(changes)) update[`system.medical.${path}`] = value;
  }
  await ensureControlTrackers(actor, medical);
  if (Object.keys(update).length) await actor.update(update);
  // Another client reconciling at the same moment may have deleted some.
  const present = plan.deletions.filter((id) => actor.effects.get(id));
  if (present.length) {
    try {
      await actor.deleteEmbeddedDocuments("ActiveEffect", present);
    } catch (error) {
      if (plan.deletions.some((id) => actor.effects.get(id))) throw error;
    }
  }
  return true;
}

// The world's PCs and the unlinked tokens of every Scene (a synthetic
// Actor holds its own effects), reconciled once when the world loads.
export async function reconcileWorldLegacyControlStatuses(): Promise<number> {
  const actors: Actor[] = [...game.actors];
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens) {
      if (!token.actorLink && token.actor) actors.push(token.actor);
    }
  }
  let reconciled = 0;
  for (const actor of actors) {
    if (await reconcileLegacyControlStatuses(actor)) reconciled += 1;
  }
  return reconciled;
}

// Records a new state on one Medical control, with its episode rules
// (medicalStateUpdate), making the control's tracker first if its Status
// needs one. Returns whether anything was written.
export async function setMedicalState(actor: Actor, control: Control, state: string): Promise<boolean> {
  await reconcileLegacyControlStatuses(actor);
  const system = actor.system as PcSystem;
  const update = medicalStateUpdate(system.medical, control, state, system.medical.statistics?.breathCapacity?.value ?? null);
  if (!update) return false;
  await ensureControlTrackers(actor, { ...system.medical, [control]: { ...system.medical[control], state } } as MedicalSource);
  await actor.update(Object.fromEntries(Object.entries(update).map(([path, value]) => [`system.medical.${path}`, value])));
  return true;
}

// The control trackers a state needs and the Actor lacks. A tracker, once
// made, stays (suppressed while its control rests), so this writes at most
// once per control per Actor.
export async function ensureControlTrackers(actor: Actor, medical: MedicalSource = medicalOf(actor)): Promise<void> {
  if (!actor.isOwner) return;
  const missing = (Object.keys(CONTROL_TRACKER_IDS) as ControlStatusId[]).filter((status) => {
    if (actor.effects.get(CONTROL_TRACKER_IDS[status])) return false;
    switch (status) {
      case "bleedingOut":
        return medical.bleedout.state === "active";
      case "unconscious":
        return medical.consciousness.state !== "conscious";
      case "choking":
        return medical.respiration.state === "choking";
    }
  });
  if (!missing.length) return;
  const data = missing.map((status) => controlTrackerData(systemId(), status, game.i18n.localize(`DOS100.status.${status}`)));
  await createOnce(() => actor.createEmbeddedDocuments("ActiveEffect", data, { keepId: true, [MANAGED_TRACKER]: true, animate: false }), () => missing.every((status) => actor.effects.get(CONTROL_TRACKER_IDS[status])));
}

// A tracker's fixed id makes a second creation fail: two clients that made
// the same change at once race, and the one that loses finds the tracker
// already there, which is all either wanted.
async function createOnce(create: () => Promise<unknown>, exists: () => boolean): Promise<void> {
  try {
    await create();
  } catch (error) {
    if (!exists()) throw error;
  }
}

// Whether an Effect Item holds its tracker.
export function hasItemTracker(item: Item): boolean {
  return Array.from(item.effects).some((effect) => trackerFlag(effect, systemId())?.kind === "item");
}

// The tracker an Effect Item that grants Statuses must hold. Made once
// (on creation it rides in the creation itself; see Dos100Item).
export async function ensureItemTracker(item: Item): Promise<void> {
  if (item.type !== "effect" || !item.isOwner || hasItemTracker(item)) return;
  if (!grantedStatuses(item.system as { statuses?: unknown[] }).length) return;
  await createOnce(() => item.createEmbeddedDocuments("ActiveEffect", [itemTrackerData(systemId(), item.name, item.img)], { keepId: true, [MANAGED_TRACKER]: true, animate: false }), () => hasItemTracker(item));
}

export function itemTrackerCreateData(name: string, img: string): Record<string, unknown> {
  return itemTrackerData(systemId(), name, img);
}

export { ITEM_TRACKER_ID };

type CoreToggle = (statusId: string, options: { active?: boolean; overlay?: boolean }) => Promise<unknown>;

// A Status toggled from the palette or the Token HUD. Enabling adds a
// manual contribution unless one exists (a mapped Status enters its
// control's state; Comatose already counts as Unconscious). Clearing
// removes every manual contribution and keeps Item grants, naming them
// when the Status stays on because of them.
export async function toggleStatus(actor: Actor, statusId: StatusId, options: { active?: boolean; overlay?: boolean }, core: CoreToggle): Promise<unknown> {
  if (!actor.isOwner) return undefined;
  const sources = statusSources(actor).get(statusId) ?? [];
  const enable = options.active ?? sources.length === 0;
  const medical = medicalOf(actor);
  if (enable) {
    if (sources.some((source) => source.kind !== "item")) return true;
    if (isControlStatus(statusId)) {
      const transition = controlTransition(statusId, true, medical);
      if (transition) await setMedicalState(actor, transition.control, transition.state);
      return true;
    }
    return core(statusId, { active: true, overlay: options.overlay ?? false });
  }
  const plan = planClear(sources);
  if (plan.manual.length) {
    if (isControlStatus(statusId)) {
      const transition = controlTransition(statusId, false, medical);
      if (transition) await setMedicalState(actor, transition.control, transition.state);
    }
    // The Actor's own single-Status effects for it (core's toggle makes
    // exactly these): an ordinary Status's, or one made for a mapped Status
    // before it had a control. An effect carrying other Statuses too is
    // left alone, as core's toggle leaves it.
    const native = plan.manual.flatMap((source) => (source.kind === "manual" && actor.effects.get(source.effectId)?.statuses.size === 1 ? [source.effectId] : []));
    if (native.length) await actor.deleteEmbeddedDocuments("ActiveEffect", native);
  }
  if (plan.remainingItems.length) {
    const status = game.i18n.localize(`DOS100.status.${statusId}`);
    ui.notifications?.info(game.i18n.format("DOS100.status.grantedBy", { status, sources: new Intl.ListFormat(game.i18n.lang, { type: "conjunction" }).format(plan.remainingItems) }));
  }
  return plan.manual.length ? false : undefined;
}

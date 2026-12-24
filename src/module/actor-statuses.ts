import type { PcSystem } from "./actors/pc.js";
import type { Dos100Item } from "./documents/item.js";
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
      const remaining = durationReading((item.system as EffectData).duration, (item as Dos100Item).usesScope);
      for (const status of effect.statuses) {
        if (isStatusId(status)) entries.push({ status, source: { kind: "item", itemId: item.id, label: item.name, remaining } });
      }
    }
  }
  return groupStatusSources(entries);
}

// Records a new state on one Medical control, with its episode rules
// (medicalStateUpdate), making the control's tracker first if its Status
// needs one. Returns whether anything was written.
export async function setMedicalState(actor: Actor, control: Control, state: string): Promise<boolean> {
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
// removes the toggle's own contribution: the control's state, or core's
// single-Status effects for an ordinary Status. A mapped Status is never
// stored as a native toggle (enabling it records the control), so any
// native effect carrying one is authored: it is its own source and stays,
// with Item grants; the notice names whatever keeps the Status on.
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
  const manualEffects = plan.manual.flatMap((source) => (source.kind === "manual" ? [source] : []));
  const kept: string[] = [];
  let removed = false;
  if (isControlStatus(statusId)) {
    // The control rests; nothing native is deleted.
    const transition = controlTransition(statusId, false, medical);
    if (transition) removed = await setMedicalState(actor, transition.control, transition.state);
    for (const source of manualEffects) kept.push(source.label);
  } else {
    // The Actor's own single-Status effects for it, which core's toggle
    // makes and clears; an effect carrying other Statuses too is left
    // alone, as core's toggle leaves it.
    const native = manualEffects.flatMap((source) => (actor.effects.get(source.effectId)?.statuses.size === 1 ? [source.effectId] : []));
    if (native.length) await actor.deleteEmbeddedDocuments("ActiveEffect", native);
    removed = native.length > 0;
  }
  const remaining = [...kept, ...plan.remainingItems];
  if (remaining.length) {
    const status = game.i18n.localize(`DOS100.status.${statusId}`);
    ui.notifications?.info(game.i18n.format("DOS100.status.grantedBy", { status, sources: new Intl.ListFormat(game.i18n.lang, { type: "conjunction" }).format(remaining) }));
  }
  return removed ? false : undefined;
}

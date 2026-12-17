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
  legacyControlStatus,
  type NativeEffect,
  nativeRemaining,
  planClear,
  planLegacyReconcile,
  type StatusName,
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

// An Actor's own native effect as stored, for telling core's plain toggle
// from an authored effect (legacyControlStatus). Read from the source, so
// nothing a preparation adds or suppresses is mistaken for what was saved.
function nativeEffect(effect: ActiveEffect): NativeEffect {
  const source = effect.toObject() as {
    name?: string;
    disabled?: boolean;
    statuses?: string[];
    system?: { changes?: unknown[] };
    duration?: { value?: number | null };
    origin?: string | null;
    description?: string | null;
  };
  return {
    id: effect.id,
    name: source.name ?? "",
    disabled: source.disabled === true,
    statuses: [...new Set(source.statuses ?? [])],
    tracker: trackerFlag(effect, systemId()) !== null,
    changes: source.system?.changes?.length ?? 0,
    duration: typeof source.duration?.value === "number" ? source.duration.value : null,
    origin: source.origin || null,
    description: source.description ?? "",
  };
}

const statusNames: StatusName = (status) => [game.i18n.localize(`DOS100.status.${status}`), `DOS100.status.${status}`];

// Whether this effect is core's plain toggle for a mapped Status, the only
// kind the controls take over or clear (legacyControlStatus).
function isLegacyToggle(effect: ActiveEffect | undefined): boolean {
  return effect !== undefined && legacyControlStatus(nativeEffect(effect), statusNames) !== null;
}

// Hands a pre-Phase 18 manual Bleeding Out, Unconscious or Choking toggle
// to its control (planLegacyReconcile): the control's state, with its
// episode rules and tracker, is written before the old toggle is deleted,
// so the Status never drops in between. An authored effect carrying the
// Status is never a toggle and stays its own source. Run for every PC when
// the world loads (by the designated GM), and by an owner on first use:
// opening the sheet, or recording a control. Returns whether anything was
// written.
export async function reconcileLegacyControlStatuses(actor: Actor): Promise<boolean> {
  if (actor.type !== "pc" || !actor.isOwner) return false;
  const effects = Array.from(actor.effects).map(nativeEffect);
  const system = actor.system as PcSystem;
  const plan = planLegacyReconcile(effects, system.medical, statusNames);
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
  await deleteLegacyToggles(actor, plan.deletions);
  return true;
}

// Deletes the listed toggles that are still plain toggles now, after the
// writes awaited before it: one edited meanwhile (given a timer, a Change
// or a new name) has become an authored effect and stays. Another client
// deleting the same toggle at the same moment is no failure.
async function deleteLegacyToggles(actor: Actor, ids: readonly string[]): Promise<void> {
  const present = ids.filter((id) => isLegacyToggle(actor.effects.get(id)));
  if (!present.length) return;
  try {
    await actor.deleteEmbeddedDocuments("ActiveEffect", present);
  } catch (error) {
    if (present.some((id) => actor.effects.get(id))) throw error;
  }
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
// removes the toggle's own contribution: the control's state, or core's
// single-Status effects for an ordinary Status. A mapped Status's
// authored effect (a timer, a Change, a name of its own; see
// legacyControlStatus) is its own source, and stays with Item grants; the
// notice names whatever keeps the Status on.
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
    // The control rests (recording a control first hands any plain toggle
    // to it); only a plain toggle of the Status is deleted, after
    // checking it again. An authored effect stays a source.
    const transition = controlTransition(statusId, false, medical);
    if (transition) removed = await setMedicalState(actor, transition.control, transition.state);
    const toggles = manualEffects.filter((source) => isLegacyToggle(actor.effects.get(source.effectId)));
    await deleteLegacyToggles(actor, toggles.map((source) => source.effectId));
    removed ||= toggles.length > 0;
    for (const source of manualEffects) if (actor.effects.get(source.effectId)) kept.push(source.label);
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

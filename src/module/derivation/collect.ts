import type { ChangeData, ConditionalChangeData, ChangeTarget, ConditionalNoteTarget } from "../change.js";
import { isChangeTarget } from "../change-targets.js";
import { isConditionalNoteTarget } from "../conditional-note-targets.js";
import { type ContainmentGraph, type ContainmentItem, containmentGraph, isStored } from "../items/containment.js";
import { type GearStacking, isExhausted } from "../items/gear-stacking.js";
import { ACTIONS_ITEM_TYPES, ACTIVE_ITEM_TYPES } from "../items/item-types.js";
import { PHYSICAL_ITEM_TYPES, activationState } from "../items/physical-item.js";
import type { ActionData, Actions } from "../items/action.js";
import { energyShieldGrantOf } from "../energy-shield.js";
import { type Sense, type SenseRef, sensesOf } from "../sense.js";
import { type Defense, defensesOf } from "../defense.js";
import { storedModifier } from "./conditional-notes.js";
import type { Diagnostics } from "./diagnostics.js";
import type { EligibleShieldSource } from "./energy-shields.js";

// ── Collection ──────────────────────────────────────────────────────────
//
// The first stage of every Actor preparation: one walk of the Actor's
// owned Items, which records everything later stages need, so no later
// stage looks at the Item collection again. Relationships (containment,
// grants, selections) are resolved after every Item has been seen, so the
// result never depends on the order Foundry hands Items over.
//
// Pure: it reads plain views (CollectableItem) and builds a fresh result
// every run. Keeping all Items for authoring and presentation is separate
// from deciding which ones contribute.

// What collection needs of one owned Item: its identity, its prepared
// system data, and the instantiated grant relationship recorded in its
// flags (see grant-relationships.ts).
export type CollectableItem = ContainmentItem & {
  img: string;
  grant: {
    grantedBy: string | null;
    childItemIds: readonly string[];
    supplementItemIds: readonly string[];
  };
};

// A computed Change with its owner. The source label is the owning Item's
// name at collection time; identity is the Item id and Change id, never
// the name, so two Items with one name stay distinct.
export type CollectedChange = ChangeData & { itemId: string; sourceLabel: string };

export type CollectedConditionalNote = ConditionalChangeData & { itemId: string; sourceLabel: string };

export type ChangeIndex = ReadonlyMap<ChangeTarget, readonly CollectedChange[]>;

export type ConditionalNoteIndex = ReadonlyMap<ConditionalNoteTarget, readonly CollectedConditionalNote[]>;

export type CollectedAction = {
  itemId: string;
  actionId: string;
  action: ActionData;
};

export type CompositionSelection =
  | { status: "none" }
  | { status: "selected"; item: CollectableItem }
  // More than one is active, so none is the selection; nothing is picked.
  | { status: "conflict"; items: readonly CollectableItem[] };

export type ActorCollection = {
  itemsById: ReadonlyMap<string, CollectableItem>;
  // Every owned Item by type, each bucket by name then id.
  itemsByType: ReadonlyMap<string, readonly CollectableItem[]>;
  race: CompositionSelection;
  soldierType: CompositionSelection;
  // Active, contributing Templates, by name then id.
  templates: readonly CollectableItem[];
  // Every physical Item, as the containment graph reads them.
  physical: readonly CollectableItem[];
  graph: ContainmentGraph;
  // Items whose Changes, Conditional Notes and advances apply.
  contributing: ReadonlySet<string>;
  // Items whose Actions may be used now: not deactivated by their own
  // state, and not depleted. A granted child is usable only while its
  // granting parent is active (contributes): a child of an unequipped,
  // stored or uncarried Weapon isn't, though the Weapon itself is.
  // Possession isn't availability; retrieval and action economy are
  // execution's concern.
  usable: ReadonlySet<string>;
  // Contributing Items that are Equipment or Armor benefits: a physical
  // Item itself, or a contributing reciprocal child of one, at any depth.
  // A supplement linked to a physical Item isn't one; it doesn't follow its
  // parent's activation. AGI 0 keeps only these Items' movement Changes.
  equipment: ReadonlySet<string>;
  // Contributing, equipped Armor (never stored).
  equippedArmor: readonly CollectableItem[];
  actions: readonly CollectedAction[];
  // Items with the shared Actions `pinned` flag, whether usable or not.
  pinned: readonly CollectableItem[];
  // Contributing Items' Energy Shield grants, by Item id: the sources
  // available to the Actor, whether or not one is selected.
  energyShields: readonly EligibleShieldSource[];
  changes: ChangeIndex;
  conditionalNotes: ConditionalNoteIndex;
  // Every Sense of a contributing Item, by Item then Sense order, and
  // whether it is in effect: a passive one always, a selectable one only
  // while it is the Actor's selection.
  senses: readonly CollectedSense[];
  // The stored selection, if it names an available selectable Sense;
  // otherwise null, and `staleSense` says it named something unavailable
  // (left for the lifecycle to clear; preparation never writes).
  selectedSense: SenseRef | null;
  staleSense: boolean;
  // Every Defense of a contributing Item (an active Effect included), by
  // Item then Defense order.
  defenses: readonly CollectedDefense[];
};

export type CollectedSense = { itemId: string; sourceLabel: string; sense: Sense; effective: boolean };

export type CollectedDefense = { itemId: string; sourceLabel: string; defense: Defense };

const byNameThenId = (a: CollectableItem, b: CollectableItem) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

const byOwnerThenChange = (a: { itemId: string; id: string }, b: { itemId: string; id: string }) =>
  a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

function ownActivation(item: CollectableItem, graph: ContainmentGraph): { contributes: boolean; usable: boolean } {
  const system = item.system as { active?: unknown; equipped?: unknown; carried?: unknown; stacking?: GearStacking };
  if (ACTIVE_ITEM_TYPES.has(item.type)) {
    const active = system.active === true;
    return { contributes: active, usable: active };
  }
  if (PHYSICAL_ITEM_TYPES.has(item.type)) {
    const depleted = !!system.stacking && isExhausted(system.stacking);
    const stored = isStored(graph, item.id);
    // Something left behind (not carried) can't be worn or wielded, even if
    // its equipped flag was never cleared.
    const worn = system.equipped === true && system.carried !== false;
    return { contributes: worn && !stored && !depleted, usable: !depleted };
  }
  // Stamps and anything without an activation contract never contribute.
  return { contributes: false, usable: false };
}

// The Item that really grants this one as a child (a reciprocal
// relationship), or null. A supplement doesn't follow its parent's
// activation, so it isn't gated by it. `childSets` indexes each parent's
// child ids once, so a parent with many children is checked in constant
// time per child.
export function childParent(
  item: CollectableItem,
  itemsById: ReadonlyMap<string, CollectableItem>,
  childSets: Map<string, ReadonlySet<string>> = new Map(),
): CollectableItem | null {
  const parentId = item.grant.grantedBy;
  if (!parentId) return null;
  const parent = itemsById.get(parentId);
  if (!parent) return null;
  let children = childSets.get(parent.id);
  if (!children) {
    children = new Set(parent.grant.childItemIds);
    childSets.set(parent.id, children);
  }
  return children.has(item.id) ? parent : null;
}

// The Item above this one that keeps it from counting, whatever its own
// switch: the nearest that is itself off (or, though equipped, isn't
// carried or is stored), not one only held off in turn. Null when what is
// above it counts.
export function suppressor(item: CollectableItem, { itemsById, contributing }: Pick<ActorCollection, "itemsById" | "contributing">): CollectableItem | null {
  const seen = new Set([item.id]);
  let holder: CollectableItem | null = null;
  for (let above = childParent(item, itemsById); above && !seen.has(above.id) && !contributing.has(above.id); above = childParent(above, itemsById)) {
    seen.add(above.id);
    holder = above;
    if (activationState(above.type, above.system as { active?: boolean; equipped?: boolean }) !== true) break;
  }
  return holder;
}

function selection(candidates: readonly CollectableItem[], type: string, diagnostics: Diagnostics): CompositionSelection {
  const active = candidates.filter((item) => (item.system as { active?: unknown }).active === true);
  if (active.length === 0) return { status: "none" };
  if (active.length === 1) return { status: "selected", item: active[0]! };
  for (const item of active) diagnostics.push({ code: "compositionConflict", itemId: item.id, target: type });
  return { status: "conflict", items: active };
}

export function collectActorItems(source: Iterable<CollectableItem>, diagnostics: Diagnostics, selectedSense: SenseRef | null = null): ActorCollection {
  const itemsById = new Map<string, CollectableItem>();
  const buckets = new Map<string, CollectableItem[]>();
  const physical: CollectableItem[] = [];

  // The one walk of the Actor's Items.
  for (const item of source) {
    itemsById.set(item.id, item);
    const bucket = buckets.get(item.type);
    if (bucket) bucket.push(item);
    else buckets.set(item.type, [item]);
    if (PHYSICAL_ITEM_TYPES.has(item.type)) physical.push(item);
  }
  for (const bucket of buckets.values()) bucket.sort(byNameThenId);

  const graph = containmentGraph(physical);
  const race = selection(buckets.get("race") ?? [], "race", diagnostics);
  const soldierType = selection(buckets.get("soldierType") ?? [], "soldierType", diagnostics);
  const selected = new Set<string>();
  if (race.status === "selected") selected.add(race.item.id);
  if (soldierType.status === "selected") selected.add(soldierType.item.id);

  // Contribution follows the Item's own state and, for a child, its
  // parent's, up the chain. A child's Actions follow the parent's
  // activation (contribution), not merely the parent's own usability.
  // Equipment provenance follows the same chain: a child is an Equipment
  // benefit when its parent is a physical Item or one in turn.
  // Memoized; a grant loop deactivates its members.
  type Resolved = { contributes: boolean; usable: boolean; equipment: boolean };
  const childSets = new Map<string, ReadonlySet<string>>();
  const state = new Map<string, Resolved | "visiting">();
  const resolve = (item: CollectableItem): Resolved => {
    const known = state.get(item.id);
    if (known === "visiting") {
      diagnostics.push({ code: "grantCycle", itemId: item.id });
      return { contributes: false, usable: false, equipment: false };
    }
    if (known) return known;
    state.set(item.id, "visiting");
    let own = ownActivation(item, graph);
    // Of the exclusive types, only the selection contributes.
    if (item.type === "race" || item.type === "soldierType") own = { contributes: own.contributes && selected.has(item.id), usable: own.usable && selected.has(item.id) };
    const physicalItem = PHYSICAL_ITEM_TYPES.has(item.type);
    const parent = childParent(item, itemsById, childSets);
    const result: Resolved = parent
      ? (() => {
          const above = resolve(parent);
          const contributes = own.contributes && above.contributes;
          return { contributes, usable: own.usable && above.contributes, equipment: contributes && (physicalItem || above.equipment) };
        })()
      : { ...own, equipment: own.contributes && physicalItem };
    state.set(item.id, result);
    return result;
  };

  const contributing = new Set<string>();
  const usable = new Set<string>();
  const equipment = new Set<string>();
  const changes = new Map<ChangeTarget, CollectedChange[]>();
  const conditionalNotes = new Map<ConditionalNoteTarget, CollectedConditionalNote[]>();
  const actions: CollectedAction[] = [];
  const pinned: CollectableItem[] = [];
  const equippedArmor: CollectableItem[] = [];
  const templates: CollectableItem[] = [];
  const energyShields: EligibleShieldSource[] = [];
  const senses: CollectedSense[] = [];
  const defenses: CollectedDefense[] = [];

  // A computed Change or Conditional Note into its index. A Sense's carry
  // the Sense id in theirs, so they never collide with the Item's own (or
  // another Sense's) and stay traceable to the Sense.
  const indexChange = (change: ChangeData, itemId: string, sourceLabel: string, idPrefix: string) => {
    if (!change.enabled) return;
    if (!isChangeTarget(change.target)) {
      diagnostics.push({ code: "invalidChangeTarget", itemId, changeId: change.id, target: change.target });
      return;
    }
    if (change.mode !== "add" && change.mode !== "set") {
      diagnostics.push({ code: "invalidChangeMode", itemId, changeId: change.id, target: change.target, detail: String(change.mode) });
      return;
    }
    const list = changes.get(change.target) ?? [];
    list.push({ ...change, id: idPrefix + change.id, itemId, sourceLabel });
    changes.set(change.target, list);
  };
  const indexNote = (note: ConditionalChangeData, itemId: string, sourceLabel: string, idPrefix: string) => {
    if (!note.enabled) return;
    if (!isConditionalNoteTarget(note.target)) {
      diagnostics.push({ code: "invalidNoteTarget", itemId, changeId: note.id, target: note.target });
      return;
    }
    const list = conditionalNotes.get(note.target) ?? [];
    list.push({ ...note, modifier: storedModifier(note.modifier), id: idPrefix + note.id, itemId, sourceLabel });
    conditionalNotes.set(note.target, list);
  };

  for (const item of itemsById.values()) {
    const status = resolve(item);
    const system = item.system as { changes?: { computed?: ChangeData[]; conditional?: ConditionalChangeData[] }; actions?: Actions };
    if (ACTIONS_ITEM_TYPES.has(item.type) && system.actions) {
      if (system.actions.pinned) pinned.push(item);
      if (status.usable) for (const [actionId, action] of Object.entries(system.actions.items)) actions.push({ itemId: item.id, actionId, action });
    }
    if (status.usable) usable.add(item.id);
    if (!status.contributes) continue;
    contributing.add(item.id);
    if (status.equipment) equipment.add(item.id);
    if (item.type === "template") templates.push(item);
    if (item.type === "armor") equippedArmor.push(item);
    const shield = energyShieldGrantOf(item.system);
    if (shield) energyShields.push({ itemId: item.id, name: item.name, img: item.img, grant: shield });
    for (const change of system.changes?.computed ?? []) indexChange(change, item.id, item.name, "");
    for (const note of system.changes?.conditional ?? []) indexNote(note, item.id, item.name, "");
    for (const sense of sensesOf(item.system)) senses.push({ itemId: item.id, sourceLabel: item.name, sense, effective: sense.activation === "passive" });
    for (const defense of defensesOf(item.system)) defenses.push({ itemId: item.id, sourceLabel: item.name, defense });
  }

  // The selection, if it still names an available selectable Sense. A
  // stale one is none: ordinary vision, never a guess at a replacement.
  const chosen = selectedSense ? senses.find((s) => s.itemId === selectedSense.itemId && s.sense.id === selectedSense.senseId && s.sense.activation === "selectable") : undefined;
  if (chosen) chosen.effective = true;
  for (const { itemId, sourceLabel, sense, effective } of senses) {
    if (!effective) continue;
    const prefix = `sense.${sense.id}.`;
    const label = `${sourceLabel}: ${sense.name}`;
    for (const change of sense.changes?.computed ?? []) indexChange(change, itemId, label, prefix);
    for (const note of sense.changes?.conditional ?? []) indexNote(note, itemId, label, prefix);
  }
  for (const list of changes.values()) list.sort(byOwnerThenChange);
  for (const list of conditionalNotes.values()) list.sort(byOwnerThenChange);
  templates.sort(byNameThenId);
  equippedArmor.sort(byNameThenId);
  pinned.sort(byNameThenId);
  energyShields.sort((a, b) => a.itemId.localeCompare(b.itemId));

  return {
    itemsById,
    itemsByType: buckets,
    race,
    soldierType,
    templates,
    physical,
    graph,
    contributing,
    usable,
    equipment,
    equippedArmor,
    actions,
    pinned,
    energyShields,
    changes,
    conditionalNotes,
    senses,
    selectedSense: chosen ? { itemId: chosen.itemId, senseId: chosen.sense.id } : null,
    staleSense: selectedSense !== null && !chosen,
    defenses,
  };
}

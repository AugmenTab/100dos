// A stable projection of a preparation's collection and containment
// stages (derivation/collection.ts, containment), for comparison with
// semantic.ts.
//
// The stages themselves hold whole Item documents and Maps, keyed and
// ordered by the Actor's collection order. Their Item data is already
// compared through the export; what they add, and what this keeps, is
// what preparation decided about those Items:
//
//  - per Item: its effective activation inputs (active, carried,
//    equipped) and its grant relationships as collected (grantedBy,
//    childItemIds, supplementItemIds);
//  - the composition selections (Race, Soldier Type) and every derived
//    Item list: Templates, physical Items, the contributing and usable
//    Items (effective activation), equipment, equipped Armor, pinned
//    Items and Actions;
//  - every collected Change and Conditional Note with its source and
//    owning Item, the collected Energy Shields, Senses and Defenses, and
//    the Sense selection;
//  - containment: each physical Item's parent and holder, each
//    Container's children, the containment diagnostics and Containers.
//
// Lists are named so that semantic.ts compares them as multisets; Item
// ids are left as they are, for semantic.ts to map.

import { type Json, type JsonObject, isObject } from "./semantic.js";

const ids = (list: Json | undefined): Json[] =>
  Array.isArray(list)
    ? list.map((entry) => (isObject(entry) ? (entry.id ?? null) : entry))
    : [];

function selection(value: Json | undefined): Json {
  if (!isObject(value)) return value ?? null;
  const { item, ...rest } = value;
  return { ...rest, itemId: isObject(item) ? (item.id ?? null) : null };
}

// A keyed collection of lists (Changes by target) as one flat list.
function flatten(value: Json | undefined): Json[] {
  return isObject(value)
    ? Object.values(value).flatMap((list) => (Array.isArray(list) ? list : []))
    : [];
}

export function collectedState(
  collection: JsonObject,
  containment: JsonObject,
): JsonObject {
  const items: JsonObject = {};
  for (const [id, item] of Object.entries(
    (collection.itemsById as JsonObject | undefined) ?? {},
  )) {
    if (!isObject(item)) continue;
    const system = isObject(item.system) ? item.system : {};
    const grant = isObject(item.grant) ? item.grant : {};
    items[id] = {
      type: item.type ?? null,
      name: item.name ?? null,
      active: system.active ?? null,
      carried: system.carried ?? null,
      equipped: system.equipped ?? null,
      grantedBy: grant.grantedBy ?? null,
      childItemIds: grant.childItemIds ?? [],
      supplementItemIds: grant.supplementItemIds ?? [],
    };
  }
  const graph = isObject(containment.graph) ? containment.graph : {};
  return {
    items,
    race: selection(collection.race),
    soldierType: selection(collection.soldierType),
    templateItems: ids(collection.templates),
    physicalItems: ids(collection.physical),
    contributingItems: ids(collection.contributing),
    usableItems: ids(collection.usable),
    equipmentItems: ids(collection.equipment),
    equippedArmorItems: ids(collection.equippedArmor),
    pinnedItems: ids(collection.pinned),
    collectedActions: (collection.actions as Json[] | undefined) ?? [],
    collectedChanges: flatten(collection.changes),
    collectedConditionalNotes: flatten(collection.conditionalNotes),
    collectedEnergyShields:
      (collection.energyShields as Json[] | undefined) ?? [],
    collectedSenses: (collection.senses as Json[] | undefined) ?? [],
    collectedDefenses: (collection.defenses as Json[] | undefined) ?? [],
    selectedSense: collection.selectedSense ?? null,
    staleSense: collection.staleSense ?? null,
    containment: {
      graphItems: Object.keys(isObject(graph.items) ? graph.items : {}),
      parent: graph.parent ?? {},
      holder: graph.holder ?? {},
      children: graph.children ?? {},
      diagnostics: graph.diagnostics ?? {},
      containers: containment.containers ?? {},
    },
  };
}

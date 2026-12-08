import type { CollectableItem } from "./collect.js";
import type { DerivationText } from "./prepare-pc.js";

// The Foundry boundary of the derivation: plain views of Items, and the
// game's localization. Everything past here is pure.

function stringList(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

export function collectableItem(item: Item, systemId: string): CollectableItem {
  const grantedBy = item.getFlag(systemId, "grantedBy");
  return {
    id: item.id,
    type: item.type,
    name: item.name,
    img: item.img ?? "",
    system: item.system,
    grant: {
      grantedBy: typeof grantedBy === "string" && grantedBy !== "" ? grantedBy : null,
      childItemIds: stringList(item.getFlag(systemId, "childItemIds")),
      supplementItemIds: stringList(item.getFlag(systemId, "supplementItemIds")),
    },
  };
}

// Views each Item as it is reached, so the collection is walked once.
export function* collectableItems(items: Iterable<Item>, systemId: string): Generator<CollectableItem> {
  for (const item of items) yield collectableItem(item, systemId);
}

export function gameText(): DerivationText {
  const i18n = typeof game !== "undefined" ? game.i18n : undefined;
  if (!i18n) return { localize: (key) => key, format: (key) => key, number: (value) => String(value) };
  return {
    localize: (key) => i18n.localize(key),
    format: (key, data) => i18n.format(key, data),
    number: (value) => value.toLocaleString(i18n.lang),
  };
}

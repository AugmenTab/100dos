import type { ContainmentItem } from "./containment.js";

declare global {
  interface Game {
    items: Collection<Item> & { readonly contents: Item[] };
    packs: Collection<CompendiumCollection>;
  }
}

// The Foundry document collection an Item belongs to, which is the scope
// of its containment: an Actor's embedded Items, the world's Items, or one
// Item compendium. A containment reference only means anything inside it.
export type ItemCollectionRef =
  | { kind: "actor"; actor: Actor }
  | { kind: "world" }
  | { kind: "pack"; pack: string };

export function collectionRef(item: Item): ItemCollectionRef {
  if (item.parent) return { kind: "actor", actor: item.parent };
  if (item.pack) return { kind: "pack", pack: item.pack };
  return { kind: "world" };
}

export function sameCollection(a: ItemCollectionRef, b: ItemCollectionRef): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "actor") return a.actor.uuid === (b as { actor: Actor }).actor.uuid;
  if (a.kind === "pack") return a.pack === (b as { pack: string }).pack;
  return true;
}

// The database operation options that address a collection.
export function operationTarget(ref: ItemCollectionRef): { parent?: Actor; pack?: string } {
  if (ref.kind === "actor") return { parent: ref.actor };
  if (ref.kind === "pack") return { pack: ref.pack };
  return {};
}

export function compendium(ref: ItemCollectionRef): CompendiumCollection | null {
  return ref.kind === "pack" ? (game.packs.get(ref.pack) ?? null) : null;
}

function view(item: Item): ContainmentItem {
  return { id: item.id, type: item.type, name: item.name, img: item.img, system: item.system };
}

// The collection's Items as plain views, enough to resolve its containment
// graph. A compendium's unloaded documents are represented by their index
// entries, which carry each Item's type, `system.containerId` and Weapon
// ammunition (see registerContainmentIndexFields); loaded documents are
// used whole, so their prepared Weight and Price are available too.
export function collectionItems(ref: ItemCollectionRef): ContainmentItem[] {
  if (ref.kind === "actor") return Array.from(ref.actor.items).map(view);
  if (ref.kind === "world") return Array.from(game.items).map(view);
  const pack = game.packs.get(ref.pack);
  if (!pack) return [];
  const loaded = new Map<string, ContainmentItem>();
  for (const item of pack.contents) loaded.set(item.id, view(item));
  const result: ContainmentItem[] = [...loaded.values()];
  for (const entry of pack.index) {
    if (loaded.has(entry._id)) continue;
    result.push({ id: entry._id, type: entry.type ?? "", name: entry.name ?? "", img: entry.img ?? "", system: entry.system ?? {} });
  }
  return result;
}

// The documents with the given ids, loading them from a compendium if
// needed, so their prepared physical figures can be read.
export async function collectionDocuments(ref: ItemCollectionRef, ids: string[]): Promise<Item[]> {
  if (ids.length === 0) return [];
  if (ref.kind === "actor") return ids.flatMap((id) => ref.actor.items.get(id) ?? []);
  if (ref.kind === "world") return ids.flatMap((id) => game.items.get(id) ?? []);
  const pack = game.packs.get(ref.pack);
  if (!pack) return [];
  const missing = ids.filter((id) => !pack.get(id));
  if (missing.length > 0) await pack.getDocuments({ _id__in: missing });
  return ids.flatMap((id) => pack.get(id) ?? []);
}

// The uuid of the collection's Item with this id, loaded or not.
export function collectionItemUuid(ref: ItemCollectionRef, id: string): string {
  if (ref.kind === "actor") return `${ref.actor.uuid}.Item.${id}`;
  if (ref.kind === "pack") return `Compendium.${ref.pack}.Item.${id}`;
  return `Item.${id}`;
}

export function collectionDocument(ref: ItemCollectionRef, id: string): Item | undefined {
  if (ref.kind === "actor") return ref.actor.items.get(id);
  if (ref.kind === "world") return game.items.get(id);
  return game.packs.get(ref.pack)?.get(id);
}

// Whether the current User may write to the collection: own the Actor,
// create world Items, or own an unlocked compendium.
export function canModifyCollection(ref: ItemCollectionRef): boolean {
  if (ref.kind === "actor") return ref.actor.isOwner;
  if (ref.kind === "world") return game.user?.isGM === true || Item.canUserCreate(game.user as unknown as User);
  const pack = game.packs.get(ref.pack);
  return !!pack && !pack.locked && pack.testUserPermission(game.user as unknown as User, "OWNER");
}

// The index fields a compendium needs so its containment can be resolved
// without loading every document.
export function registerContainmentIndexFields(): void {
  const fields = CONFIG.Item.compendiumIndexFields;
  for (const field of ["system.containerId", "system.ammunition"]) if (!fields.includes(field)) fields.push(field);
}

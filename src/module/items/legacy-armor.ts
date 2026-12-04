// Phase 01 and 02 Armor had a `quantity`. Phase 03 Armor is an individual
// object, so its schema no longer holds one. A stored quantity of exactly
// 1 means one object and needs nothing. Any other count would change what
// the Item represents if it were dropped, so it is kept, before the schema
// prunes it, in the `legacyQuantity` flag. The Armor sheet then asks the
// author to resolve it: split the stack into that many Armor Items, or
// keep one. Resolving writes the flag as 1, which marks it settled even
// though the server still stores the old `system.quantity` (the client's
// schema can't delete a field it no longer has).

export const LEGACY_QUANTITY_FLAG = "legacyQuantity";

type ItemSource = { type?: unknown; system?: unknown; flags?: unknown };

// For Dos100Item.migrateData, on whole stored data only (never an update
// diff). Mutates and returns the source; running it again, or on what it
// returned, changes nothing.
export function migrateLegacyArmorSource<T extends ItemSource>(source: T, systemId: string): T {
  if (source.type !== "armor" || source.system === null || typeof source.system !== "object") return source;
  const quantity = (source.system as Record<string, unknown>)["quantity"];
  if (typeof quantity !== "number" || quantity === 1) return source;
  const flags = (source.flags !== null && typeof source.flags === "object" ? source.flags : {}) as Record<string, Record<string, unknown> | undefined>;
  const scope = flags[systemId] ?? {};
  // Already recorded, or already resolved: the stored quantity is stale.
  if (scope[LEGACY_QUANTITY_FLAG] !== undefined) return source;
  flags[systemId] = { ...scope, [LEGACY_QUANTITY_FLAG]: Math.max(0, Math.trunc(quantity)) };
  source.flags = flags;
  return source;
}

// The unresolved legacy count of an Armor Item, or null when there is
// nothing to resolve.
export function pendingLegacyQuantity(flagValue: unknown): number | null {
  return typeof flagValue === "number" && flagValue !== 1 ? flagValue : null;
}

// Creation data for the extra Armor Items a legacy stack of `quantity`
// becomes. The original stays as the first; each copy is an independent
// object with the same authored data, settled, and recorded as a duplicate
// so it takes an identifier of its own.
export function legacyStackCopies(
  source: Record<string, unknown>,
  quantity: number,
  systemId: string,
  sourceUuid: string,
): Record<string, unknown>[] {
  const count = Math.max(0, quantity - 1);
  return Array.from({ length: count }, () => {
    const copy = JSON.parse(JSON.stringify(source)) as Record<string, unknown>;
    delete copy["_id"];
    const flags = (copy["flags"] ?? {}) as Record<string, Record<string, unknown> | undefined>;
    // Links belong to the original: a copy never points at its children.
    const scope: Record<string, unknown> = { ...(flags[systemId] ?? {}), [LEGACY_QUANTITY_FLAG]: 1 };
    delete scope["childItemIds"];
    delete scope["supplementItemIds"];
    flags[systemId] = scope;
    copy["flags"] = flags;
    copy["_stats"] = { ...(copy["_stats"] as Record<string, unknown> | undefined), duplicateSource: sourceUuid };
    return copy;
  });
}

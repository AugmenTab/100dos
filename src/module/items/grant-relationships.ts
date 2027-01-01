// Grant relationships between Items owned by one Actor. A parent lists the
// Items it owns in its `childItemIds` and `supplementItemIds` flags, and
// each of those names the parent in its own `grantedBy`. These describe
// documents that exist on one Actor, not the authored Item: an authored
// grant is a definition in `system.grants`, which becomes a new document
// whenever the Item is created on an Actor.

// Flags (in the system's scope) that record instantiated relationships.
// `_grantSlot` is bookkeeping left by the grant creation that matched each
// new document back to its definition.
export const GRANT_RELATIONSHIP_FLAGS = ["childItemIds", "supplementItemIds", "grantedBy", "_grantSlot", "childChoicesKept"] as const;

// Set on an inactive parent whose children's `active` are their own
// choices. An inactive parent without it comes from 0.1.0-alpha.1, which
// switched every child off with its parent: those children's choices are
// unknown, so activating it switches them on, as alpha.1 did.
export const CHILD_CHOICES_KEPT = "childChoicesKept";

// The creation data for an independent copy of an Item: a deep copy of
// `source` with every instantiated relationship removed, so the copy
// neither points at the original's children nor claims the original's
// parent. Authored data (grant definitions, Actions, Changes) and every
// other flag are kept. Never mutates `source`. A copy that should belong
// to a new parent is given its `grantedBy` afterwards, by whoever creates
// that relationship.
export function independentItemCopy<T extends Record<string, unknown>>(source: T, systemId: string): T {
  const copy = JSON.parse(JSON.stringify(source)) as T;
  const flags = copy["flags"] as Record<string, Record<string, unknown> | undefined> | undefined;
  const scope = flags?.[systemId];
  if (!flags || !scope || typeof scope !== "object") return copy;
  for (const key of GRANT_RELATIONSHIP_FLAGS) delete scope[key];
  if (Object.keys(scope).length === 0) delete flags[systemId];
  return copy;
}

// Whether `source` carries any instantiated relationship.
export function hasGrantRelationships(source: { flags?: unknown }, systemId: string): boolean {
  const scope = (source.flags as Record<string, Record<string, unknown> | undefined> | undefined)?.[systemId];
  return !!scope && GRANT_RELATIONSHIP_FLAGS.some((key) => key in scope);
}

type Sibling = { grantedBy: unknown };

// The ids, of those a parent lists, that are really its own: Items that
// exist and name it as their granting parent. A listed id that names
// another parent (a stale or copied reference) is never the parent's to
// activate, deactivate or delete.
export function ownedGrantIds(parentId: string, listed: readonly string[] | undefined, lookup: (id: string) => Sibling | undefined): string[] {
  return (listed ?? []).filter((id, index, all) => all.indexOf(id) === index && lookup(id)?.grantedBy === parentId);
}

// Whether `parentId` really grants `childId`: the child names the parent,
// and the parent lists the child.
export function isReciprocalGrant(
  childId: string,
  grantedBy: unknown,
  parentId: string,
  parentLists: { childItemIds?: readonly string[]; supplementItemIds?: readonly string[] },
): boolean {
  if (grantedBy !== parentId) return false;
  return (parentLists.childItemIds ?? []).includes(childId) || (parentLists.supplementItemIds ?? []).includes(childId);
}

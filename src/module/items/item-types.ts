// Item type groupings, kept free of Foundry so pure modules (the Actor
// derivation, its tests) can use them. Dos100Item re-exports them.

// Character-composition Item types: built on the shared BaseItemData
// (Changes, child links, activation) without Actions, and not themselves
// linkable as another Item's children/supplements. Their Actions come from
// linked child Items.
export const COMPOSITION_ITEM_TYPES = new Set(["template", "race", "soldierType"]);

// Item types whose system data carries the shared Actions structure —
// checked explicitly rather than duck-typed, since not every Item type
// has (or will have) one.
export const ACTIONS_ITEM_TYPES = new Set(["ability", "trait", "effect", "armor", "gear", "weapon", "container"]);

// Item types whose shared Actions pool is quantity-backed (see
// actionsField's `quantityUses`): a discriminated object that may be
// Single, which a stack of that type then consumes.
export const QUANTITY_USES_ITEM_TYPES = new Set(["gear"]);

// Item types that can be linked as children/supplements in the Link tab.
export const ABSTRACT_ITEM_TYPES = new Set(["ability", "trait", "effect"]);

// Item types whose contribution is switched by their own `system.active`.
// Stamps (Skill, Education) have no activation and never contribute.
export const ACTIVE_ITEM_TYPES = new Set([...ABSTRACT_ITEM_TYPES, ...COMPOSITION_ITEM_TYPES]);

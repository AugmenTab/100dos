import { type Changes, changesField } from "../change.js";
import { type Actions, type OrdinaryActionsPoolUses, type QuantityActionsPoolUses, actionsField, migrateActionsSource } from "./action.js";
import { type GrantData, grantsField } from "./grants.js";
import { type Identifier } from "../identifier.js";
import { type EnergyShieldGrant, energyShieldGrantField } from "../energy-shield.js";
import { type Sense, sensesField } from "../sense.js";
import { type Defense, defensesField } from "../defense.js";

export type { Identifier };
export type Tag = string;

// The data every non-Stamp Item type shares: description, tags, its stable
// identifier, its Changes, the child/supplement Items it grants, and the
// Energy Shield it supplies (null for none). It carries no activation
// state of its own — abstract Items add `active` (activeField), physical
// Items add `carried`/`equipped` (see physical-item.ts), and nothing
// carries both. A grant contributes through the Item's own activation and
// grant relationships, like its Changes.
export type BaseItemData = {
  description: string;
  tags: Tag[];
  identifier: Identifier;
  changes: Changes;
  grants: GrantData[];
  energyShield: EnergyShieldGrant | null;
  // The Senses it grants (see sense.ts), contributing like its Changes.
  senses: Sense[];
  // The Defenses it grants (see defense.ts), contributing likewise.
  defenses: Defense[];
};

// BaseItemData plus Actions. Not exclusive to abstract Items: Weapons carry
// Actions too, and so do Armor and Gear. Only a type with a quantity to
// consume (Gear) widens its shared pool to QuantityActionsPoolUses.
export type ActionItemData<Uses extends QuantityActionsPoolUses = OrdinaryActionsPoolUses> = BaseItemData & {
  actions: Actions<Uses>;
};

export function baseItemFields() {
  const { ArrayField, StringField } = foundry.data.fields;
  return {
    description: new StringField({ required: true, initial: "" }),
    tags: new ArrayField(new StringField({ required: true, blank: false })),
    identifier: new StringField({ required: true, initial: "" }),
    changes: changesField(),
    grants: grantsField(),
    energyShield: energyShieldGrantField(),
    senses: sensesField(),
    defenses: defensesField(),
  };
}

// Only Weapons may author an Action whose range is inherited from the
// owning Weapon; every other Action-bearing type rejects it. Only Gear's
// shared pool may be quantity-backed (`quantityUses`).
export function actionItemFields(options: { weaponRange?: boolean; quantityUses?: boolean } = {}) {
  return {
    ...baseItemFields(),
    actions: actionsField(options),
  };
}

// Brings the Actions of an Action-bearing Item's source up to date. For a
// TypeDataModel's migrateData.
export function migrateActionItemSource(source: Record<string, unknown>): Record<string, unknown> {
  migrateActionsSource(source["actions"]);
  return source;
}

// The explicit activation field of an abstract Item. Its default differs by
// type (an Effect starts inactive), so each type states it.
export function activeField(initial: boolean) {
  const { BooleanField } = foundry.data.fields;
  return new BooleanField({ required: true, initial });
}

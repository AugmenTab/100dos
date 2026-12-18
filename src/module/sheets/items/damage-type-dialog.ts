import { type Dos100Item } from "../../documents/item.js";
import { DAMAGE_TYPES, DAMAGE_TYPE_TAGS, normalizeDamageTypes, type DamageType } from "../../items/action.js";
import { ChoiceSetDialog } from "./choice-set-dialog.js";

// An Action's Damage Types, chosen from every type, saved normalized.
export class DamageTypeDialog extends ChoiceSetDialog {
  constructor(item: Dos100Item, actionId: string, currentTypes: DamageType[], options?: Partial<Record<string, unknown>>) {
    const choices = (Object.entries(DAMAGE_TYPES) as [DamageType, string][]).map(([value, label]) => ({
      value,
      label,
      tag: DAMAGE_TYPE_TAGS[value],
      selected: currentTypes.includes(value),
    }));
    const save = (values: string[]) => item.update({ [`system.actions.items.${actionId}.damage.types`]: normalizeDamageTypes(values as DamageType[]) });
    super(choices, save, { window: { title: "DOS100.item.damageTypeDialog.title" }, ...options });
  }
}

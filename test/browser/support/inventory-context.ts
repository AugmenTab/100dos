// Context shape mirrors PcActorSheet._prepareContext()'s Inventory output
// (actors/pc/inventory.hbs). Weapon, Armor, Gear, Ammunition and Magazine
// rows come from the same pure row builders the sheet uses.
import {
  type Encumbrance,
  type EncumbranceBand,
  type EncumbranceThreshold,
} from "../../../src/module/encumbrance.js";
import {
  type InventoryItem,
  ammunitionRows,
  armorRows,
  gearRows,
  magazineRows,
  weaponRows,
} from "../../../src/module/sheets/actors/weapon-inventory-context.js";
import { containerInventoryRows, rootInventoryItems } from "../../../src/module/sheets/actors/container-inventory-context.js";

function zeroThreshold(): EncumbranceThreshold {
  return { value: 0, contributions: [] };
}

export function buildInventoryContext(overrides: {
  encumbrance?: Pick<Encumbrance, "carried" | "felt" | "total">;
  encumbranceBands?: EncumbranceBand[];
  financesCarried?: number;
  thresholds?: { carry?: number; lift?: number; push?: number };
  // Weapons, Armor, Gear, Ammunition and Magazines, rendered through the
  // same pure row builders PcActorSheet uses.
  items?: InventoryItem[];
  // Containers the reader has expanded in the Containers section.
  expanded?: string[];
} = {}) {
  const all = overrides.items ?? [];
  // As the sheet does: type tables list root Items only.
  const items = rootInventoryItems(all);
  return {
    sheetId: "browser-tier-sheet",
    tabs: { primary: { inventory: { active: true } } },
    actor: {
      system: {
        encumbrance: {
          carried: overrides.encumbrance?.carried ?? 0,
          felt: overrides.encumbrance?.felt ?? 0,
          total: overrides.encumbrance?.total ?? 0,
          thresholds: {
            base: {
              carry: overrides.thresholds?.carry !== undefined ? { value: overrides.thresholds.carry, contributions: [{ label: "Base", value: overrides.thresholds.carry }] } : zeroThreshold(),
              lift: overrides.thresholds?.lift !== undefined ? { value: overrides.thresholds.lift, contributions: [{ label: "Base", value: overrides.thresholds.lift }] } : zeroThreshold(),
              push: overrides.thresholds?.push !== undefined ? { value: overrides.thresholds.push, contributions: [] } : zeroThreshold(),
            },
          },
        },
        finances: { carried: overrides.financesCarried ?? 0 },
      },
    },
    encumbranceBands: overrides.encumbranceBands ?? [],
    armorItems: armorRows(items),
    gearItems: gearRows(items),
    weaponItems: weaponRows(items),
    ammunitionItems: ammunitionRows(items),
    magazineItems: magazineRows(items),
    containerItems: containerInventoryRows(all, new Set(overrides.expanded ?? [])),
  };
}

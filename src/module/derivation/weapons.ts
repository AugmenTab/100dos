import type { MagazineData } from "../items/magazine.js";
import type { ReloadTime } from "../items/reload-time.js";
import { type WeaponAmmunition, installedMagazineId } from "../items/weapon-ammunition.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { ActorCollection } from "./collect.js";
import type { DerivationLabels } from "./labels.js";
import { type PreparedReload, prepareReload } from "./reload.js";

// ── Weapons ─────────────────────────────────────────────────────────────
//
// Per-Weapon statistics that belong to the Weapon rather than one of its
// Attacks: for now its reload with the Magazine actually installed
// (reload.ts). Every owned Weapon is prepared, equipped or not.

export type PreparedWeapon = {
  itemId: string;
  magazineId: string | null;
  reload: PreparedReload;
};

type WeaponSystem = { nickname?: string; ammunition?: WeaponAmmunition; reloadTime?: ReloadTime | null };

export function prepareWeapons(collection: ActorCollection, stage: CharacteristicStage, labels: DerivationLabels): PreparedWeapon[] {
  return (collection.itemsByType.get("weapon") ?? []).map((item) => {
    const system = item.system as WeaponSystem;
    const magazineId = system.ammunition ? installedMagazineId(system.ammunition) : null;
    const magazineItem = magazineId ? collection.itemsById.get(magazineId) : undefined;
    const magazine = magazineItem?.type === "magazine"
      ? { name: (magazineItem.system as MagazineData).nickname || magazineItem.name, reloadTimeOverride: (magazineItem.system as MagazineData).reloadTimeOverride ?? null }
      : null;
    return {
      itemId: item.id,
      magazineId: magazine ? magazineId : null,
      reload: prepareReload(system.reloadTime ?? null, system.nickname || item.name, magazine, stage.scope, labels),
    };
  });
}

import type { ArmorRatingDamageType } from "../../armor-rating.js";
import type { Contribution } from "../../contribution.js";
import { displayName } from "../../display-name.js";
import { sortedFactionTrainings, type FactionTrainings } from "../../faction-training.js";
import { acquiredWeaponTrainings, unpurchasedWeaponTrainings, type WeaponTrainings } from "../../weapon-training.js";
import { ammunitionAbbreviation, definitionKeyer } from "../../items/ammunition-snapshot.js";
import { BREAKPOINT_CONDITIONS, type Breakpoints, breakpointCondition } from "../../items/breakpoints.js";
import { calibersMatch } from "../../items/caliber.js";
import { effectiveCarried, immediateContainer } from "../../items/containment.js";
import { DAMAGE_DICE, DAMAGE_TYPES } from "../../items/damage.js";
import { specialRuleText } from "../../items/special-rules.js";
import { factionDisplay, hasFaction } from "../../items/availability.js";
import { type AmmunitionStorage, isDiscreteStorage, sequenceTotals, storedCount, describeSequence } from "../../items/storage.js";
import { type WeaponAmmunition, installedMagazineId, magazineIncompatibility, weaponHolding } from "../../items/weapon-ammunition.js";
import { type WeaponClassification, weaponCategoryLabel, weaponTypeLabel } from "../../items/weapon-classification.js";
import type { AmmunitionView, InventoryView, MagazineView, WeaponView } from "../../inventory/planners.js";
import { planDrain, planEject, planInstall, planRecharge, planSwap, planTopUp, planUnload } from "../../inventory/planners.js";
import type { ActorCollection, CollectableItem } from "../../derivation/collect.js";
import type { AmmunitionVariant, ProjectedAttack, ProjectedDamage, ProjectedRange } from "../../derivation/attack-projection.js";
import type { DrStage, PreparedDrLocation } from "../../derivation/damage-resistance.js";
import type { EnergyShieldStage } from "../../derivation/energy-shields.js";
import type { Resolved } from "../../derivation/numeric-override.js";
import type { EffectiveSpecialRule } from "../../derivation/special-rule-evaluation.js";
import type { PreparedWeapon } from "../../derivation/weapons.js";
import { shieldSourceRows } from "../energy-shield-context.js";
import { type Control, control } from "../workbench/workbench-context.js";

// ── The Combat tab ──────────────────────────────────────────────────────
//
// Everything the Combat tab shows, from the Actor's preparation alone
// (actor.derivation): no Item traversal of its own, no writes. Texts are
// built here with the given formatter, so the template only places them;
// every figure keeps its breakdown as tooltip rows.
//
// Weapons are grouped by readiness as the preparation decides it: a Weapon
// that contributes (equipped, carried, not stored) is in the main list;
// any other Weapon carried is in the compact list, with what stops it
// being equipped from there. Every Attack Action on a Weapon stays under
// that Weapon whatever its Attack type; other Items' usable Attacks are
// Natural Attacks (the naturalAttack type) or Other Attacks.

export type CombatText = {
  format: (key: string, data?: Record<string, unknown>) => string;
  number: (value: number) => string;
};

type Row = { label: string; value: string | number };

// A figure, its text, and its breakdown.
export type Figure = { text: string; title: string; rows: Row[]; unavailable: boolean };

export type SpecialRulePill = { id: string; text: string; unresolved: boolean; rows: Row[] };

export type AttackRow = {
  itemId: string;
  actionId: string;
  name: string;
  // The originating Item, for a non-Weapon Attack.
  source: string;
  ready: boolean;
  test: Figure;
  damage: Figure;
  pierce: Figure;
  range: Figure;
  details: { labelKey: string; text: string }[];
  // The next round, or why there is none, for an Attack that fires
  // ammunition.
  supply: { text: string; ready: boolean } | null;
  specialRules: SpecialRulePill[];
  // Each loaded definition beside the others, for discrete storage: only
  // the figures that differ between them get a column.
  comparison: Comparison | null;
};

export type ComparisonColumn = "test" | "damage" | "pierce" | "damageTypes" | "specialDamage" | "range" | "specialRules" | "materials" | "properties";

export type Comparison = {
  columns: { key: ComparisonColumn; labelKey: string }[];
  rows: { key: string; name: string; abbreviation: string; count: number; next: boolean; cells: Figure[] }[];
};

export type StorageControl = { action: string; labelKey: string; control: Control };

export type MagazineOption = {
  id: string;
  name: string;
  installed: boolean;
  count: number;
  capacity: number;
  composition: string;
  // Where it is, when stored or installed elsewhere.
  location: string;
  // Its installation in this Weapon: Install, Swap or Eject.
  installation: StorageControl;
  // Its own contents, whatever this Weapon holds (contentsBlocker).
  contents: StorageControl[];
};

export type StoragePanel = {
  type: "detachable" | "internal";
  magazineId: string | null;
  storageType: AmmunitionStorage["type"] | null;
  magazines: MagazineOption[];
  // Runs in firing order, the first the next round; bounded.
  sequence: { text: string; name: string; next: boolean }[];
  sequenceOverflow: number;
  // The internal Magazine's contents; a detachable one's are on its row.
  controls: StorageControl[];
  loose: string;
};

export type WeaponCard = {
  id: string;
  name: string;
  img: string;
  expanded: boolean;
  ammunition: string | null;
  classification: string;
  breakpoints: { value: number; max: number; conditionKey: string };
  reload: Figure | null;
  attacks: AttackRow[];
  storage: StoragePanel | null;
  workbench: boolean;
};

export type UnequippedWeapon = { id: string; name: string; img: string; reason: string | null };

export type DrRow = {
  key: string;
  label: string;
  expanded: boolean;
  // A Lost or Destroyed location: no operational DR, its condition named.
  // Distinct from `unavailable`, an operational location without a figure.
  disabled: boolean;
  condition: string;
  unavailable: boolean;
  location: PreparedDrLocation;
  tracks: { type: ArmorRatingDamageType; text: string }[];
  contributions: { key: string; label: string; itemId: string | null; values: string[] }[];
};

export type ShieldRow = ReturnType<typeof shieldSourceRows>[number] & { editable: boolean; canSelect: boolean };

// Equipped Weapons by how they're mainly used, each Weapon in one group
// however many ways it attacks.
export type WeaponGroup = { key: "ranged" | "melee" | "none"; labelKey: string; weapons: WeaponCard[] };

export type CombatContext = {
  weaponGroups: WeaponGroup[];
  unequipped: { expanded: boolean; rows: UnequippedWeapon[] };
  naturalAttacks: AttackRow[];
  otherAttacks: AttackRow[];
  damageResistance: { rows: DrRow[]; columns: { type: ArmorRatingDamageType; labelKey: string }[]; fitting: boolean };
  energyShields: { primaryId: string | null; rows: ShieldRow[] } | null;
  weaponTrainings: { id: string; labelKey: string; xpCost: number }[];
  allWeaponTrainingsAcquired: boolean;
  factionTrainings: { key: string; name: string; xpCost: number }[];
};

export type CombatInput = {
  collection: ActorCollection;
  attacks: readonly ProjectedAttack[];
  weapons: readonly PreparedWeapon[];
  damageResistance: DrStage;
  energyShields: EnergyShieldStage;
  weaponTrainings: WeaponTrainings;
  factionTrainings: FactionTrainings;
  // View state of the open sheet: `weapon:<id>`, `dr:<location>`, and
  // "unequipped".
  expanded: ReadonlySet<string>;
};

// At most this many runs of the loaded sequence; the Workbench shows all.
export const SEQUENCE_PREVIEW_RUNS = 8;

// DR columns: Bludgeoning, Piercing, Slashing.
const DR_COLUMNS: ArmorRatingDamageType[] = ["bludgeoning", "piercing", "slashing"];

const signed = (text: CombatText, value: number) => (value > 0 ? `+${text.number(value)}` : text.number(value));

function problemRows(resolved: Resolved, text: CombatText): Row[] {
  return resolved.problems.map((problem) => ({
    label: problem.source,
    value: text.format(problem.error.kind === "negative" ? "DOS100.combat.negative" : "DOS100.combat.unresolved", { formula: problem.formula }),
  }));
}

function figure(resolved: Resolved, title: string, text: CombatText, show: (value: number) => string = text.number): Figure {
  const rows: Row[] = [...resolved.contributions.map((c) => ({ label: c.label, value: c.value })), ...problemRows(resolved, text)];
  return resolved.value === null
    ? { text: "—", title, rows, unavailable: true }
    : { text: show(resolved.value), title, rows, unavailable: false };
}

function damageFigure(damage: ProjectedDamage | null, title: string, text: CombatText): Figure {
  if (!damage) return { text: "—", title, rows: [], unavailable: false };
  const { count, die } = damage.dice;
  const dice = text.format(DAMAGE_DICE[die]);
  const rows: Row[] = [
    { label: text.format("DOS100.action.damage.dice.label"), value: count.value === null ? "—" : `${text.number(count.value)}${dice}` },
    ...count.contributions.length > 1 ? count.contributions.map((c) => ({ label: c.label, value: c.value })) : [],
    ...damage.base.contributions.map((c) => ({ label: c.label, value: c.value })),
    ...problemRows(count, text),
    ...problemRows(damage.base, text),
  ];
  if (count.value === null || damage.base.value === null) return { text: "—", title, rows, unavailable: true };
  const base = damage.base.value === 0 ? "" : signed(text, damage.base.value);
  return { text: `${text.number(count.value)}${dice}${base}`, title, rows, unavailable: false };
}

function rangeFigure(range: ProjectedRange, title: string, text: CombatText): Figure {
  const meters = (value: number) => text.format("DOS100.combat.meters", { value: text.number(value) });
  switch (range.type) {
    case "reach":
      return figure(range.value, title, text, meters);
    case "meters":
      return figure(range.value, title, text, meters);
    case "optimal": {
      const rows: Row[] = [
        ...range.min.contributions.map((c) => ({ label: `${text.format("DOS100.combat.range.minimum")}: ${c.label}`, value: c.value })),
        ...range.max.contributions.map((c) => ({ label: `${text.format("DOS100.combat.range.maximum")}: ${c.label}`, value: c.value })),
        ...problemRows(range.min, text),
        ...problemRows(range.max, text),
      ];
      const optimalTitle = text.format("DOS100.action.range.optimal");
      if (range.min.value === null || range.max.value === null) return { text: "—", title: optimalTitle, rows, unavailable: true };
      return { text: text.format("DOS100.combat.range.optimal", { min: text.number(range.min.value), max: text.number(range.max.value) }), title: optimalTitle, rows, unavailable: false };
    }
    case "special":
      return { text: range.text || text.format("DOS100.action.range.types.special"), title, rows: [], unavailable: false };
    case "unavailable":
      return { text: "—", title, rows: [{ label: text.format("DOS100.action.range.nothingToInherit"), value: "" }], unavailable: true };
    case "none":
      return { text: "—", title, rows: [], unavailable: false };
    default:
      return { text: text.format(`DOS100.action.range.types.${range.type}`), title, rows: [], unavailable: false };
  }
}

const OPERATION_SIGNS = { set: "", add: "+", scale: "×" } as const;

export function specialRulePill(rule: EffectiveSpecialRule, text: CombatText): SpecialRulePill {
  const name = text.format(rule.nameKey);
  const rows: Row[] = rule.steps.map((step) => {
    if (step.operation === "enable") return { label: step.source, value: text.format("DOS100.combat.specialRule.enabled") };
    const operand = step.operand === null ? "—" : step.operation === "add" ? signed(text, step.operand) : `${OPERATION_SIGNS[step.operation]}${text.number(step.operand)}`;
    return { label: step.source, value: operand };
  });
  for (const problem of rule.problems) rows.push({ label: problem.source, value: text.format("DOS100.combat.unresolved", { formula: problem.formula }) });
  if (rule.hasValue && rule.value !== null) rows.push({ label: text.format("DOS100.combat.total"), value: text.number(rule.value) });
  const value = rule.unresolved ? "?" : rule.hasValue && rule.value !== null ? text.number(rule.value) : null;
  return { id: rule.id, text: specialRuleText(text.format, name, value), unresolved: rule.unresolved, rows };
}

function supplyText(attack: ProjectedAttack, text: CombatText): { text: string; ready: boolean } | null {
  const { supply, ready } = attack.projection;
  switch (supply.status) {
    case "none":
      return null;
    case "noMagazine":
      return { text: text.format("DOS100.combat.supply.noMagazine"), ready };
    case "empty":
      return { text: text.format("DOS100.combat.supply.empty"), ready };
    case "round":
      return { text: text.format("DOS100.combat.supply.round", { name: supply.name, abbreviation: supply.abbreviation }), ready };
    case "tank":
      return { text: text.format("DOS100.combat.supply.tank", { name: supply.name, value: text.number(supply.value) }), ready };
    case "battery":
      return { text: text.format("DOS100.combat.supply.battery", { value: text.number(supply.charge), capacity: text.number(supply.capacity) }), ready };
  }
}

const plain = (value: string): Figure => ({ text: value, title: "", rows: [], unavailable: false });

function pierceFigure(damage: ProjectedDamage | null, text: CombatText): Figure {
  return damage ? figure(damage.pierce, text.format("DOS100.action.damage.pierce"), text) : plain("—");
}

function damageTypesText(damage: ProjectedDamage | null, text: CombatText): string {
  return damage?.types.map((type) => text.format(DAMAGE_TYPES[type])).join(", ") ?? "";
}

// Special Damage as a figure: a real 0 reads as 0, and "—" is kept for
// unavailable, so a valid zero and an unresolved formula stay apart.
function specialDamageFigure(damage: ProjectedDamage | null, text: CombatText): Figure {
  if (!damage) return plain("—");
  return figure(damage.specialDamage, text.format("DOS100.action.damage.specialDamageBonus"), text, (value) => (value === 0 ? text.number(0) : signed(text, value)));
}

const COMPARISON_COLUMNS: { key: ComparisonColumn; labelKey: string }[] = [
  { key: "test", labelKey: "DOS100.combat.attack.test" },
  { key: "damage", labelKey: "DOS100.combat.attack.damage" },
  { key: "pierce", labelKey: "DOS100.combat.attack.pierce" },
  { key: "damageTypes", labelKey: "DOS100.action.damage.types.label" },
  { key: "specialDamage", labelKey: "DOS100.action.damage.specialDamageBonus" },
  { key: "range", labelKey: "DOS100.combat.attack.range" },
  { key: "specialRules", labelKey: "DOS100.combat.attack.specialRules" },
  { key: "materials", labelKey: "DOS100.combat.attack.materials" },
  { key: "properties", labelKey: "DOS100.combat.attack.properties" },
];

// The loaded definitions side by side, by the same projection as the next
// round, when there are several: one definition has nothing to compare.
// Every distinct definition keeps its row, even where its figures
// coincide with another's; a figure every definition shares says nothing
// about the choice, so only those that differ get a column. Materials and
// Attack Properties are separate columns, so a Material and a Property of
// one name never read as the same.
export function comparison(attack: ProjectedAttack, text: CombatText): Comparison | null {
  const variants = attack.projection.variants;
  if (variants.length < 2) return null;
  const cellsOf = (variant: AmmunitionVariant): Record<ComparisonColumn, Figure> => ({
    test: figure(variant.test, attack.name, text),
    damage: damageFigure(variant.damage, text.format("DOS100.combat.attack.damage"), text),
    pierce: pierceFigure(variant.damage, text),
    damageTypes: plain(damageTypesText(variant.damage, text) || "—"),
    specialDamage: specialDamageFigure(variant.damage, text),
    range: rangeFigure(variant.range, text.format("DOS100.action.range.label"), text),
    specialRules: plain(variant.specialRules.map((rule) => specialRulePill(rule, text).text).join(", ") || "—"),
    materials: plain(variant.identity.materials.join(", ") || "—"),
    properties: plain(variant.identity.properties.join(", ") || "—"),
  });
  const all = variants.map(cellsOf);
  const columns = COMPARISON_COLUMNS.filter(({ key }) => new Set(all.map((cells) => cells[key].text)).size > 1);
  return {
    columns,
    rows: variants.map((variant, index) => ({
      key: variant.key,
      name: variant.name,
      abbreviation: variant.abbreviation,
      count: variant.count,
      next: variant.next,
      cells: columns.map(({ key }) => all[index]![key]),
    })),
  };
}

function firingModeText(mode: ProjectedAttack["projection"]["firingModes"][number], text: CombatText): string {
  const label = text.format(mode.labelKey);
  const parameters: string[] = [];
  if (mode.parameter) parameters.push(mode.parameter.value === null ? "—" : text.number(mode.parameter.value));
  if (mode.charge) parameters.push(text.format("DOS100.combat.attack.charge", { value: mode.charge.value === null ? "—" : text.number(mode.charge.value) }));
  return parameters.length > 0 ? `${label} (${parameters.join(", ")})` : label;
}

export function attackRow(attack: ProjectedAttack, text: CombatText): AttackRow {
  const { projection } = attack;
  const details: AttackRow["details"] = [];
  if (projection.damage) {
    const types = damageTypesText(projection.damage, text);
    if (types) details.push({ labelKey: "DOS100.action.damage.types.label", text: types });
    const special = projection.damage.specialDamage;
    if (special.value === null) details.push({ labelKey: "DOS100.action.damage.specialDamageBonus", text: "—" });
    else if (special.value !== 0) details.push({ labelKey: "DOS100.action.damage.specialDamageBonus", text: signed(text, special.value) });
  }
  if (projection.firingModes.length > 0) {
    details.push({ labelKey: "DOS100.action.firing.label", text: projection.firingModes.map((mode) => firingModeText(mode, text)).join(", ") });
  }
  if (projection.identity.materials.length > 0) details.push({ labelKey: "DOS100.combat.attack.materials", text: projection.identity.materials.join(", ") });
  if (projection.identity.properties.length > 0) details.push({ labelKey: "DOS100.combat.attack.properties", text: projection.identity.properties.join(", ") });
  return {
    itemId: attack.itemId,
    actionId: attack.actionId,
    name: attack.name,
    source: attack.source,
    ready: projection.ready,
    test: figure(projection.test, attack.name, text),
    damage: damageFigure(projection.damage, text.format("DOS100.combat.attack.damage"), text),
    pierce: pierceFigure(projection.damage, text),
    range: rangeFigure(projection.range, text.format("DOS100.action.range.label"), text),
    details,
    supply: supplyText(attack, text),
    specialRules: projection.specialRules.map((rule) => specialRulePill(rule, text)),
    comparison: comparison(attack, text),
  };
}

// ── Ammunition ─────────────────────────────────────────────────────────

// The planners' views of the prepared Items. Controls only ask whether an
// operation would plan; the sheet plans it again against the live Actor
// when it runs, so nothing here is ever committed.
export function preparedInventoryView(collection: ActorCollection): InventoryView {
  const of = (type: string) => collection.itemsByType.get(type) ?? [];
  let counter = 0;
  return {
    ammunition: of("ammunition").map((item) => ({ id: item.id, name: item.name, img: item.img, system: item.system as AmmunitionView["system"], source: {} })),
    magazines: of("magazine").map((item) => ({ id: item.id, name: item.name, system: item.system as MagazineView["system"], source: {} })),
    weapons: of("weapon").map((item) => ({ id: item.id, name: item.name, system: item.system as WeaponView["system"], source: {} })),
    newId: () => `preview${++counter}`,
  };
}

// A compact account of what a storage holds: "AP ×7, FMJ ×20".
export function storageComposition(storage: AmmunitionStorage, text: CombatText): string {
  if (isDiscreteStorage(storage)) {
    if (storage.sequence.length === 0) return text.format("DOS100.combat.ammunition.empty");
    // Grouped by canonical definition, not by name or fingerprint alone:
    // two definitions sharing either stay apart.
    const keyOf = definitionKeyer();
    const groups = new Map<string, { label: string; count: number }>();
    for (const [id, count] of sequenceTotals(storage.sequence)) {
      const snapshot = storage.ammunition[id];
      const key = snapshot ? keyOf(snapshot) : `missing:${id}`;
      const group = groups.get(key) ?? { label: ammunitionAbbreviation(snapshot), count: 0 };
      group.count += count;
      groups.set(key, group);
    }
    return [...groups.values()].map((group) => `${group.label} ×${text.number(group.count)}`).join(", ");
  }
  if (storage.type === "tank") return storage.ammunition ? `${ammunitionAbbreviation(storage.ammunition)} ${text.number(storage.value)}` : text.format("DOS100.combat.ammunition.empty");
  return text.format("DOS100.combat.ammunition.charge", { value: text.number(storage.value) });
}

function locationOf(collection: ActorCollection, view: InventoryView, magazineId: string, weaponId: string, text: CombatText): string {
  const holder = weaponHolding(view.weapons, magazineId);
  if (holder && holder.id !== weaponId) return text.format("DOS100.combat.ammunition.installedIn", { name: displayName(holder) });
  const containerId = immediateContainer(collection.graph, magazineId);
  const container = containerId ? collection.itemsById.get(containerId) : undefined;
  return container ? text.format("DOS100.combat.ammunition.storedIn", { name: container.name }) : "";
}

// A Magazine's content operations, by storage kind, each planned on that
// Magazine alone (so refused, with the reason, while a detachable one's
// rounds are installed). Refill and Fill choose ammunition: they belong to
// the Workbench, opened on the Magazine.
function contentControls(view: InventoryView, magazine: MagazineView): StorageControl[] {
  const storage = magazine.system.storage;
  if (isDiscreteStorage(storage)) {
    return [
      { action: "topUpMagazine", labelKey: "DOS100.workbench.topUp", control: control(planTopUp(view, magazine.id)) },
      { action: "unloadMagazine", labelKey: "DOS100.workbench.unload", control: control(planUnload(view, magazine.id)) },
    ];
  }
  return [
    ...(storage.type === "battery" ? [{ action: "rechargeMagazine", labelKey: "DOS100.workbench.recharge", control: control(planRecharge(view, magazine.id)) }] : []),
    { action: "drainMagazine", labelKey: "DOS100.workbench.drain", control: control(planDrain(view, magazine.id)) },
  ];
}

function storagePanel(weapon: CollectableItem, collection: ActorCollection, view: InventoryView, text: CombatText): StoragePanel | null {
  const ammunition = (weapon.system as { ammunition?: WeaponAmmunition }).ammunition;
  if (!ammunition || ammunition.type === "none") return null;
  const magazineId = installedMagazineId(ammunition);
  const installed = magazineId ? view.magazines.find((m) => m.id === magazineId) ?? null : null;
  const storage = installed?.system.storage ?? null;

  // The installed Magazine first, then every compatible one: an empty one
  // too, one installed elsewhere disabled with its holder named. Whether a
  // Magazine is a candidate is its family and Caliber alone, whatever its
  // installation; one locked in an internal-storage Weapon never is. The
  // planners then decide each control: the row's installation in this
  // Weapon, and the row's own contents, apart.
  const magazines: MagazineOption[] = [];
  if (ammunition.type === "detachable") {
    for (const magazine of view.magazines) {
      const mine = magazine.id === magazineId;
      if (!mine) {
        if (magazineIncompatibility(ammunition, magazine) !== null) continue;
        if (weaponHolding(view.weapons, magazine.id)?.system.ammunition.type === "internal") continue;
      }
      magazines.push({
        id: magazine.id,
        name: displayName(magazine),
        installed: mine,
        count: storedCount(magazine.system.storage),
        capacity: magazine.system.capacity,
        composition: storageComposition(magazine.system.storage, text),
        location: mine ? "" : locationOf(collection, view, magazine.id, weapon.id, text),
        installation: mine
          ? { action: "ejectMagazine", labelKey: "DOS100.workbench.eject", control: control(planEject(view, weapon.id)) }
          : magazineId
            ? { action: "swapMagazine", labelKey: "DOS100.workbench.swap", control: control(planSwap(view, weapon.id, magazine.id)) }
            : { action: "installMagazine", labelKey: "DOS100.workbench.install", control: control(planInstall(view, weapon.id, magazine.id)) },
        contents: contentControls(view, magazine),
      });
    }
    magazines.sort((a, b) => Number(b.installed) - Number(a.installed) || Number(b.installation.control.enabled) - Number(a.installation.control.enabled) || a.name.localeCompare(b.name));
  }

  const sequence: StoragePanel["sequence"] = [];
  let sequenceOverflow = 0;
  if (storage && isDiscreteStorage(storage)) {
    const runs = describeSequence(storage, ammunitionAbbreviation);
    runs.slice(0, SEQUENCE_PREVIEW_RUNS).forEach((run, index) => {
      sequence.push({ text: `${run.label} ×${text.number(run.quantity)}`, name: storage.ammunition[run.ammunitionId]?.name ?? "", next: index === 0 });
    });
    sequenceOverflow = runs.slice(SEQUENCE_PREVIEW_RUNS).reduce((sum, run) => sum + run.quantity, 0);
  }

  const controls = ammunition.type === "internal" && installed ? contentControls(view, installed) : [];

  const caliber = installed?.system.caliber ?? (ammunition.type === "detachable" ? ammunition.caliber : ammunition.magazine.caliber);
  const loose = storage?.type === "battery"
    ? ""
    : view.ammunition
        .filter((stack) => stack.system.quantity > 0 && calibersMatch(stack.system.caliber, caliber))
        .map((stack) => `${ammunitionAbbreviation(stack.system)} ×${text.number(stack.system.quantity)}`)
        .join(", ");

  return {
    type: ammunition.type,
    magazineId: installed?.id ?? null,
    storageType: storage?.type ?? null,
    magazines,
    sequence,
    sequenceOverflow,
    controls,
    loose,
  };
}

function ammunitionSummary(weapon: CollectableItem, view: InventoryView, text: CombatText): string | null {
  const ammunition = (weapon.system as { ammunition?: WeaponAmmunition }).ammunition;
  if (!ammunition || ammunition.type === "none") return null;
  const magazineId = installedMagazineId(ammunition);
  const magazine = magazineId ? view.magazines.find((m) => m.id === magazineId) : undefined;
  if (!magazine) return text.format("DOS100.combat.supply.noMagazine");
  return `${text.number(storedCount(magazine.system.storage))} / ${text.number(magazine.system.capacity)}`;
}

// ── Weapons ─────────────────────────────────────────────────────────────

function reloadFigure(weapon: PreparedWeapon | undefined, text: CombatText): Figure | null {
  const reload = weapon?.reload;
  if (!reload || reload.type === "none") return null;
  const title = text.format(reload.type === "time" ? "DOS100.weapon.reloadTime.label" : "DOS100.weapon.reloadTime.singleLoading");
  const key = reload.type === "time" ? "DOS100.combat.reload.halfActions" : "DOS100.combat.reload.roundsPerHalfAction";
  return figure(reload, title, text, (value) => text.format(key, { value: text.number(value) }));
}

function classificationText(system: { classification?: WeaponClassification; faction?: string }, text: CombatText): string {
  const parts: string[] = [];
  if (system.classification) {
    parts.push(text.format(weaponCategoryLabel(system.classification.category)), text.format(weaponTypeLabel(system.classification.type)));
  }
  if (hasFaction(system.faction)) parts.push(factionDisplay(system.faction));
  return parts.join(" · ");
}

function unequippedReason(item: CollectableItem, collection: ActorCollection, text: CombatText): string | null {
  const containerId = immediateContainer(collection.graph, item.id);
  if (containerId) return text.format("DOS100.combat.weapons.stored", { name: collection.itemsById.get(containerId)?.name ?? "" });
  const parentId = item.grant.grantedBy;
  if ((item.system as { equipped?: boolean }).equipped === true && parentId) {
    return text.format("DOS100.combat.weapons.inactiveParent", { name: collection.itemsById.get(parentId)?.name ?? "" });
  }
  return null;
}

// Categories with no Attack to go by that are held to fight in reach.
const MELEE_CATEGORIES: ReadonlySet<WeaponClassification["category"]> = new Set(["axe", "dagger", "fist", "mace", "poleWeapon", "sword", "flexible", "shield", "poweredMelee", "utility"]);

// A Weapon with a Ranged Attack is ranged, whatever else it does (a Butt
// Strike); otherwise one with a Melee Attack is melee, even if it can be
// thrown too; one that is only thrown is ranged. With none of those, its
// Category decides.
export function weaponGroupOf(attackTypes: readonly string[], category: WeaponClassification["category"] | undefined): "ranged" | "melee" {
  if (attackTypes.includes("rangedAttack")) return "ranged";
  if (attackTypes.includes("meleeAttack")) return "melee";
  if (attackTypes.includes("thrownAttack")) return "ranged";
  return category && MELEE_CATEGORIES.has(category) ? "melee" : "ranged";
}

// ── Damage Resistance ──────────────────────────────────────────────────

// One row per source across the three tracks, matched by the
// Contribution's identity (never by label: two sources sharing a name
// stay apart). A track a source doesn't touch shows nothing.
export function alignedContributions(location: PreparedDrLocation, columns: readonly ArmorRatingDamageType[], text: CombatText): DrRow["contributions"] {
  const rows = new Map<string, { key: string; label: string; itemId: string | null; values: string[] }>();
  columns.forEach((type, column) => {
    const seen = new Map<string, number>();
    for (const contribution of location[type].contributions as Contribution[]) {
      // Unkeyed entries pair by label and occurrence, the best identity
      // they carry.
      const base = contribution.key ?? `label:${contribution.label}`;
      const occurrence = seen.get(base) ?? 0;
      seen.set(base, occurrence + 1);
      const key = occurrence === 0 ? base : `${base}#${occurrence}`;
      const row = rows.get(key) ?? { key, label: contribution.label, itemId: contribution.itemId ?? null, values: columns.map(() => "") };
      row.values[column] = signed(text, contribution.value);
      rows.set(key, row);
    }
  });
  return [...rows.values()];
}

function drRows(stage: DrStage, expanded: ReadonlySet<string>, text: CombatText): DrRow[] {
  return Object.values(stage.locations).map((location) => ({
    key: location.key,
    label: location.label || text.format(`DOS100.damageResistance.categories.${location.type}`),
    expanded: expanded.has(`dr:${location.key}`),
    disabled: !location.operational,
    condition: text.format(`DOS100.bodyState.condition.${location.condition}`),
    unavailable: location.operational && location.value === null,
    location,
    tracks: DR_COLUMNS.map((type) => ({ type, text: location[type].value === null ? "—" : text.number(location[type].value!) })),
    contributions: alignedContributions(location, DR_COLUMNS, text),
  }));
}

// ── The whole tab ──────────────────────────────────────────────────────

export function combatContext(input: CombatInput, text: CombatText): CombatContext {
  const { collection, expanded } = input;
  const view = preparedInventoryView(collection);
  const weaponItems = collection.itemsByType.get("weapon") ?? [];
  const prepared = new Map(input.weapons.map((weapon) => [weapon.itemId, weapon]));
  const attacksByItem = new Map<string, ProjectedAttack[]>();
  for (const attack of input.attacks) {
    const list = attacksByItem.get(attack.itemId) ?? [];
    list.push(attack);
    attacksByItem.set(attack.itemId, list);
  }

  const grouped: Record<"ranged" | "melee", WeaponCard[]> = { ranged: [], melee: [] };
  const weapons = weaponItems
    .filter((item) => collection.contributing.has(item.id));
  for (const item of weapons) {
    const system = item.system as { classification?: WeaponClassification; faction?: string; breakpoints: Breakpoints; ammunition?: WeaponAmmunition };
    const breakpoints = system.breakpoints ?? { value: 0, max: 0 };
    const attacks = attacksByItem.get(item.id) ?? [];
    grouped[weaponGroupOf(attacks.map((attack) => attack.type), system.classification?.category)].push({
      id: item.id,
      name: displayName(item),
      img: item.img,
      expanded: expanded.has(`weapon:${item.id}`),
      ammunition: ammunitionSummary(item, view, text),
      classification: classificationText(system, text),
      breakpoints: { value: breakpoints.value, max: breakpoints.max, conditionKey: BREAKPOINT_CONDITIONS[breakpointCondition(breakpoints)] },
      reload: reloadFigure(prepared.get(item.id), text),
      attacks: attacks.map((attack) => attackRow(attack, text)),
      storage: storagePanel(item, collection, view, text),
      workbench: !!system.ammunition && system.ammunition.type !== "none",
    });
  }
  const weaponGroups: WeaponGroup[] = (["ranged", "melee"] as const)
    .filter((key) => grouped[key].length > 0)
    .map((key) => ({ key, labelKey: `DOS100.combat.weapons.${key}`, weapons: grouped[key] }));
  if (weaponGroups.length === 0) weaponGroups.push({ key: "none", labelKey: "DOS100.combat.weapons.label", weapons: [] });

  const unequipped = weaponItems
    .filter((item) => !collection.contributing.has(item.id) && effectiveCarried(collection.graph, item.id))
    .map((item) => ({ id: item.id, name: displayName(item), img: item.img, reason: unequippedReason(item, collection, text) }));

  const others = input.attacks.filter((attack) => collection.itemsById.get(attack.itemId)?.type !== "weapon" && collection.usable.has(attack.itemId));
  const shieldRows = shieldSourceRows(input.energyShields);

  return {
    weaponGroups,
    unequipped: { expanded: expanded.has("unequipped"), rows: unequipped },
    naturalAttacks: others.filter((attack) => attack.type === "naturalAttack").map((attack) => attackRow(attack, text)),
    otherAttacks: others.filter((attack) => attack.type !== "naturalAttack").map((attack) => attackRow(attack, text)),
    damageResistance: {
      rows: drRows(input.damageResistance, expanded, text),
      columns: DR_COLUMNS.map((type) => ({ type, labelKey: `DOS100.combat.damageResistance.${type}` })),
      fitting: collection.equippedArmor.length > 0,
    },
    energyShields: shieldRows.length > 0
      ? {
          primaryId: input.energyShields.primary?.itemId ?? null,
          rows: shieldRows.map((row) => ({ ...row, editable: row.role !== "unselected", canSelect: row.role !== "primary" && row.canBePrimary })),
        }
      : null,
    weaponTrainings: acquiredWeaponTrainings(input.weaponTrainings),
    allWeaponTrainingsAcquired: unpurchasedWeaponTrainings(input.weaponTrainings).length === 0,
    factionTrainings: sortedFactionTrainings(input.factionTrainings),
  };
}

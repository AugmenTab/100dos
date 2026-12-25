import { type BreakdownLabels, type ContainmentResolution, PLAIN_LABELS, resolveContainment } from "../items/containment.js";
import { localizedBreakdownLabels } from "../sheets/items/container-context.js";
import { xpSummary, type ExperienceSummary, type LedgerRowProblem } from "../xp.js";
import { financeSummary, type FinanceSummary } from "../finances.js";
import type { PcSource, PcSystem } from "../actors/pc.js";
import { type ActorCollection, type CollectableItem, collectActorItems } from "./collect.js";
import { type ConditionalNotes, conditionalNotesRecord } from "./conditional-notes.js";
import { type Diagnostics, withoutRepeatedCauses } from "./diagnostics.js";
import { type PhysicalTotals, physicalTotals } from "./physical.js";
import { type Composition, resolveComposition } from "./composition.js";
import { CHARACTERISTIC_STAGE_TARGETS, type CharacteristicStage, absentCharacteristics, prepareCharacteristics } from "./characteristics.js";
import { type DerivationText, PLAIN_TEXT, derivationLabels } from "./labels.js";
import { CHARACTERISTIC_IDS } from "../characteristic.js";
import { RESOURCE_STAGE_TARGETS, type ResourceStage, prepareResources } from "./resources.js";
import { MEDICAL_STAGE_TARGETS, type MedicalStage, prepareMedical } from "./medical.js";
import { LOAD_STAGE_TARGETS, type LoadStage, prepareLoad } from "./load.js";
import { MOVEMENT_STAGE_TARGETS, type PreparedMovement, type Speed, prepareMovement } from "./movement.js";
import { DR_STAGE_TARGETS, type DrStage, prepareDamageResistance } from "./damage-resistance.js";
import { SKILL_STAGE_TARGETS, type SkillStage, prepareSkills } from "./skills.js";
import { ATTACK_STAGE_TARGETS, INBOUND_ATTACK_TARGETS, prepareAttacks, restrictedSkillBase } from "./attacks.js";
import { type ProjectedAttack, projectAttacks } from "./attack-projection.js";
import { type PreparedWeapon, prepareWeapons } from "./weapons.js";
import { ENERGY_SHIELD_STAGE_TARGETS, type EnergyShieldStage, prepareEnergyShields } from "./energy-shields.js";
import { type SenseStage, prepareSenses } from "./senses.js";
import { type DefenseStage, prepareDefenses } from "./defenses.js";

// ── PC preparation ──────────────────────────────────────────────────────
//
// One run turns a PC's authored data and owned Items into its prepared
// statistics, in dependency order, carrying a typed context from stage to
// stage. Pure: no document writes, rolls, chat or side effects; the same
// input always gives the same output, and nothing derived last time is
// read as input (the authored source is the only input besides Items).
//
// Stages (each reads only what earlier ones produced):
//   1. collection   — one walk of the Items (collect.ts)
//   2. independent  — ledgers, physical accounting, Conditional Notes
//   3. composition  — Race/Soldier Type/Template profile (composition.ts)
//   4. characteristics — values, modifiers, Mythic, Size and reach
//   5. resources    — Wounds/Fatigue/Luck maxima, Initiative, Perceptive
//                     Range, Education limit, Test modifiers; then the
//                     medical statistics and threshold warnings built on
//                     those maxima (medical.ts)
//   6. load         — Carry Weight, thresholds, load bands (load.ts)
//   7. movement     — speeds after Changes and load (movement.ts)
//   8. damage resistance — per location and damage type, with Armor
//                     regions fitted to the anatomy (damage-resistance.ts)
//   9. tests        — Characteristic, Skill and Education Test targets,
//                     and the Education count (skills.ts)
//  10. attacks      — the static part of each Attack Test (attacks.ts),
//                     its static projection (attack-projection.ts), and
//                     each Weapon's reload (weapons.ts, reload.ts)
//  11. energy shields — each eligible source's role, figures and state,
//                     and the totals (energy-shields.ts)
//  12. senses       — each contributing Item's Senses, their effective
//                     state and resolved ranges (senses.ts); activation
//                     is decided in collection, so their Changes reach
//                     every earlier stage
//  13. defenses     — contributing Items' Defenses with provenance,
//                     grouped by stacking identity (defenses.ts); never
//                     applied to anything

//
// Change targets no stage consumes yet are listed in `pendingTargets`:
// collected and kept, never silently dropped, until their stage exists.

export { type DerivationText, PLAIN_TEXT };

export type PcDerivationInput = {
  items: Iterable<CollectableItem>;
  source: PcSource;
  text?: DerivationText;
  // The collection of these same Items, already made this preparation
  // (the Actor collects before applying its native effects, which need to
  // know which Effect Items contribute), with the diagnostics it raised.
  collected?: { collection: ActorCollection; diagnostics: Diagnostics };
};

// Everything the run computed, for the Actor's own fields, the sheet, and
// later consumers (macros, future Tests), which read it instead of
// re-deriving anything.
export type PcDerivation = {
  collection: ActorCollection;
  containment: ContainmentResolution;
  physical: PhysicalTotals;
  xp: ExperienceSummary;
  finances: FinanceSummary & { carried: number };
  conditionalNotes: ConditionalNotes;
  composition: Composition;
  characteristics: CharacteristicStage;
  resources: ResourceStage;
  medical: MedicalStage;
  load: LoadStage;
  movement: PreparedMovement;
  damageResistance: DrStage;
  tests: SkillStage;
  attacks: ProjectedAttack[];
  weapons: PreparedWeapon[];
  energyShields: EnergyShieldStage;
  senses: SenseStage;
  defenses: DefenseStage;
  pendingTargets: string[];
  diagnostics: Diagnostics;
};

function breakdownLabels(text: DerivationText): BreakdownLabels {
  if (text === PLAIN_TEXT) return PLAIN_LABELS;
  return localizedBreakdownLabels((key, data) => (data ? text.format(key, data) : text.localize(key)), text.number);
}

function reportLedger(problems: LedgerRowProblem[], diagnostics: Diagnostics, ledger: string): void {
  for (const { id, problem } of problems) {
    diagnostics.push({ code: problem === "negative" ? "ledgerRowNegative" : "ledgerRowNotInteger", target: ledger, detail: id });
  }
}

// Writes a run's results onto the prepared `actor.system`, replacing every
// derived field whole. Authored fields are never touched, so a run can't
// feed on what the last one wrote.
export function publishPc(system: PcSystem, derivation: PcDerivation): void {
  Object.assign(system.xp, derivation.xp);
  Object.assign(system.finances, derivation.finances);
  const { load } = derivation;
  system.encumbrance = {
    carried: derivation.physical.carriedActual,
    felt: derivation.physical.carriedFelt,
    total: derivation.physical.totalActual,
    thresholds: load.thresholds,
    state: load.state,
    swim: load.swim?.state ?? null,
    flight: load.flight,
  };
  publishMovement(system.movement, derivation.movement);
  system.dr = derivation.damageResistance.locations;
  Object.assign(system.energyShields, derivation.energyShields);
  system.conditionalNotes = derivation.conditionalNotes;
  for (const id of CHARACTERISTIC_IDS) Object.assign(system.characteristics[id], derivation.characteristics.characteristics[id]);
  system.mythicCharacteristics = derivation.characteristics.mythic;
  system.size = derivation.characteristics.size;
  const resources = derivation.resources;
  system.wounds.max = resources.woundsMax.value;
  system.wounds.contributions = resources.woundsMax.contributions;
  system.fatigue.max = resources.fatigueMax.value;
  system.fatigue.contributions = resources.fatigueMax.contributions;
  system.fatigue.penalty = resources.tests.fatigue.value;
  system.medical.statistics = derivation.medical.statistics;
  system.medical.warnings = derivation.medical.warnings;
  // Luck needs no Characteristic: only a custom baseline formula that
  // can't be calculated leaves it unavailable.
  system.luck.max = resources.luckMax.value;
  system.luck.contributions = resources.luckMax.contributions;
  system.initiative = { value: resources.initiative.value, contributions: resources.initiative.contributions };
  system.perceptiveRange = { value: resources.perceptiveRange.value, contributions: resources.perceptiveRange.contributions };
  system.education = { value: derivation.tests.educationCount, max: resources.educationLimit.value, contributions: resources.educationLimit.contributions };
  system.language = { value: Object.keys(system.languages ?? {}).length, max: resources.languageLimit.value, contributions: resources.languageLimit.contributions };
  for (const [id, test] of Object.entries(derivation.tests.skills)) Object.assign(system.skills[id]!, { value: test.value, contributions: test.contributions });
  for (const [id, test] of Object.entries(derivation.tests.educations)) Object.assign(system.educations[id]!, { value: test.value, contributions: test.contributions });
}

type SpeedTree = { [key: string]: SpeedTree | Speed | null };

// Copies each prepared speed's value and Contributions onto the authored
// speed object beside its formula. A speed the Actor doesn't have is null
// in both trees.
function publishMovement(movement: PcSystem["movement"], prepared: PreparedMovement): void {
  movement.effectiveMode = prepared.effectiveMode;
  const merge = (target: SpeedTree, source: SpeedTree) => {
    for (const [key, value] of Object.entries(source)) {
      const into = target[key];
      if (!value || !into) continue;
      if ("contributions" in value) Object.assign(into, value);
      else merge(into as SpeedTree, value as SpeedTree);
    }
  };
  const { base, climb, swim, fly, burrow } = prepared;
  merge(movement as unknown as SpeedTree, { base, climb, swim, fly, burrow } as unknown as SpeedTree);
}

const CONSUMED_TARGETS: ReadonlySet<string> = new Set([
  ...CHARACTERISTIC_STAGE_TARGETS,
  ...RESOURCE_STAGE_TARGETS,
  ...MEDICAL_STAGE_TARGETS,
  ...LOAD_STAGE_TARGETS,
  ...MOVEMENT_STAGE_TARGETS,
  ...DR_STAGE_TARGETS,
  ...SKILL_STAGE_TARGETS,
  ...ATTACK_STAGE_TARGETS,
  ...INBOUND_ATTACK_TARGETS,
  ...ENERGY_SHIELD_STAGE_TARGETS,
]);

// Dynamic targets a stage consumes whole: a location or Skill that exists
// takes its Changes, and one that doesn't is diagnosed by that stage.
const CONSUMED_PREFIXES = ["drLocation:", "skill:", "skillCharacteristic:"];

const consumed = (target: string) => CONSUMED_TARGETS.has(target) || CONSUMED_PREFIXES.some((prefix) => target.startsWith(prefix));

export function preparePc(input: PcDerivationInput): PcDerivation {
  const text = input.text ?? PLAIN_TEXT;
  const diagnostics: Diagnostics = [...(input.collected?.diagnostics ?? [])];

  // 1. Collection.
  const collection = input.collected?.collection ?? collectActorItems(input.items, diagnostics, input.source.senses?.selected ?? null);

  // 2. Independent of every statistic.
  const { problems: xpProblems, ...xp } = xpSummary(input.source.xp.ledger);
  reportLedger(xpProblems, diagnostics, "xp");
  if (xp.tier === null) diagnostics.push({ code: "xpTierUnavailable", detail: String(xp.earned) });
  const { problems: financeProblems, ...finance } = financeSummary(input.source.finances.ledger);
  reportLedger(financeProblems, diagnostics, "finances");
  const containment = resolveContainment(collection.graph, breakdownLabels(text));
  const physical = physicalTotals(containment);

  // 3–4. Composition, then Characteristics.
  const labels = derivationLabels(text);
  const composition = resolveComposition(collection, diagnostics);
  const characteristics = prepareCharacteristics(composition, input.source.characteristics, collection.changes, labels, diagnostics, input.source.mythicAdvances);

  // 5. Resources and secondary statistics.
  const resources = prepareResources(
    characteristics,
    { wounds: input.source.wounds, fatigue: input.source.fatigue, luck: input.source.luck },
    collection.changes,
    labels,
    diagnostics,
    input.source.formulas,
  );
  const medical = prepareMedical(characteristics, resources, { wounds: input.source.wounds.value, fatigue: input.source.fatigue.value }, collection.changes, labels, diagnostics);

  // 6–7. Load, then movement.
  const movementSource = input.source.movement;
  const load = prepareLoad(characteristics, physical.carriedFelt, movementSource.fly !== null, collection.changes, labels, diagnostics, input.source.formulas);
  const movement = prepareMovement(movementSource, characteristics, load, collection.changes, labels, diagnostics, collection.equipment);

  // 8. Damage Resistance.
  const damageResistance = prepareDamageResistance(
    composition.anatomy,
    characteristics,
    collection.equippedArmor,
    input.source.armorAssignments,
    input.source.bodyState,
    collection.changes,
    labels,
    diagnostics,
  );

  // 9. Test targets.
  const tests = prepareSkills(input.source.skills, input.source.educations, characteristics, resources, load, collection.changes, labels, diagnostics);

  // 10. Attacks: each static Test target, then its projection (damage,
  // range, Special Rules, identities, the next round's overrides), and
  // each Weapon's reload with its installed Magazine.
  // A Skill Test restricted by its Action never takes a Characteristic
  // the Action excludes, even as the default Combat shows.
  const skillBase = restrictedSkillBase(input.source.skills, { characteristicTests: tests.characteristicTests, load, changes: collection.changes, scope: characteristics.scope, labels, diagnostics: [] }, tests.skills);
  const attacks = projectAttacks(prepareAttacks(collection, characteristics, tests, labels, diagnostics, skillBase), collection, characteristics, labels);
  const weapons = prepareWeapons(collection, characteristics, labels);

  // 11. Energy Shields.
  const energyShields = prepareEnergyShields(collection.energyShields, input.source.energyShields, { changes: collection.changes, scope: characteristics.scope, labels, diagnostics });
  // 12. Senses: ranges over the finished Characteristics, which already
  // include every effective Sense's Changes, and the resolved Perceptive
  // Range (@perceptiveRange; unavailable when its inputs are). Resources
  // never read a Sense range, so there is no cycle; Perceptive Range is
  // only a value here, not a cap on sight.
  const senseScope = new Map([...characteristics.scope, ["perceptiveRange", resources.perceptiveRange.value]]);
  const senses = prepareSenses(collection.senses, senseScope, diagnostics);
  // 13. Defenses: gathered and grouped, never applied.
  const defenses = prepareDefenses(collection.defenses);
  const pendingTargets = [...collection.changes.keys()].filter((target) => !consumed(target)).sort();

  return {
    senses,
    defenses,
    damageResistance,
    tests,
    attacks,
    weapons,
    energyShields,
    composition,
    characteristics,
    resources,
    medical,
    load,
    movement,
    pendingTargets,
    collection,
    containment,
    physical,
    xp,
    finances: { ...finance, carried: physical.carriedPrice },
    conditionalNotes: conditionalNotesRecord(collection.conditionalNotes),
    diagnostics: withoutRepeatedCauses(diagnostics, absentCharacteristics(composition)),
  };
}

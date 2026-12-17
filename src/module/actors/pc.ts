import { type Characteristics, type CharacteristicsSource } from "../characteristic.js";
import { type MythicCharacteristics } from "../mythic-characteristic.js";
import { type ActorSize } from "../size.js";
import { type Initiative, type PreparedRange } from "../initiative.js";
import { type Luck, type LuckSource } from "../luck.js";
import { type Wounds, type WoundsSource } from "../wounds.js";
import { type Fatigue, type FatigueSource } from "../fatigue.js";
import { type ArmorAssignmentsSource, type DamageResistanceLocations } from "../damage-resistance.js";
import { type BodyStateSource, bodyStateField, migrateBodyStateSource } from "../body-state.js";
import { type MedicalSource, medicalField } from "../medical.js";
import { type MedicalStage } from "../derivation/medical.js";
import { type ActorMovement } from "../movement.js";
import { type MovementSource } from "../derivation/movement.js";
import { type ExperienceLedger, type ExperienceLedgerSource } from "../xp.js";
import { type Finances, type FinancesSource } from "../finances.js";
import { type ConditionalNotes } from "../derivation/conditional-notes.js";
import { type Encumbrance } from "../encumbrance.js";
import { type Basic } from "../basic.js";
import { type ActorSkills, type ActorSkillsSource } from "../skill.js";
import { type ActorEducations, type ActorEducationsSource, type EducationRecord } from "../education.js";
import { type EnergyShields, type EnergyShieldsSource, energyShieldsField } from "../energy-shield.js";
import { characteristicsField } from "../characteristic.js";
import { type MythicAdvances, mythicAdvancesField } from "../base-mythic-characteristics.js";
import { type Languages, languagesField } from "../languages.js";
import { type WeaponTrainings, weaponTrainingsField } from "../weapon-training.js";
import { type FactionTrainings, factionTrainingsField } from "../faction-training.js";
import { type ActorSensesSource, actorSensesField } from "../sense.js";
import { type LanguageCapacity } from "../derivation/resources.js";
import { luckField } from "../luck.js";
import { woundsField } from "../wounds.js";
import { fatigueField } from "../fatigue.js";
import { armorAssignmentsField } from "../damage-resistance.js";
import { actorMovementField } from "../movement.js";
import { experienceLedgerField } from "../xp.js";
import { financesField } from "../finances.js";
import { basicField } from "../basic.js";
import { skillsField } from "../skill.js";
import { educationsField } from "../education.js";
import { type StatisticFormulas, statisticFormulasField } from "../statistic-formulas.js";
import { type ActorAutomation, actorAutomationField } from "../vision-automation.js";

// What a PC stores and a preparation run reads: the authored fields of
// defineSchema() below. Derived fields are absent here by design; they are
// built afresh by every preparation (see derivation/prepare-pc.ts).
export type PcSource = {
  xp: ExperienceLedgerSource;
  finances: FinancesSource;
  characteristics: CharacteristicsSource;
  mythicAdvances: MythicAdvances;
  languages: Languages;
  weaponTrainings: WeaponTrainings;
  factionTrainings: FactionTrainings;
  senses: ActorSensesSource;
  wounds: WoundsSource;
  fatigue: FatigueSource;
  luck: LuckSource;
  movement: MovementSource;
  bodyState: BodyStateSource;
  armorAssignments: ArmorAssignmentsSource;
  medical: MedicalSource;
  energyShields: EnergyShieldsSource;
  skills: ActorSkillsSource;
  educations: ActorEducationsSource;
  formulas: StatisticFormulas;
  automation: ActorAutomation;
};

// The prepared shape of a PC's `actor.system`: the stored fields of
// defineSchema() below, plus everything preparation derives onto them.
export type PcSystem = {
  xp: ExperienceLedger;
  finances: Finances;
  conditionalNotes: ConditionalNotes;
  basic: Basic;
  biography: string;
  notes: string;
  characteristics: Characteristics;
  mythicAdvances: MythicAdvances;
  mythicCharacteristics: MythicCharacteristics;
  languages: Languages;
  // Derived: how many Languages are known, and the limit with its
  // explanation (null when Intellect is unavailable).
  language: LanguageCapacity;
  weaponTrainings: WeaponTrainings;
  factionTrainings: FactionTrainings;
  senses: ActorSensesSource;
  size: ActorSize;
  initiative: Initiative;
  perceptiveRange: PreparedRange;
  luck: Luck;
  wounds: Wounds;
  fatigue: Fatigue;
  dr: DamageResistanceLocations;
  bodyState: BodyStateSource;
  armorAssignments: ArmorAssignmentsSource;
  // The recorded Bleedout, Consciousness and Respiration, plus the derived
  // medical statistics and threshold warnings (derivation/medical.ts).
  medical: MedicalSource & MedicalStage;
  energyShields: EnergyShields;
  movement: ActorMovement;
  encumbrance: Encumbrance;
  skills: ActorSkills;
  education: EducationRecord;
  educations: ActorEducations;
  formulas: StatisticFormulas;
  automation: ActorAutomation;
  spells: object | null;
};

export class PcDataModel extends foundry.abstract.TypeDataModel {
  static override defineSchema() {
    const { HTMLField, ObjectField } = foundry.data.fields;
    return {
      // No selected Race/Soldier Type reference lives here: each owned
      // Item's own system.active is the selection (see
      // exclusive-activation.ts).
      xp: experienceLedgerField(),
      finances: financesField(),
      basic: basicField(),
      biography: new HTMLField({ required: true, initial: "" }),
      notes: new HTMLField({ required: true, initial: "" }),
      // Authored creation allocation, personal advances and temporary
      // adjustment; values, modifiers, Mythic Characteristics and Size are
      // derived (derivation/characteristics.ts).
      characteristics: characteristicsField(),
      // Purchased Mythic advancement counts (0–2 each); the Mythic values
      // themselves are derived from composition and Changes.
      mythicAdvances: mythicAdvancesField(),
      // Personally acquired Languages, keyed by stable id; the count and
      // limit are derived (derivation/resources.ts).
      languages: languagesField(),
      // Acquired Weapon Trainings keyed by their system id
      // (weapon-training.ts), and Faction Trainings keyed by stable record
      // id (faction-training.ts); each keeps the XP actually paid.
      weaponTrainings: weaponTrainingsField(),
      factionTrainings: factionTrainingsField(),
      // The selected selectable Sense (owned Item id and Sense id), or
      // none: the ordinary vision. Available Senses are derived from Items
      // (derivation/senses.ts).
      senses: actorSensesField(),
      // Current values and purchases only; maxima, the Fatigue penalty,
      // Initiative and Perceptive Range are derived
      // (derivation/resources.ts).
      luck: luckField(),
      wounds: woundsField(),
      fatigue: fatigueField(),
      // Each Body Location's condition, bone injury and splint
      // (body-state.ts), and explicit Armor fitting; Damage Resistance
      // itself (`dr`) is derived (derivation/damage-resistance.ts).
      bodyState: bodyStateField(),
      armorAssignments: armorAssignmentsField(),
      // The three Medical controls (medical.ts): what is actually
      // happening, never set by a threshold. The medical statistics and
      // warnings are derived (derivation/medical.ts).
      medical: medicalField(),
      // The primary Energy Shield's owned Item id and each contributing
      // source's remaining Integrity and countdown; maxima, roles and
      // totals are derived (derivation/energy-shields.ts), and the
      // lifecycle (energy-shield-lifecycle.ts) writes it, never
      // preparation.
      energyShields: energyShieldsField(),
      // The mode preference, which alternate modes exist, and optional
      // per-speed formulas; speeds are derived (derivation/movement.ts).
      movement: actorMovementField(),
      // Encumbrance is entirely derived (derivation/physical.ts, load.ts).
      // Skill and Education records store their selections and training;
      // their Test targets, and the `education` count and limit, are
      // derived (derivation/skills.ts, resources.ts).
      skills: skillsField(),
      educations: educationsField(),
      // Per-Actor baseline formula overrides for selected derived
      // statistics (statistic-formulas.ts); blank inherits the system's
      // calculation. The statistics themselves stay derived.
      formulas: statisticFormulasField(),
      // Automation preferences (vision-automation.ts): whether this
      // Actor's tokens follow its Senses by default.
      automation: actorAutomationField(),
      // TODO: no spellcasting subsystem is defined yet — this stays null
      // for the entire MVP (not in scope), and only exists so the Spells
      // tab has a real field to check for its own conditional visibility.
      spells: new ObjectField({ required: true, nullable: true, initial: null }),
    };
  }

  // Load-time normalization (the same convention as the Item types'):
  // Foundry runs it on every source it constructs an Actor from, a world
  // Actor's or a synthetic token Actor's (whose own delta is migrated
  // first, documents/actor-delta.ts). Idempotent, and it touches only the
  // locations a source records (see migrateBodyStateSource).
  static override migrateData(source: Record<string, unknown>, options?: { partial?: boolean }): Record<string, unknown> {
    if ("bodyState" in source) migrateBodyStateSource(source["bodyState"]);
    return super.migrateData(source, options);
  }
}

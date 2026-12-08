import { type Characteristics, type CharacteristicsSource } from "../characteristic.js";
import { type MythicCharacteristics } from "../mythic-characteristic.js";
import { type ActorSize } from "../size.js";
import { type Initiative, type PreparedRange } from "../initiative.js";
import { type Luck, type LuckSource } from "../luck.js";
import { type Wounds, type WoundsSource } from "../wounds.js";
import { type Fatigue, type FatigueSource } from "../fatigue.js";
import { type DamageResistanceLocations } from "../damage-resistance.js";
import { type ActorMovement } from "../movement.js";
import { type ExperienceLedger, type ExperienceLedgerSource } from "../xp.js";
import { type Finances, type FinancesSource } from "../finances.js";
import { type ConditionalNotes } from "../derivation/conditional-notes.js";
import { type Encumbrance } from "../encumbrance.js";
import { type Basic } from "../basic.js";
import { type ActorSkills } from "../skill.js";
import { type ActorEducations, type EducationRecord } from "../education.js";
import { characteristicsField } from "../characteristic.js";
import { luckField } from "../luck.js";
import { woundsField } from "../wounds.js";
import { fatigueField } from "../fatigue.js";
import { damageResistanceField } from "../damage-resistance.js";
import { actorMovementField } from "../movement.js";
import { experienceLedgerField } from "../xp.js";
import { financesField } from "../finances.js";
import { encumbranceField } from "../encumbrance.js";
import { basicField } from "../basic.js";
import { skillsField } from "../skill.js";
import { educationField, educationsField } from "../education.js";

// What a PC stores and a preparation run reads: the authored fields of
// defineSchema() below. Derived fields are absent here by design; they are
// built afresh by every preparation (see derivation/prepare-pc.ts).
export type PcSource = {
  xp: ExperienceLedgerSource;
  finances: FinancesSource;
  characteristics: CharacteristicsSource;
  wounds: WoundsSource;
  fatigue: FatigueSource;
  luck: LuckSource;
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
  mythicCharacteristics: MythicCharacteristics;
  size: ActorSize;
  initiative: Initiative;
  perceptiveRange: PreparedRange;
  luck: Luck;
  wounds: Wounds;
  fatigue: Fatigue;
  dr: DamageResistanceLocations;
  movement: ActorMovement;
  encumbrance: Encumbrance;
  skills: ActorSkills;
  education: EducationRecord;
  educations: ActorEducations;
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
      // Current values and purchases only; maxima, the Fatigue penalty,
      // Initiative and Perceptive Range are derived
      // (derivation/resources.ts).
      luck: luckField(),
      wounds: woundsField(),
      fatigue: fatigueField(),
      // TODO: the fields below are placeholders (defaults 0/[]) until
      // their derivation stages replace them.
      dr: damageResistanceField(),
      movement: actorMovementField(),
      encumbrance: encumbranceField(),
      skills: skillsField(),
      education: educationField(),
      educations: educationsField(),
      // TODO: no spellcasting subsystem is defined yet — this stays null
      // for the entire MVP (not in scope), and only exists so the Spells
      // tab has a real field to check for its own conditional visibility.
      spells: new ObjectField({ required: true, nullable: true, initial: null }),
    };
  }
}

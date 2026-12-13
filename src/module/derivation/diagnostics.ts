import { CHARACTERISTIC_IDS } from "../characteristic.js";

// Something a preparation run couldn't use, or couldn't decide, recorded
// instead of guessed. A diagnostic never changes a value by itself: the
// stage that raised it has already left the value unavailable, or computed
// it without the offending input, and the diagnostic says which.
//
// Each code localizes as DOS100.derivation.diagnostics.<code>, formatted
// with the owning Item's name (`item`), the target (`target`) and any
// `detail`.
export type DiagnosticCode =
  // Collection
  | "compositionConflict"
  | "grantCycle"
  | "invalidChangeTarget"
  | "invalidChangeMode"
  | "invalidNoteTarget"
  | "unconsumedChangeTarget"
  // Ledgers
  | "ledgerRowNotInteger"
  | "ledgerRowNegative"
  | "xpTierUnavailable"
  // Changes and formulas
  | "formulaSyntax"
  | "formulaEmpty"
  | "formulaUnknownReference"
  | "formulaUnavailableReference"
  | "formulaDivisionByZero"
  | "formulaNotFinite"
  | "conflictingSets"
  | "unsupportedChangeMode"
  // Composition
  | "noComposition"
  | "missingBaseCharacteristics"
  | "missingSize"
  | "missingAnatomy"
  | "advanceCap"
  | "sizeOutOfRange"
  | "reachUnresolved"
  // Statistics
  | "unavailableInput"
  | "luckPurchaseCap"
  | "unknownSkillTarget"
  | "unknownDrLocationTarget"
  | "invalidSkillCharacteristic"
  | "invalidEducationSelection"
  | "educationOverLimit"
  | "movementModeUnavailable"
  | "movementOverride"
  // A per-Actor custom baseline formula that can't be calculated
  // (statistic-formulas.ts); its statistic is unavailable.
  | "statisticFormulaInvalid"
  // Armor
  | "armorRegionUnmatched"
  | "armorRegionAmbiguous"
  | "armorAssignmentInvalid"
  | "armorOverlap"
  // Attacks
  | "invalidAttackBonus"
  // Energy Shields: authored state the lifecycle hasn't corrected yet
  | "energyShieldStalePrimary"
  | "energyShieldInvalidPrimary"
  | "energyShieldStateMissing"
  | "energyShieldStaleState";

export type DerivationDiagnostic = {
  code: DiagnosticCode;
  itemId?: string;
  changeId?: string;
  target?: string;
  detail?: string;
};

// A collecting list, passed down a preparation run. Stages push to it;
// nothing reads it back to make decisions.
export type Diagnostics = DerivationDiagnostic[];

export const DIAGNOSTIC_LABEL_PREFIX = "DOS100.derivation.diagnostics.";

// A Characteristic is unavailable (null) only when no Base Characteristics
// are supplied, and that root cause is already reported (missingBase-
// Characteristics, or noComposition when nothing is selected). Every
// value built on a Characteristic would otherwise repeat it: each
// resource, Carry Weight, Damage Resistance and every Skill and Education
// ("can't be calculated without TOU"), and each Change formula that
// refers to one ("@str.mod is unavailable"). With the root present,
// those repeats are dropped, so an unfinished character reads as one
// notice. The values themselves still read as unavailable, explained in
// their own tooltips. Stages still report the repeats, so each stage
// stays diagnosable on its own; this runs once, on the finished run.
const CHARACTERISTIC_INPUT = new Set(CHARACTERISTIC_IDS as readonly string[]);
const CHARACTERISTIC_REFERENCE = new RegExp(`^@(${CHARACTERISTIC_IDS.join("|")})\\.(base|value|mod)$`);

//
// A Characteristic a complete profile intentionally leaves absent isn't a
// problem at all: what depends on it (a creature without Intellect has no
// Education limit) is simply unavailable, so those dependents are dropped
// for the absent Characteristics named in `absent`, with or without a root.
export function withoutRepeatedCauses(diagnostics: Diagnostics, absent: readonly string[] = []): Diagnostics {
  const rootMissing = diagnostics.some((d) => d.code === "missingBaseCharacteristics" || d.code === "noComposition");
  const silenced = new Set(rootMissing ? CHARACTERISTIC_INPUT : absent);
  if (silenced.size === 0) return diagnostics;
  return diagnostics.filter((d) => {
    if (d.code === "unavailableInput" && d.detail !== undefined && silenced.has(d.detail)) return false;
    if (d.code === "formulaUnavailableReference" && d.detail !== undefined) {
      const match = CHARACTERISTIC_REFERENCE.exec(d.detail);
      if (match && silenced.has(match[1]!)) return false;
    }
    return true;
  });
}

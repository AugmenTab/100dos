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
  // Armor
  | "armorRegionUnmatched"
  | "armorRegionAmbiguous"
  | "armorAssignmentInvalid"
  | "armorOverlap"
  // Attacks
  | "invalidAttackBonus";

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

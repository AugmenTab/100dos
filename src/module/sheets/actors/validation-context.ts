import { DIAGNOSTIC_LABEL_PREFIX, type DerivationDiagnostic, type DiagnosticCode, type Diagnostics } from "../../derivation/diagnostics.js";
import { MOVEMENT_STAGE_TARGETS } from "../../derivation/movement.js";

// ── Actor validation ────────────────────────────────────────────────────
//
// The Settings page's Validate Actor dialog: the latest preparation's
// diagnostics (the same ones the Dashboard's notice summarizes), grouped
// by what they concern, each with its explanation, originating Item,
// affected target and detail. Read-only: built from the prepared
// derivation, never by preparing again, and nothing here writes.

export const VALIDATION_CATEGORIES = ["composition", "items", "changes", "statistics", "movement", "armor", "attacks", "energyShields", "ledgers"] as const;
export type ValidationCategory = (typeof VALIDATION_CATEGORIES)[number];

const CATEGORY_BY_CODE: Record<DiagnosticCode, ValidationCategory> = {
  noComposition: "composition",
  compositionConflict: "composition",
  missingBaseCharacteristics: "composition",
  missingSize: "composition",
  missingAnatomy: "composition",
  advanceCap: "composition",
  sizeOutOfRange: "composition",
  reachUnresolved: "composition",
  grantCycle: "items",
  invalidChangeTarget: "items",
  invalidChangeMode: "items",
  invalidNoteTarget: "items",
  unconsumedChangeTarget: "items",
  formulaSyntax: "changes",
  formulaEmpty: "changes",
  formulaUnknownReference: "changes",
  formulaUnavailableReference: "changes",
  formulaDivisionByZero: "changes",
  formulaNotFinite: "changes",
  conflictingSets: "changes",
  unsupportedChangeMode: "changes",
  statisticFormulaInvalid: "changes",
  unavailableInput: "statistics",
  luckPurchaseCap: "statistics",
  unknownSkillTarget: "statistics",
  unknownDrLocationTarget: "statistics",
  invalidSkillCharacteristic: "statistics",
  invalidEducationSelection: "statistics",
  educationOverLimit: "statistics",
  movementModeUnavailable: "movement",
  movementOverride: "movement",
  armorRegionUnmatched: "armor",
  armorRegionAmbiguous: "armor",
  armorAssignmentInvalid: "armor",
  armorOverlap: "armor",
  invalidAttackBonus: "attacks",
  energyShieldStalePrimary: "energyShields",
  energyShieldInvalidPrimary: "energyShields",
  energyShieldStateMissing: "energyShields",
  energyShieldStaleState: "energyShields",
  ledgerRowNotInteger: "ledgers",
  ledgerRowNegative: "ledgers",
  xpTierUnavailable: "ledgers",
};

const MOVEMENT_TARGETS: ReadonlySet<string> = new Set(MOVEMENT_STAGE_TARGETS);

// A speed that can't be calculated (its authored formula fails, or a swim
// mode has none) is a Movement problem, not a general statistic one.
export function diagnosticCategory(diagnostic: DerivationDiagnostic): ValidationCategory {
  if (diagnostic.code === "unavailableInput" && diagnostic.target !== undefined && MOVEMENT_TARGETS.has(diagnostic.target)) return "movement";
  return CATEGORY_BY_CODE[diagnostic.code] ?? "statistics";
}

// The composition problems are about the selected Race or Soldier Type,
// which the diagnostic itself doesn't name.
const COMPOSITION_ITEM_CODES: ReadonlySet<DiagnosticCode> = new Set(["missingBaseCharacteristics", "missingSize", "missingAnatomy", "reachUnresolved"]);

export type ValidationItem = { id: string; name: string; label: string };

export type ValidationEntry = {
  code: DiagnosticCode;
  message: string;
  // The Items it concerns, each openable: the originating Item, or for a
  // composition problem the selected Race and Soldier Type.
  items: ValidationItem[];
  target: string | null;
  detail: string | null;
};

export type ValidationGroup = { category: ValidationCategory; label: string; entries: ValidationEntry[] };

export type ValidationInput = {
  diagnostics: Diagnostics;
  itemName: (itemId: string) => string | undefined;
  // The selected composition Items, for composition problems.
  composition: { kind: "race" | "soldierType"; id: string; name: string }[];
  format: (key: string, data?: Record<string, string>) => string;
  // A target's display name, or the target itself when it has none.
  targetLabel: (target: string) => string;
};

// A diagnostic record's identity: what it is, and the stable ids of where
// it comes from. Never its display text: two Items of the same name, or
// two broken rows of one Item, read identically but are separate problems.
const recordKey = (d: DerivationDiagnostic) => JSON.stringify([d.code, d.itemId ?? null, d.changeId ?? null, d.target ?? null, d.detail ?? null]);

export function validationGroups(input: ValidationInput): ValidationGroup[] {
  const { format } = input;
  const groups = new Map<ValidationCategory, ValidationEntry[]>();
  const seen = new Set<string>();
  for (const diagnostic of input.diagnostics) {
    // Several stages can report the same record (a Change evaluated for
    // more than one statistic); it is listed once.
    const key = recordKey(diagnostic);
    if (seen.has(key)) continue;
    seen.add(key);
    const itemName = diagnostic.itemId ? (input.itemName(diagnostic.itemId) ?? diagnostic.itemId) : "";
    const target = diagnostic.target ? input.targetLabel(diagnostic.target) : null;
    const message = format(`${DIAGNOSTIC_LABEL_PREFIX}${diagnostic.code}`, { item: itemName, target: target ?? "", detail: diagnostic.detail ?? "" });
    const items: ValidationItem[] = [];
    if (diagnostic.itemId && input.itemName(diagnostic.itemId) !== undefined) {
      items.push({ id: diagnostic.itemId, name: itemName, label: format("DOS100.validation.source", { name: itemName }) });
    } else if (COMPOSITION_ITEM_CODES.has(diagnostic.code)) {
      for (const selected of input.composition) items.push({ id: selected.id, name: selected.name, label: format(`DOS100.validation.selected.${selected.kind}`, { name: selected.name }) });
    }
    const category = diagnosticCategory(diagnostic);
    const entries = groups.get(category) ?? [];
    entries.push({
      code: diagnostic.code,
      message,
      items,
      target,
      detail: diagnostic.detail ?? null,
    });
    groups.set(category, entries);
  }
  return VALIDATION_CATEGORIES.flatMap((category) => {
    const entries = groups.get(category);
    return entries ? [{ category, label: format(`DOS100.validation.category.${category}`), entries }] : [];
  });
}

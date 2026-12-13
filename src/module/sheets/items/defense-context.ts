import { ACTION_TYPES } from "../../items/action.js";
import { DAMAGE_TYPES } from "../../items/damage.js";
import { SPECIAL_RULES } from "../../items/special-rules.js";
import { type Defense, type DefenseCriterion, type DefenseOperation, MATCH_LISTS } from "../../defense.js";

// Readable text for Defenses, shared by the Item's Defenses table and the
// Basics pills. Localized through the given function; nothing is computed.

type Localize = (key: string) => string;

export function criterionText(criterion: DefenseCriterion, localize: Localize): string {
  switch (criterion.type) {
    case "damageType":
      return localize(DAMAGE_TYPES[criterion.value]);
    case "specialRule":
      return localize(SPECIAL_RULES[criterion.value]?.name ?? criterion.value);
    case "actionType":
      return localize(ACTION_TYPES[criterion.value]);
    default:
      return criterion.value;
  }
}

// "×0.5", "+1D10", "= 0", "Prevented", "Suppressed", or "" for none.
export function operationText(operation: DefenseOperation | null, localize: Localize): string {
  if (operation === null) return "";
  if (operation.kind !== "numeric") return localize(`DOS100.defense.operation.${operation.kind}`);
  const sign = operation.type === "add" ? (operation.value.trim().startsWith("-") ? "" : "+") : operation.type === "scale" ? "×" : "= ";
  return `${sign}${operation.value.trim()}`;
}

// What it acts on: the target, with its Special Rule or exposure.
export function targetText(defense: Defense, localize: Localize): string {
  const target = localize(`DOS100.defense.target.${defense.target}`);
  if (defense.target === "specialRule" && defense.rule) return `${target}: ${localize(SPECIAL_RULES[defense.rule]?.name ?? defense.rule)}`;
  if (defense.target === "environmentalExposure") return `${target}: ${defense.exposure}`;
  return target;
}

// One line per nonempty criteria list: "Excluding: Silver".
export function matchLines(defense: Defense, localize: Localize): string[] {
  return MATCH_LISTS.filter((list) => defense.match[list].length > 0).map(
    (list) => `${localize(`DOS100.defense.match.${list}`)}: ${defense.match[list].map((c) => criterionText(c, localize)).join(", ")}`,
  );
}

// The operation with its stage, when it has one: "×0.5 (before DR)".
export function operationWithStage(defense: Defense, localize: Localize): string {
  const operation = operationText(defense.operation, localize);
  const stage = defense.operation?.kind === "numeric" && defense.operation.stage ? ` (${localize(`DOS100.defense.stage.${defense.operation.stage}`)})` : "";
  return `${operation}${stage}`;
}

export type DefenseRow = { id: string; name: string; classificationLabel: string; target: string; operation: string };

export function defenseRows(defenses: readonly Defense[], localize: Localize): DefenseRow[] {
  return defenses.map((defense) => ({
    id: defense.id,
    name: defense.name,
    classificationLabel: localize(`DOS100.defense.classification.${defense.classification}`),
    target: targetText(defense, localize),
    operation: operationWithStage(defense, localize),
  }));
}

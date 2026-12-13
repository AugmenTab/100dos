import { type PcSource, type PcSystem } from "../../actors/pc.js";
import { ADVANCE_LEVEL_LABELS } from "../../advances.js";
import { STANDARD_LANGUAGE_COST, languageAcquisitionProblems } from "../../languages.js";
import { INVENTORY_ERROR_LABELS, type InventoryError } from "../../inventory/plan.js";
import { submitXpOperation } from "../../xp-operation-commit.js";
import {
  WOUND_UPGRADE_TIERS,
  XP_OPERATION_ERROR,
  type XpOperation,
  type XpOperationState,
  type XpRecordChange,
  xpLedgerPlan,
  xpOffer,
  xpOperationPlan,
} from "../../xp-operations.js";
import { type ExperienceTransactionType } from "../../xp.js";
import { XpOperationDialog } from "./xp-operation-dialog.js";

// The sheet's side of a coordinated XP operation: offer, confirm, plan,
// submit, report. The plan is built from the Actor as it was when the
// dialog opened (what the user decided on), so anything that changed
// while the dialog was open is refused as stale by the executor rather
// than applied. No queue is held while the dialog is open.

export function operationState(actor: Actor): XpOperationState {
  const source = actor.toObject().system as unknown as PcSource;
  const prepared = actor.system as unknown as PcSystem;
  return {
    source: {
      characteristics: source.characteristics,
      mythicAdvances: source.mythicAdvances,
      wounds: { upgrades: source.wounds.upgrades },
      luck: { purchased: source.luck.purchased },
      languages: source.languages ?? {},
    },
    prepared: {
      characteristics: prepared.characteristics,
      mythicCharacteristics: prepared.mythicCharacteristics,
    },
  };
}

const localize = (key: string) => game.i18n.localize(key);
const format = (key: string, data: Record<string, unknown>) => game.i18n.format(key, data as Record<string, string>);
const characteristicName = (id: string) => localize(`DOS100.characteristic.${id}.full`);

// The thing acquired or removed, and the ledger description, for a tier.
function describe(op: XpOperation, tier: number | null, name: string): { subject: string; description: string } {
  switch (op.kind) {
    case "characteristic": {
      const subject = characteristicName(op.id);
      return { subject, description: format("DOS100.xpOperation.characteristic", { name: subject, tier: (tier ?? 0) + 1, tierName: localize(ADVANCE_LEVEL_LABELS[(tier ?? 0) + 1]!) }) };
    }
    case "mythic": {
      const subject = format("DOS100.mythicCharacteristic.fullName", { name: characteristicName(op.id) });
      return { subject, description: format("DOS100.xpOperation.mythic", { name: characteristicName(op.id), tier: (tier ?? 0) + 1 }) };
    }
    case "wounds":
      return { subject: localize("DOS100.basics.upgrades.wounds"), description: format("DOS100.xpOperation.wounds", { tierName: localize(`DOS100.woundUpgrade.${WOUND_UPGRADE_TIERS[tier ?? 0]}`) }) };
    case "luck":
      return { subject: localize("DOS100.basics.upgrades.luck"), description: format("DOS100.xpOperation.luck", { tier: (tier ?? 0) + 1 }) };
    case "language":
      return { subject: name, description: format("DOS100.xpOperation.language", { name }) };
  }
}

function reportError(error: InventoryError): void {
  if (error.reason === "stale") {
    ui.notifications?.warn(localize("DOS100.xpOperation.errors.stale"));
    return;
  }
  const key = XP_OPERATION_ERROR[error.reason] ?? INVENTORY_ERROR_LABELS[error.reason];
  if (error.reason === "rejected" || error.reason === "unconfirmed") {
    ui.notifications?.error(format("DOS100.xpOperation.errors.failed", { detail: error.detail ?? localize(key) }));
    return;
  }
  ui.notifications?.warn(localize(key));
}

// A plan from the Actor as this client holds it now, without a dialog:
// for macros and tests (game.dos100.xp.plan).
export function planXpOperation(actor: Actor, op: XpOperation, amount: number, description: string) {
  return xpOperationPlan(operationState(actor), op, amount, { description, recordedBy: game.user?.id ?? null, id: foundry.utils.randomID(), now: Date.now() });
}

// Records one ledger entry, with the record it pays for if any, through
// the executor (see xpLedgerPlan). The caller has already asked the user;
// a refusal is reported here. Resolves true when it landed.
export async function recordXp(
  actor: Actor,
  entry: { type: ExperienceTransactionType; description: string; value: number },
  change: XpRecordChange = {},
): Promise<boolean> {
  const plan = xpLedgerPlan(entry, { recordedBy: game.user?.id ?? null, id: foundry.utils.randomID(), now: Date.now() }, change);
  if (!plan.ok) {
    reportError(plan.error);
    return false;
  }
  const outcome = await submitXpOperation(actor, plan.value);
  if (!outcome.ok) reportError(outcome.error);
  return outcome.ok;
}

// Runs one operation end to end. A Language acquisition asks its name in
// the dialog; every other operation is fully described by `op`.
export async function runXpOperation(actor: Actor, op: XpOperation): Promise<void> {
  const state = operationState(actor);
  const acquiring = op.kind === "language" && op.direction === "purchase";
  let tier: number | null = null;
  let defaultCost = STANDARD_LANGUAGE_COST;
  if (!acquiring) {
    const offer = xpOffer(state, op);
    if (!offer.ok) return reportError(offer.error);
    ({ tier, defaultCost } = offer.value);
  }
  const languageName = op.kind === "language" && op.direction === "refund" ? (state.source.languages[op.key]?.name ?? "") : "";
  const { subject, description } = describe(op, tier, languageName);
  const result = await XpOperationDialog.prompt({
    title: localize(acquiring ? "DOS100.xpOperation.acquireLanguage" : `DOS100.xpOperation.title.${op.direction}`),
    subject: acquiring ? localize("DOS100.languages.label") : subject,
    detail: acquiring ? "" : description,
    direction: op.direction,
    defaultCost,
    ...(acquiring
      ? {
          name: {
            value: "",
            nameProblem: (name: string) => {
              const problems = languageAcquisitionProblems(state.source.languages, name, 0);
              if (problems.includes("blankName")) return localize("DOS100.languages.errors.blankName");
              if (problems.includes("duplicate")) return format("DOS100.languages.errors.duplicate", { name });
              return null;
            },
          },
        }
      : {}),
  });
  if (result.action === "cancel") return;
  const confirmed: XpOperation = acquiring && op.kind === "language" && op.direction === "purchase" ? { ...op, language: { name: result.name, xpCost: result.amount } } : op;
  const plan = xpOperationPlan(state, confirmed, result.amount, {
    description: acquiring ? describe(confirmed, null, result.name).description : description,
    recordedBy: game.user?.id ?? null,
    id: foundry.utils.randomID(),
    now: Date.now(),
  });
  if (!plan.ok) return reportError(plan.error);
  const outcome = await submitXpOperation(actor, plan.value);
  if (!outcome.ok) reportError(outcome.error);
}

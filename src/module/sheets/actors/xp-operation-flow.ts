import { type PcSource, type PcSystem } from "../../actors/pc.js";
import { ADVANCE_LEVEL_LABELS } from "../../advances.js";
import { languageAcquisitionProblems } from "../../languages.js";
import { factionTrainingProblems } from "../../faction-training.js";
import { isWeaponTrainingId, unpurchasedWeaponTrainings, weaponTraining } from "../../weapon-training.js";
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
      weaponTrainings: source.weaponTrainings ?? {},
      factionTrainings: source.factionTrainings ?? {},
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
    case "weaponTraining": {
      const subject = localize(weaponTraining(op.id).labelKey);
      return { subject, description: format("DOS100.xpOperation.weaponTraining", { name: subject }) };
    }
    case "factionTraining":
      return { subject: name, description: format("DOS100.xpOperation.factionTraining", { name }) };
  }
}

// A Language or Faction Training acquisition: its name ("" to ask in the
// dialog, otherwise fixed, as a Stamp supplies it) and default cost.
type NamedAcquisition = { kind: "language" | "factionTraining"; name: string; xpCost: number };

function namedAcquisition(op: XpOperation): NamedAcquisition | null {
  if (op.direction !== "purchase") return null;
  if (op.kind === "language") return { kind: "language", name: op.language.name, xpCost: op.language.xpCost };
  if (op.kind === "factionTraining") return { kind: "factionTraining", name: op.training.name, xpCost: op.training.xpCost };
  return null;
}

// The localized reason a name can't be acquired, or null.
function nameProblem(state: XpOperationState, kind: NamedAcquisition["kind"], name: string): string | null {
  const problems: string[] = kind === "language"
    ? languageAcquisitionProblems(state.source.languages, name, 0)
    : factionTrainingProblems(state.source.factionTrainings, name, 0);
  const prefix = kind === "language" ? "DOS100.languages.errors" : "DOS100.factionTraining.errors";
  if (problems.includes("blankName")) return localize(`${prefix}.blankName`);
  if (problems.includes("duplicate")) return format(`${prefix}.duplicate`, { name });
  return null;
}

// The same operation with the name and cost the user confirmed.
function confirmedAcquisition(op: XpOperation, name: string, xpCost: number): XpOperation {
  if (op.kind === "language" && op.direction === "purchase") return { ...op, language: { name, xpCost } };
  if (op.kind === "factionTraining" && op.direction === "purchase") return { ...op, training: { name, xpCost } };
  return op;
}

const ACQUISITION_TEXT = {
  language: { title: "DOS100.xpOperation.acquireLanguage", subject: "DOS100.languages.label", nameLabel: "DOS100.languages.name" },
  factionTraining: { title: "DOS100.xpOperation.acquireFactionTraining", subject: "DOS100.factionTraining.label", nameLabel: "DOS100.factionTraining.name" },
} as const;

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

// The authored name of the record a refund removes.
function refundedName(state: XpOperationState, op: XpOperation): string {
  if (op.direction !== "refund") return "";
  if (op.kind === "language") return state.source.languages[op.key]?.name ?? "";
  if (op.kind === "factionTraining") return state.source.factionTrainings[op.key]?.name ?? "";
  return "";
}

async function submit(actor: Actor, state: XpOperationState, op: XpOperation, amount: number, description: string): Promise<void> {
  const plan = xpOperationPlan(state, op, amount, { description, recordedBy: game.user?.id ?? null, id: foundry.utils.randomID(), now: Date.now() });
  if (!plan.ok) return reportError(plan.error);
  const outcome = await submitXpOperation(actor, plan.value);
  if (!outcome.ok) reportError(outcome.error);
}

// Runs one operation end to end. A Language or Faction Training
// acquisition with no name asks it in the dialog; one with a name (from a
// Stamp) shows it, and is refused up front if it's already acquired.
// Every other operation is fully described by `op`.
export async function runXpOperation(actor: Actor, op: XpOperation): Promise<void> {
  const state = operationState(actor);
  const named = namedAcquisition(op);
  const asksName = named !== null && named.name.trim() === "";
  if (named && !asksName) {
    const problem = nameProblem(state, named.kind, named.name);
    if (problem !== null) {
      ui.notifications?.warn(problem);
      return;
    }
  }
  let tier: number | null = null;
  let defaultCost = named?.xpCost ?? 0;
  if (!named) {
    const offer = xpOffer(state, op);
    if (!offer.ok) return reportError(offer.error);
    ({ tier, defaultCost } = offer.value);
  }
  const { subject, description } = describe(op, tier, named ? named.name.trim() : refundedName(state, op));
  const text = named ? ACQUISITION_TEXT[named.kind] : null;
  // Faction Training has no standard price: no cost line, and, asked by
  // name, no subject repeating the title.
  const factionTraining = named?.kind === "factionTraining";
  const result = await XpOperationDialog.prompt({
    title: localize(text?.title ?? `DOS100.xpOperation.title.${op.direction}`),
    subject: text && asksName ? (factionTraining ? "" : localize(text.subject)) : subject,
    detail: text ? "" : description,
    direction: op.direction,
    defaultCost,
    showDefaultCost: !factionTraining,
    ...(named && asksName ? { name: { value: "", label: localize(text!.nameLabel), nameProblem: (name: string) => nameProblem(state, named.kind, name) } } : {}),
  });
  if (result.action === "cancel") return;
  if (!named) return submit(actor, state, op, result.amount, description);
  const name = asksName ? result.name : named.name.trim();
  const confirmed = confirmedAcquisition(op, name, result.amount);
  return submit(actor, state, confirmed, result.amount, describe(confirmed, null, name).description);
}

// Purchases one Weapon Training: the dialog offers only the Trainings not
// yet acquired, filling the chosen one's standard cost (still editable),
// so it states neither the cost nor a subject the title already names.
export async function runWeaponTrainingPurchase(actor: Actor): Promise<void> {
  const state = operationState(actor);
  const available = unpurchasedWeaponTrainings(state.source.weaponTrainings);
  const result = await XpOperationDialog.prompt({
    title: localize("DOS100.xpOperation.purchaseWeaponTraining"),
    subject: "",
    detail: "",
    direction: "purchase",
    defaultCost: available[0]?.xpCost ?? 0,
    showDefaultCost: false,
    choice: {
      label: localize("DOS100.weaponTraining.training"),
      emptyLabel: localize("DOS100.weaponTraining.allAcquired"),
      options: available.map((training) => ({ value: training.id, label: localize(training.labelKey), cost: training.xpCost })),
    },
  });
  if (result.action === "cancel" || !isWeaponTrainingId(result.choice)) return;
  const op: XpOperation = { kind: "weaponTraining", direction: "purchase", id: result.choice };
  return submit(actor, state, op, result.amount, describe(op, null, "").description);
}

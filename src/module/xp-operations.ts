import { CHARACTERISTIC_IDS, type CharacteristicId } from "./characteristic.js";
import { MAX_ADVANCE } from "./advances.js";
import { MAX_MYTHIC_ADVANCE, MYTHIC_CHARACTERISTIC_IDS, type MythicCharacteristicId } from "./base-mythic-characteristics.js";
import { type Language, type Languages, duplicateLanguage, languageAcquisitionProblems } from "./languages.js";
import { type InventoryErrorReason, type PlanResult, getPath, planErr, planOk, sameValue } from "./inventory/plan.js";
import { EDUCATION_TRAININGS } from "./education.js";
import { SKILL_TRAININGS } from "./skill.js";
import { EXPERIENCE_TRANSACTION_TYPES, type ExperienceTransactionType } from "./xp.js";
import { WEAPON_TRAINING_IDS, type WeaponTrainingId, type WeaponTrainings, weaponTraining } from "./weapon-training.js";
import { type FactionTraining, type FactionTrainings, duplicateFactionTraining, factionTrainingProblems, factionTrainingRecord } from "./faction-training.js";

// ── Coordinated XP operations ───────────────────────────────────────────
//
// A purchase or refund changes one authored record on the Actor (an
// advancement count, an upgrade count, a Language) and appends its
// Experience Ledger transaction, in one Actor update. The requester
// builds a plan from the Actor as it saw it when the user confirmed;
// the executor (xp-operation-commit.ts) re-checks the plan's
// expectations against the Actor as stored and prepared *now*, and
// refuses a stale plan rather than applying a decision made against
// state that has since changed. The ledger stays an accounting record:
// counts never come from it, and refunds never parse its descriptions.

// The default costs: ordinary Characteristic and Wound tiers from Mythic
// CU1 p.51, Luck per point (p.51), the generalized Mythic schedule
// (p.70), and a Language (p.9). Each index is the tier being bought:
// index 0 is the first purchase.
export const CHARACTERISTIC_ADVANCE_COSTS: readonly number[] = [200, 400, 800, 1200, 1600];
export const MYTHIC_ADVANCE_COSTS: readonly number[] = [400, 800];
export const WOUND_UPGRADE_COSTS: readonly number[] = [500, 750, 1250, 2000, 3000];
export const LUCK_UPGRADE_COST = 1500;
export const MAX_WOUND_UPGRADES = 5;
export const MAX_LUCK_UPGRADES = 7;
export const LUCK_UPGRADE_COSTS: readonly number[] = Array.from({ length: MAX_LUCK_UPGRADES }, () => LUCK_UPGRADE_COST);

// Localization keys for each tier, by index; ordinary Characteristic tiers
// reuse the Advances level names (index + 1 there, since 0 is "none").
export const WOUND_UPGRADE_TIERS: readonly string[] = ["iron", "copper", "bronze", "steel", "titanium"];

export type XpDirection = "purchase" | "refund";

export type XpOperation =
  | { kind: "characteristic"; id: CharacteristicId; direction: XpDirection }
  | { kind: "mythic"; id: MythicCharacteristicId; direction: XpDirection }
  | { kind: "wounds"; direction: XpDirection }
  | { kind: "luck"; direction: XpDirection }
  | { kind: "language"; direction: "purchase"; key: string; language: Language }
  | { kind: "language"; direction: "refund"; key: string }
  | { kind: "weaponTraining"; direction: XpDirection; id: WeaponTrainingId }
  | { kind: "factionTraining"; direction: "purchase"; key: string; training: FactionTraining }
  | { kind: "factionTraining"; direction: "refund"; key: string };

// The operations that change one keyed record rather than a count.
type RecordOperation = Extract<XpOperation, { kind: "language" | "weaponTraining" | "factionTraining" }>;
type CountedOperation = Exclude<XpOperation, RecordOperation>;

const isRecordOperation = (op: XpOperation): op is RecordOperation =>
  op.kind === "language" || op.kind === "weaponTraining" || op.kind === "factionTraining";

// The part of the Actor an operation reads: its stored source and its
// prepared values (availability and applied advancement), as plain data.
export type XpOperationState = {
  source: {
    characteristics: Record<CharacteristicId, { advances: number }>;
    mythicAdvances: Record<MythicCharacteristicId, number>;
    wounds: { upgrades: number };
    luck: { purchased: number };
    languages: Languages;
    weaponTrainings: WeaponTrainings;
    factionTrainings: FactionTrainings;
  };
  prepared: {
    characteristics: Record<CharacteristicId, { available: string; advancement: number }>;
    mythicCharacteristics: Record<MythicCharacteristicId, { advancement: number } | null>;
  };
};

// What the dialog offers: the tier involved (0-based index into the
// schedule; null for a Language) and the default amount.
export type XpOffer = { tier: number | null; defaultCost: number };

// One expected value at a path of the stored source ("source") or of the
// prepared system data ("prepared"), both rooted at the Actor's `system`.
export type XpExpectation = { on: "source" | "prepared"; path: string; value: unknown };

export type XpLedgerEntry = {
  id: string;
  type: ExperienceTransactionType;
  description: string;
  value: number;
  recordedBy: string | null;
  worldTime: null;
  realTime: number;
};

// A record an XP plan may write beside its entry: a count, a Language,
// a Skill or Education training, or an acquired Education.
export type XpRecordValue = number | string | Language | Record<string, unknown>;

export type XpOperationPlan = {
  // `system`-relative paths to set; each value replaces what's there.
  set: Record<string, XpRecordValue>;
  // `system`-relative paths of keyed records to delete.
  remove: string[];
  expect: XpExpectation[];
  // A Language name that must not duplicate one the Actor has by then.
  uniqueLanguage?: string;
  // Likewise a Faction Training's Faction (open identity normalization).
  uniqueFaction?: string;
  entry: XpLedgerEntry;
};

const isWholeNonnegative = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0;

// The count an operation changes, its cap, the applied count the tier
// comes from, and the expectations that decision rests on.
type Counted = { path: string; stored: number; applied: number; cap: number; costs: readonly number[]; expect: XpExpectation[] };

function counted(state: XpOperationState, op: CountedOperation): PlanResult<Counted> {
  switch (op.kind) {
    case "characteristic": {
      const prepared = state.prepared.characteristics[op.id];
      if (!prepared || prepared.available !== "present") return planErr("stale", `${op.id} isn't present`);
      const stored = state.source.characteristics[op.id]?.advances ?? 0;
      return planOk({
        path: `characteristics.${op.id}.advances`,
        stored,
        // Granted advancements count toward the tier and the cap.
        applied: prepared.advancement,
        cap: MAX_ADVANCE,
        costs: CHARACTERISTIC_ADVANCE_COSTS,
        expect: [
          { on: "prepared", path: `characteristics.${op.id}.available`, value: "present" },
          { on: "prepared", path: `characteristics.${op.id}.advancement`, value: prepared.advancement },
        ],
      });
    }
    case "mythic": {
      const prepared = state.prepared.mythicCharacteristics[op.id];
      if (!prepared) return planErr("stale", `Mythic ${op.id} isn't present`);
      return planOk({
        path: `mythicAdvances.${op.id}`,
        stored: state.source.mythicAdvances[op.id] ?? 0,
        applied: prepared.advancement,
        cap: MAX_MYTHIC_ADVANCE,
        costs: MYTHIC_ADVANCE_COSTS,
        expect: [{ on: "prepared", path: `mythicCharacteristics.${op.id}.advancement`, value: prepared.advancement }],
      });
    }
    case "wounds": {
      const stored = state.source.wounds.upgrades;
      return planOk({ path: "wounds.upgrades", stored, applied: stored, cap: MAX_WOUND_UPGRADES, costs: WOUND_UPGRADE_COSTS, expect: [] });
    }
    case "luck": {
      const stored = state.source.luck.purchased;
      return planOk({ path: "luck.purchased", stored, applied: stored, cap: MAX_LUCK_UPGRADES, costs: LUCK_UPGRADE_COSTS, expect: [] });
    }
  }
}

// Whether the operation is possible now, and what to offer for it: a
// purchase buys the tier after the applied count (granted advancements
// included); a refund defaults to the cost of the tier it removes.
// A keyed record's path, what's stored there now, and (for a purchase)
// the record to write with the duplicate guard it needs.
type Recorded = {
  path: string;
  stored: { xpCost: number } | undefined;
  acquired?: { record: XpRecordValue; xpCost: number; unique?: Pick<XpOperationPlan, "uniqueLanguage" | "uniqueFaction"> };
};

function recorded(state: XpOperationState, op: RecordOperation): PlanResult<Recorded> {
  switch (op.kind) {
    case "language": {
      const path = `languages.${op.key}`;
      const stored = state.source.languages[op.key];
      if (op.direction === "refund") return planOk({ path, stored });
      const problems = languageAcquisitionProblems(state.source.languages, op.language.name, op.language.xpCost);
      if (problems.length > 0) return planErr(problems.includes("duplicate") ? "alreadyInstalled" : "invalidAmount", problems.join(", "));
      const name = op.language.name.trim();
      return planOk({ path, stored, acquired: { record: { name, xpCost: op.language.xpCost }, xpCost: op.language.xpCost, unique: { uniqueLanguage: name } } });
    }
    case "weaponTraining": {
      if (!(WEAPON_TRAINING_IDS as readonly string[]).includes(op.id)) return planErr("notFound", op.id);
      const path = `weaponTrainings.${op.id}`;
      const stored = state.source.weaponTrainings[op.id];
      if (op.direction === "refund") return planOk({ path, stored });
      // The id is the record key, so the stored-absent expectation alone
      // refuses a second, concurrent acquisition.
      if (stored) return planErr("alreadyInstalled", op.id);
      const { xpCost } = weaponTraining(op.id);
      return planOk({ path, stored, acquired: { record: { xpCost }, xpCost } });
    }
    case "factionTraining": {
      const path = `factionTrainings.${op.key}`;
      const stored = state.source.factionTrainings[op.key];
      if (op.direction === "refund") return planOk({ path, stored });
      const problems = factionTrainingProblems(state.source.factionTrainings, op.training.name, op.training.xpCost);
      if (problems.length > 0) return planErr(problems.includes("duplicate") ? "alreadyInstalled" : "invalidAmount", problems.join(", "));
      const record = factionTrainingRecord(op.training.name, op.training.xpCost);
      return planOk({ path, stored, acquired: { record, xpCost: record.xpCost, unique: { uniqueFaction: record.name } } });
    }
  }
}

export function xpOffer(state: XpOperationState, op: XpOperation): PlanResult<XpOffer> {
  if (isRecordOperation(op)) {
    const result = recorded(state, op);
    if (!result.ok) return result;
    const { stored, acquired } = result.value;
    if (op.direction === "refund") return stored ? planOk({ tier: null, defaultCost: stored.xpCost }) : planErr("notFound", result.value.path);
    if (stored) return planErr("alreadyInstalled", result.value.path);
    return planOk({ tier: null, defaultCost: acquired?.xpCost ?? 0 });
  }
  const result = counted(state, op);
  if (!result.ok) return result;
  const { stored, applied, cap, costs } = result.value;
  if (op.direction === "purchase") {
    if (applied >= cap || stored >= cap) return planErr("full");
    return planOk({ tier: applied, defaultCost: costs[applied]! });
  }
  if (stored <= 0) return planErr("empty");
  // The removed tier is the highest applied one; with granted
  // advancements past the cap it can be the cap's own tier.
  const tier = Math.max(0, Math.min(applied, cap) - 1);
  return planOk({ tier, defaultCost: costs[tier]! });
}

// The plan for a confirmed operation at the amount the user settled on.
export function xpOperationPlan(
  state: XpOperationState,
  op: XpOperation,
  amount: number,
  meta: { description: string; recordedBy: string | null; id: string; now: number },
): PlanResult<XpOperationPlan> {
  if (!isWholeNonnegative(amount)) return planErr("invalidAmount");
  const offer = xpOffer(state, op);
  if (!offer.ok) return offer;
  const entry: XpLedgerEntry = { id: meta.id, type: op.direction, description: meta.description, value: amount, recordedBy: meta.recordedBy, worldTime: null, realTime: meta.now };
  if (isRecordOperation(op)) {
    const result = recorded(state, op);
    if (!result.ok) return result;
    const { path, stored, acquired } = result.value;
    if (op.direction === "refund") return planOk({ set: {}, remove: [path], expect: [{ on: "source", path, value: stored }], entry });
    // The record keeps what was actually paid: the confirmed amount.
    const record = { ...(acquired!.record as Record<string, unknown>), xpCost: amount } as XpRecordValue;
    return planOk({ set: { [path]: record }, remove: [], expect: [{ on: "source", path, value: undefined }], ...acquired!.unique, entry });
  }
  const result = counted(state, op);
  if (!result.ok) return result;
  const { path, stored, expect } = result.value;
  const next = op.direction === "purchase" ? stored + 1 : stored - 1;
  return planOk({ set: { [path]: next }, remove: [], expect: [{ on: "source", path, value: stored }, ...expect], entry });
}

// Every other first-party Experience Ledger append (a manual entry, an
// XP-costed Item's acquisition, a Skill's or Education's training change,
// an Education's acquisition or refunded removal) goes through the same
// executor and per-Actor queue as the operations above, so it is
// serialized with them and the entry is appended to the ledger as it is
// at the executor's turn. A coupled record is written in the same update
// as its entry, with the expectations the user's decision rests on (the
// training they saw, the Education being absent or present).
export type XpRecordChange = { set?: Record<string, XpRecordValue>; remove?: string[]; expect?: XpExpectation[] };

export function xpLedgerPlan(
  entry: { type: ExperienceTransactionType; description: string; value: number },
  meta: { recordedBy: string | null; id: string; now: number },
  change: XpRecordChange = {},
): PlanResult<XpOperationPlan> {
  if (!isWholeNonnegative(entry.value)) return planErr("invalidAmount");
  return planOk({
    set: { ...(change.set ?? {}) },
    remove: [...(change.remove ?? [])],
    expect: [...(change.expect ?? [])],
    entry: { id: meta.id, type: entry.type, description: entry.description, value: entry.value, recordedBy: meta.recordedBy, worldTime: null, realTime: meta.now },
  });
}

// ── Checking and applying (used by the executor) ─────────────────────────

const PATH = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_-]+)*$/;
// Only these authored records may be written by an XP operation.
const WRITABLE = [
  ...CHARACTERISTIC_IDS.map((id) => `characteristics.${id}.advances`),
  ...MYTHIC_CHARACTERISTIC_IDS.map((id) => `mythicAdvances.${id}`),
  "wounds.upgrades",
  "luck.purchased",
];
const KEY = "[A-Za-z0-9_-]+";
const isLanguage = (value: unknown): value is Language =>
  value !== null && typeof value === "object" && typeof (value as Language).name === "string" && (value as Language).name.trim() !== "" && isWholeNonnegative((value as Language).xpCost);
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

// The records a plan may write, each with what a valid value is. Anything
// else (another field, another document) is refused.
const RECORD_RULES: { path: RegExp; valid: (value: unknown) => boolean }[] = [
  { path: new RegExp(`^(${WRITABLE.map((p) => p.replaceAll(".", "\\.")).join("|")})$`), valid: isWholeNonnegative },
  { path: new RegExp(`^languages\\.${KEY}$`), valid: isLanguage },
  // A Faction Training has a Language's shape: a named record and its cost.
  { path: new RegExp(`^factionTrainings\\.${KEY}$`), valid: isLanguage },
  // Only the registry's Trainings, each just its cost.
  {
    path: new RegExp(`^weaponTrainings\\.(${WEAPON_TRAINING_IDS.join("|")})$`),
    valid: (v) => isRecord(v) && Object.keys(v).length === 1 && isWholeNonnegative(v["xpCost"]),
  },
  { path: new RegExp(`^skills\\.${KEY}\\.training$`), valid: (v) => (SKILL_TRAININGS as unknown[]).includes(v) },
  { path: new RegExp(`^educations\\.${KEY}\\.training$`), valid: (v) => (EDUCATION_TRAININGS as unknown[]).includes(v) },
  { path: new RegExp(`^educations\\.${KEY}$`), valid: (v) => isRecord(v) && typeof v["name"] === "string" && (EDUCATION_TRAININGS as unknown[]).includes(v["training"]) },
];
const REMOVABLE = new RegExp(`^(languages|educations|weaponTrainings|factionTrainings)\\.${KEY}$`);

// A plan received over a User query is untrusted data: well formed,
// writing at most one XP record beside its entry, with a valid entry.
export function isXpOperationPlan(value: unknown): value is XpOperationPlan {
  if (value === null || typeof value !== "object") return false;
  const plan = value as Partial<XpOperationPlan>;
  if (!isRecord(plan.set) || !Array.isArray(plan.remove) || !Array.isArray(plan.expect)) return false;
  const sets = Object.entries(plan.set);
  if (sets.length + plan.remove.length > 1) return false;
  for (const [path, set] of sets) {
    const rule = RECORD_RULES.find((r) => r.path.test(path));
    if (!rule || !rule.valid(set)) return false;
  }
  if (!plan.remove.every((path) => typeof path === "string" && REMOVABLE.test(path))) return false;
  if (!plan.expect.every((e) => e && (e.on === "source" || e.on === "prepared") && typeof e.path === "string" && PATH.test(e.path))) return false;
  if (plan.uniqueLanguage !== undefined && typeof plan.uniqueLanguage !== "string") return false;
  if (plan.uniqueFaction !== undefined && typeof plan.uniqueFaction !== "string") return false;
  const entry = plan.entry;
  return (
    !!entry &&
    typeof entry.id === "string" &&
    EXPERIENCE_TRANSACTION_TYPES.includes(entry.type) &&
    typeof entry.description === "string" &&
    isWholeNonnegative(entry.value) &&
    (entry.recordedBy === null || typeof entry.recordedBy === "string") &&
    entry.worldTime === null &&
    typeof entry.realTime === "number"
  );
}

// Every expectation that no longer holds, described; empty when the plan
// still applies. `source` and `prepared` are the Actor's `system`.
export function xpPlanFailures(plan: XpOperationPlan, source: unknown, prepared: unknown): string[] {
  const failures: string[] = [];
  for (const { on, path, value } of plan.expect) {
    const actual = getPath(on === "source" ? source : prepared, path);
    if (!sameValue(actual ?? null, value ?? null)) failures.push(`${path} is ${JSON.stringify(actual ?? null)}, expected ${JSON.stringify(value ?? null)}`);
  }
  if (plan.uniqueLanguage !== undefined) {
    const languages = (getPath(source, "languages") ?? {}) as Languages;
    if (duplicateLanguage(languages, plan.uniqueLanguage) !== null) failures.push(`${plan.uniqueLanguage} is already known`);
  }
  if (plan.uniqueFaction !== undefined) {
    const trainings = (getPath(source, "factionTrainings") ?? {}) as FactionTrainings;
    if (duplicateFactionTraining(trainings, plan.uniqueFaction) !== null) failures.push(`${plan.uniqueFaction} Faction Training is already acquired`);
  }
  return failures;
}

// Whether the planned record reads back as planned.
export function xpPlanLanded(plan: XpOperationPlan, source: unknown): boolean {
  const ledger = (getPath(source, "xp.ledger") ?? []) as { id: string }[];
  if (!ledger.some((entry) => entry.id === plan.entry.id)) return false;
  if (plan.remove.some((path) => getPath(source, path) !== undefined)) return false;
  // A whole record (an acquired Education) is cleaned by its data model
  // on the way in, so it's checked for presence; scalars and Languages
  // for their value.
  return Object.entries(plan.set).every(([path, value]) =>
    isRecord(value) && !isLanguage(value) ? getPath(source, path) !== undefined : sameValue(getPath(source, path), value),
  );
}

export const XP_OPERATION_ERROR: Partial<Record<InventoryErrorReason, string>> = {
  full: "DOS100.xpOperation.errors.full",
  empty: "DOS100.xpOperation.errors.empty",
  alreadyInstalled: "DOS100.xpOperation.errors.duplicate",
};

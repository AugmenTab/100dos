import type { DerivationText } from "../derivation/labels.js";
import { type RecipientRef, type ResolutionSnapshot, type RolledPayload } from "./resolution.js";
import { recipientKey } from "./recipients.js";

// ── Apply Healing (Phase 19.9), pure ────────────────────────────────────
//
// What a card's one healing roll restores to each recipient: ordinary
// current Wounds up to the current maximum, and nothing else (Temporary
// Wounds, shields, injuries, embedded objects and statuses are never
// touched; nobody is revived). Wounds may start below 0, and a value
// already over the maximum is never lowered. The amount starts at the
// roll and may be edited to any nonnegative whole number.
//
// `runHealing` is the one application, against ports the dialog supplies:
// every recipient is re-read first, and one that differs from what was
// reviewed stops it with nothing written. Recipients are independent, so
// one that then fails doesn't undo or stop the others; what was written
// and what wasn't are both reported, and nothing is ever replayed.

const H = "DOS100.healing";

export type Wounds = { value: number; max: number | null };

// A recipient as read now: null when it is gone or no longer this user's.
export type HealingRecipient = { ref: RecipientRef; wounds: Wounds | null };

export type HealingRow = { ref: RecipientRef; from: number; to: number; max: number; gain: number } | { ref: RecipientRef; unavailable: true };

export const healingGain = (amount: number, wounds: Wounds): number => (wounds.max === null ? 0 : Math.min(amount, Math.max(0, wounds.max - wounds.value)));

// A typed amount: a nonnegative whole number, or null.
export function healingAmount(value: string): number | null {
  const text = value.trim();
  if (!/^\d+$/.test(text)) return null;
  const amount = Number(text);
  return Number.isSafeInteger(amount) ? amount : null;
}

// The healing a card rolled, or null: an older card, a damage payload, one
// withheld on failure, or none. A rolled zero is still a roll.
export function rolledHealing(snapshot: ResolutionSnapshot): RolledPayload | null {
  const payload = snapshot.payload;
  return payload?.state === "rolled" && payload.kind === "healing" ? payload : null;
}

export const originalAmount = (payload: RolledPayload): number => Math.max(0, payload.total);

export function planHealing(amount: number, recipients: readonly HealingRecipient[]): HealingRow[] {
  return recipients.map(({ ref, wounds }) => {
    if (!wounds || wounds.max === null) return { ref, unavailable: true };
    const gain = healingGain(amount, wounds);
    return { ref, from: wounds.value, to: wounds.value + gain, max: wounds.max, gain };
  });
}

export const effective = (rows: readonly HealingRow[]): boolean => rows.some((r) => "gain" in r && r.gain > 0);

// Whether a recomputed plan is the one reviewed.
export const sameHealing = (a: readonly HealingRow[], b: readonly HealingRow[]): boolean => {
  const shape = (rows: readonly HealingRow[]) => JSON.stringify(rows.map((r) => ("gain" in r ? [recipientKey(r.ref), r.from, r.to, r.max] : [recipientKey(r.ref)])));
  return shape(a) === shape(b);
};

// ── The form ─────────────────────────────────────────────────────────────

export type HealingView = {
  eyebrow: string;
  context: string;
  amount: string;
  invalid: boolean;
  canReset: boolean;
  rows: { name: string; change: string; gain: string }[];
  hint: string | null;
  canApply: boolean;
};

export function healingView(input: { snapshot: ResolutionSnapshot; payload: RolledPayload; draft: string; recipients: readonly HealingRecipient[]; omitted: number }, text: DerivationText): HealingView {
  const { snapshot, payload } = input;
  const amount = healingAmount(input.draft);
  const n = (value: number) => text.number(value);
  // An invalid amount projects nothing: each recipient as it stands.
  const rows = planHealing(amount ?? 0, input.recipients);
  const original = originalAmount(payload);
  const hints = [
    ...(amount === null ? [text.localize(`${H}.invalid`)] : effective(rows) ? [] : [text.localize(`${H}.ineffective`)]),
    ...(input.omitted ? [text.format(`${H}.omitted`, { count: n(input.omitted) })] : []),
  ];
  return {
    eyebrow: [snapshot.shooter?.name, snapshot.source.itemName].filter(Boolean).join(" · "),
    context: text.format(`${H}.context`, { action: snapshot.source.actionName, total: n(original) }),
    amount: input.draft,
    invalid: amount === null,
    canReset: amount !== original,
    rows: rows.map((r) =>
      "gain" in r
        ? { name: r.ref.name, change: `${n(r.from)} → ${n(r.to)} / ${n(r.max)}`, gain: `+${n(r.gain)}` }
        : { name: r.ref.name, change: "—", gain: text.localize(`${H}.unavailable`) },
    ),
    hint: hints.length ? hints.join(" ") : null,
    canApply: amount !== null && effective(rows),
  };
}

// ── The one application ──────────────────────────────────────────────────

export type HealingPorts = {
  // This recipient as stored now, or null.
  read(ref: RecipientRef): Wounds | null;
  // Its write lane.
  lane<T>(ref: RecipientRef, fn: () => Promise<T>): Promise<T>;
  // Current Wounds only, expected at `from`: true only when read back.
  write(ref: RecipientRef, from: number, to: number): Promise<boolean>;
};

export type HealingReport = { outcome: "applied" | "stale" | "nothing" | "partial" | "failed"; healed: string[]; failed: string[] };

export async function runHealing(amount: number, reviewed: readonly HealingRow[], ports: HealingPorts): Promise<HealingReport> {
  const report = (outcome: HealingReport["outcome"], healed: string[] = [], failed: string[] = []): HealingReport => ({ outcome, healed, failed });
  const now = (rows: readonly HealingRow[]) => planHealing(amount, rows.map((r) => ({ ref: r.ref, wounds: ports.read(r.ref) })));
  if (!sameHealing(reviewed, now(reviewed))) return report("stale");
  if (!effective(reviewed)) return report("nothing");
  const healed: string[] = [];
  const failed: string[] = [];
  for (const row of reviewed) {
    if (!("gain" in row) || row.gain === 0) continue;
    let written = false;
    try {
      // Changed since the check above, while earlier recipients were written.
      written = await ports.lane(row.ref, async () => sameHealing([row], now([row])) && (await ports.write(row.ref, row.from, row.to)));
    } catch (error) {
      console.error("100DOS | Apply Healing failed", error);
    }
    (written ? healed : failed).push(row.ref.name);
  }
  return report(failed.length === 0 ? "applied" : healed.length ? "partial" : "failed", healed, failed);
}

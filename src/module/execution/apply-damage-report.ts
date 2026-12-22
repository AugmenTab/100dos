import type { DerivationText } from "../derivation/labels.js";
import type { BlastOutcome, ContingentSpecial, RunReport, Step } from "./apply-damage-run.js";

// ── What a damage run tells whoever applied it (Phase 19.8) ────────────
//
// After an applied, partial or unconfirmed run: what was written and what
// wasn't (a detonation's Blast recipients each by their own result, and
// Effects still owed), what needs the GM, and any Special Damage a
// Supercombine caused that no card shows. A hidden Blast recipient's is
// told only here: only a GM's Blast finds hidden tokens. Pure.

const D = "DOS100.damage";

// `permanent`: the only place it's shown, so it stays until dismissed.
export type DamageWarning = { message: string; permanent: boolean };

export function damageWarnings(run: RunReport, name: string, shown: boolean, text: DerivationText): DamageWarning[] {
  const step = (key: string, data: Record<string, string> = {}) => text.format(`${D}.step.${key}`, data);
  const out: DamageWarning[] = [];
  const say = (key: string, data: Record<string, string>, permanent = false) => out.push({ message: text.format(`${D}.warning.${key}`, data), permanent });

  const specialText = (s: ContingentSpecial) =>
    step("special", {
      name: s.name,
      where: s.key === null ? `#${s.trigger.test}.${s.trigger.hit} ${text.localize(`${D}.consequence.detonation`)}` : `#${s.key}`,
      location: s.location ?? "—",
      severity: String(s.severity),
      roll: String(s.dice.reduce((a, b) => a + b, 0)),
    });
  const stepTexts = (s: Step): string[] => {
    switch (s.kind) {
      case "supercombine":
        return [`${step("rolled")} #${s.test}.${s.hit} (${s.total})`];
      case "blast": {
        const applied = s.outcomes.filter((o) => o.state === "applied").map((o) => o.name);
        return [...(applied.length ? [step("blast", { names: applied.join(", ") })] : []), ...s.outcomes.filter((o) => o.state === "partial").map((o) => step("blast", { names: step("blastShields", { name: o.name }) }))];
      }
      case "shields":
      case "wounds":
        return [s.detonation ? step("ofDetonation", { step: step(s.kind), key: `${s.detonation.test}.${s.detonation.hit}` }) : step(s.kind)];
      default:
        return [step(s.kind)];
    }
  };
  const blastLeft = (b: BlastOutcome): string[] => {
    if (b.state === "applied") return [];
    return [step("blast", { names: b.state === "partial" ? step("blastWounds", { name: b.name }) : step(b.state, { name: b.name }) })];
  };

  const hidden = run.special.filter((s) => s.hidden);
  const unshown = run.special.filter((s) => !s.hidden && !(s.recorded && shown));
  if (hidden.length) say("hidden", { items: hidden.map(specialText).join(", ") }, true);
  if (unshown.length) say("special", { items: unshown.map(specialText).join(", ") }, true);

  const outstanding = run.outstanding.map((o) => (o.startsWith("#") ? o : step(o === "blast" ? "blastDue" : o, { name })));
  const left = () => [...outstanding, ...run.blast.flatMap(blastLeft)].join(", ");
  if (run.outcome === "applied") {
    const items = [...run.attention.map((l) => step(l.state === "failed" ? "failed" : "manual", { name: l.name })), ...run.blast.filter((b) => b.state !== "applied").map((b) => step(b.state, { name: b.name })), ...outstanding];
    if (items.length) say("attention", { name, items: items.join(", ") });
  } else if (run.outcome === "partial") say("partial", { name, done: run.committed.flatMap(stepTexts).join(", "), outstanding: left() });
  else if (run.outcome === "failed" && run.attempted) say("unknown", { name, outstanding: left() });
  return out;
}

import { costLines, shieldBox, woundsBox } from "../chat/damage-view.js";
import type { DerivationText } from "../derivation/labels.js";
import { DAMAGE_TYPES } from "../items/damage.js";
import { adjudications } from "./apply-damage.js";
import type { PoolChange } from "./apply-damage-view.js";
import type { DefenderState } from "./damage-engine.js";
import type { NamedAttempt } from "./named-response.js";
import { type PayloadDraft, damageTypeKeys, initialPayloadDraft, planPayload } from "./payload-damage.js";
import type { RecipientRef, ResolutionSnapshot, RolledPayload } from "./resolution.js";

// ── What Apply Damage shows for a non-Attack use (Phase 19.9) ───────────
//
// One recipient's figures from their current defenses: Shield Integrity,
// Temporary Wounds and Wounds before and after, whether the damage is
// included and why it starts so, how it is applied, and the arithmetic,
// open. Pure: rendered by templates/actors/dialogs/apply-payload-damage.hbs.

const A = "DOS100.payloadDamage";
const D = "DOS100.damage";

type Option = { value: string; label: string; selected: boolean };

export type PayloadViewInput = {
  snapshot: ResolutionSnapshot;
  payload: RolledPayload;
  // The response it is applied after, or null from the original card.
  attempt: NamedAttempt | null;
  candidates: readonly { key: string; ref: RecipientRef }[];
  chosen: string | null;
  state: DefenderState | null;
  draft: PayloadDraft;
};

export type PayloadView = {
  assumption: string;
  context: string;
  rolled: string;
  recipients: Option[] | null;
  pools: PoolChange[];
  include: { checked: boolean; label: string };
  modes: { value: string; label: string; pressed: boolean }[];
  modeHint: string;
  damage: { value: string; invalid: boolean };
  location: { options: Option[]; pierce: { value: string; invalid: boolean } } | null;
  canReset: boolean;
  lines: [string, string][];
  notices: string[];
  canApply: boolean;
};

export function payloadDamageView(input: PayloadViewInput, text: DerivationText): PayloadView {
  const { snapshot, payload, attempt, draft } = input;
  const n = (value: number) => text.number(value);
  const l = (key: string, data?: Record<string, string>) => (data ? text.format(`${A}.${key}`, data) : text.localize(`${A}.${key}`));
  const chosen = input.candidates.find((c) => c.key === input.chosen) ?? null;
  const state = input.state;
  const plan = state ? planPayload(state, payload, draft) : null;
  const pool = (label: string, before: { value: number; max: number | null } | null, after: { value: number } | null): PoolChange => {
    if (!before || !after) return { label, none: true };
    const lost = before.value - after.value;
    return { label, before: before.value, after: after.value, max: before.max, change: lost === 0 ? text.localize(`${D}.noChange`) : text.format(`${D}.loss`, { value: n(lost) }) };
  };
  const start = plan?.result.start ?? null;
  const end = plan?.result.end ?? null;
  const cost = plan && plan.problem === null ? plan.result.costs[0]! : null;
  const original = initialPayloadDraft(payload, draft.include);
  const types = damageTypeKeys(payload).map((key) => text.localize(key)).join(" / ") || text.localize(DAMAGE_TYPES.universal);

  const lines: [string, string][] = !cost
    ? []
    : draft.mode === "direct"
      ? [
          [l("line.damage"), n(cost.damage)],
          [l("line.bypass"), l("line.bypassed")],
          [l("line.temp"), n(cost.tempBefore - cost.tempAfter)],
          [l("line.wounds"), n(cost.woundsBefore - cost.woundsAfter)],
        ]
      : costLines(cost, plan!.event, text);

  const notices: string[] = [];
  if (!chosen) notices.push(l("chooseRecipient"));
  else if (!state) notices.push(l("unavailable", { name: chosen.ref.name }));
  else if (plan!.problem) notices.push(l(`problem.${plan!.problem}`, { name: chosen.ref.name }));
  if (cost?.special) notices.push(l("special", { location: cost.location?.label ?? "—", severity: n(cost.special.severity) }));
  if (cost && state && plan!.event && draft.mode === "location")
    for (const a of adjudications(plan!.event, cost, state)) notices.push(a.kind === "hardlight" ? text.format(`${D}.adjudicate.hardlight`, { dice: n(a.dice) }) : a.kind === "naturalArmor" ? text.format(`${D}.adjudicate.naturalArmor`, { value: n(a.natural) }) : text.format(`${D}.adjudicate.hardHead`, { value: n(a.toughness) }));

  return {
    assumption: l(attempt ? "afterResponse" : "noResponse"),
    context: [snapshot.source.actionName, chosen?.ref.name].filter(Boolean).join(" · "),
    rolled: l("rolled", { total: n(payload.total), pierce: n(payload.pierce) }),
    recipients: input.candidates.length > 1 ? [...(chosen ? [] : [{ value: "", label: l("chooseRecipient"), selected: true }]), ...input.candidates.map((c) => ({ value: c.key, label: c.ref.name, selected: c.key === input.chosen }))] : null,
    pools: start && end
      ? [
          pool(text.localize(`${D}.shieldIntegrity`), shieldBox(start), shieldBox(end)),
          pool(text.localize(`${D}.line.temp`), { value: start.temp, max: null }, { value: end.temp }),
          pool(text.localize(`${D}.wounds`), woundsBox(start), woundsBox(end)),
        ]
      : [],
    include: { checked: draft.include, label: l("include", { reason: attempt ? l(`reason.${attempt.outcome}`, { name: attempt.responder.name }) : l("noResponse") }) },
    modes: (["direct", "location"] as const).map((mode) => ({ value: mode, label: l(`mode.${mode}`), pressed: draft.mode === mode })),
    modeHint: draft.mode === "direct" ? l("hint.direct") : l("hint.location", { types }),
    damage: { value: draft.damage, invalid: plan?.problem === "damage" },
    location: draft.mode === "location"
      ? {
          options: [...(draft.location ? [] : [{ value: "", label: l("chooseLocation"), selected: true }]), ...(state?.locations ?? []).map((x) => ({ value: x.key, label: x.label, selected: x.key === draft.location }))],
          pierce: { value: draft.pierce, invalid: plan?.problem === "pierce" },
        }
      : null,
    canReset: draft.damage !== original.damage || draft.pierce !== original.pierce,
    lines,
    notices,
    canApply: !!plan && plan.problem === null,
  };
}

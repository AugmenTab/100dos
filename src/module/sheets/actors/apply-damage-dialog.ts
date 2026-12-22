import type { DeliveryLine } from "../../chat/action-card-view.js";
import type { ResponseCardFlag } from "../../chat/response-card-view.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { stored as storedEmbedded, ingestEmbeddedConsequences, recordDetonation, recordSupercombineResults } from "../../embedded-commit.js";
import { manageEnergyShields } from "../../energy-shield-reconciler.js";
import {
  type DamageDraft,
  type DamageRow,
  type DamageWrites,
  type EmbeddedPreview,
  attackDamageRows,
  damageConsequences,
  initialDamageDrafts,
  planDamage,
  previewEmbedded,
  responseDamageRows,
} from "../../execution/apply-damage.js";
import { type BlastOutcome, type ContingentSpecial, type DamagePorts, type RunReport, type ShieldWrite, type Step, damageLane, resolveDetonation, runDamage, supercombineCaught } from "../../execution/apply-damage-run.js";
import { damageView } from "../../execution/apply-damage-view.js";
import type { SequenceResult } from "../../execution/damage-engine.js";
import type { RecipientRef, ResolutionSnapshot } from "../../execution/resolution.js";
import { serially } from "../../execution/run-action.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { candidates, sceneFrame } from "./area-placement.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { defenderView, liveRecipient } from "./defender.js";
import { chatMessages } from "./response-dialog.js";

// ── Apply Damage (Phase 19.8) ──────────────────────────────────────────
//
// One recipient's damage, from the Attack card (no defense assumed) or a
// response card (after defenses), reviewed in one form: the selection is
// the only confirmation. Every edit recomputes from the recipient's
// current defenses. One click runs the reviewed selection in the
// recipient's write lane (execution/apply-damage-run.ts): it writes only if
// the result is what was reviewed, checks every write's own result, stops
// at the first failure and says what was and wasn't written.
//
// A response card carries the frozen facts it needs, so it applies on its
// own after its Attack card is gone. Alpha: no shared Applied history.
// Reopening either card starts again from that card's facts against
// current defenses and can apply damage again.

const D = "DOS100.damage";
export const APPLY_DAMAGE_TEMPLATE = "systems/100dos/templates/actors/dialogs/apply-damage.hbs";

// `messageId` is the card the form was opened from; `sourceId` the
// Attack's message (provenance only: it may be gone).
export type DamageRoute =
  | { kind: "attack"; messageId: string; snapshot: ResolutionSnapshot; ref: RecipientRef }
  | { kind: "response"; messageId: string; sourceId: string; snapshot: ResolutionSnapshot; ref: RecipientRef; flag: ResponseCardFlag };

function warn(key: string, data?: Record<string, string>): void {
  ui.notifications?.warn(data ? game.i18n.format(`${D}.warning.${key}`, data) : game.i18n.localize(`${D}.warning.${key}`));
}

// Who can take damage here now: the recorded token's Actor, owned by this
// user, a character with prepared defenses.
function recipient(ref: RecipientRef, quiet = false): { token: { uuid: string; hidden?: boolean }; actor: Actor } | null {
  const live = liveRecipient(ref);
  if (!live) {
    if (!quiet) warn("gone");
    return null;
  }
  if (!live.actor.isOwner) {
    if (!quiet) warn("permission", { name: ref.name });
    return null;
  }
  if (live.actor.type !== "pc" || !defenderView(ref, live.actor)) {
    if (!quiet) warn("notPc", { name: ref.name });
    return null;
  }
  return live;
}

// ── Writes, each checked ────────────────────────────────────────────────

function writeShields(actor: Actor, edits: DamageWrites["shields"]): Promise<ShieldWrite> {
  const primary = (actor.toObject().system as { energyShields: { primarySourceId: string | null } }).energyShields.primarySourceId;
  return manageEnergyShields(actor, { shownPrimary: primary, primary: null, edits: edits.map((s) => ({ itemId: s.itemId, field: "integrity" as const, from: s.from, to: s.to })) });
}

// Wounds and Temporary Wounds in one update, each expected as read: true
// only when the stored values read back are the ones written (an update a
// hook cancelled, or one Foundry refused, resolves without them).
async function writeWounds(actor: Actor, writes: Pick<DamageWrites, "wounds" | "temp">): Promise<boolean> {
  const read = () => {
    const wounds = (actor.toObject().system as { wounds: { value: number; temp?: number | null } }).wounds;
    return { value: wounds.value, temp: Math.max(0, wounds.temp ?? 0) };
  };
  const before = read();
  if ((writes.wounds && before.value !== writes.wounds.from) || (writes.temp && before.temp !== writes.temp.from)) return false;
  try {
    await actor.update({
      ...(writes.wounds ? { "system.wounds.value": writes.wounds.to } : {}),
      ...(writes.temp ? { "system.wounds.temp": writes.temp.to } : {}),
    });
  } catch (error) {
    console.error("100DOS | Wounds update failed", error);
    return false;
  }
  const after = read();
  return (!writes.wounds || after.value === writes.wounds.to) && (!writes.temp || after.temp === writes.temp.to);
}

// The Foundry side of one run, against the recipient's Actor.
function foundryPorts(route: DamageRoute, actor: Actor): DamagePorts {
  const ref = route.ref;
  return {
    read: () => {
      const live = liveRecipient(ref)?.actor;
      const view = live ? defenderView(ref, live) : null;
      return live && view ? { state: view.state, embedded: storedEmbedded(live) } : null;
    },
    shields: (edits) => writeShields(actor, edits),
    wounds: (writes) => writeWounds(actor, writes),
    lodge: async (consequences) => {
      const result = await ingestEmbeddedConsequences(actor, consequences);
      return result.ok ? { ok: true, outcomes: result.value.outcomes } : { ok: false };
    },
    detonate: async (eventId) => {
      const event = storedEmbedded(actor).events[eventId];
      if (!event) return null;
      const trigger = { test: event.trigger.testIndex, hit: event.trigger.hitIndex };
      if (event.roll) return { dice: [...event.roll.dice], trigger };
      const roll = await new Roll(`${event.dice}d10`).evaluate();
      const dice = roll.dice.flatMap((d) => d.results.map((r) => r.result));
      const recorded = await recordDetonation(actor, eventId, dice);
      if (!recorded.ok) return null;
      const kept = storedEmbedded(actor).events[eventId]?.roll;
      return kept ? { dice: [...kept.dice], trigger } : null;
    },
    blast: (eventId, dice) => blastAround(ref, actor, eventId, dice),
    record: async (eventId, results) => (await recordSupercombineResults(actor, eventId, results)).ok,
    deliver: (events) => deliverConfirmed(route.snapshot, events, ref),
  };
}

// Whoever else a detonation's Blast (1 m) catches around the recipient's
// token, by token centre on its Scene (hidden tokens only for a GM). Each
// is resolved from its own current state where this user owns a character
// there (its own write lane, entered inside this run's: see damageLane);
// anyone else, and anyone it doesn't resolve on, is left for the GM. One
// that fails never stops the others.
async function blastAround(ref: RecipientRef, actor: Actor, eventId: string, dice: readonly number[]): Promise<BlastOutcome[]> {
  const token = fromUuidSync(ref.tokenUuid) as { id: string; parent?: { id: string } | null } | null;
  const frame = token?.parent ? sceneFrame(token.parent.id) : null;
  if (!token || !frame) return [];
  const event = storedEmbedded(actor).events[eventId];
  const trigger = { test: event?.trigger.testIndex ?? 0, hit: event?.trigger.hitIndex ?? 0 };
  const out: BlastOutcome[] = [];
  for (const candidate of supercombineCaught(candidates(frame, token.id))) {
    const other: RecipientRef = { tokenUuid: candidate.tokenUuid, actorUuid: candidate.actorUuid, name: candidate.name };
    const outcome = (state: BlastOutcome["state"], special: BlastOutcome["special"] = null): BlastOutcome => ({ name: candidate.name, tokenUuid: candidate.tokenUuid, state, special });
    const live = liveRecipient(other);
    // The same Actor through another token is the recipient: never twice.
    if (!live || live.actor.uuid === actor.uuid || !live.actor.isOwner || live.actor.type !== "pc") {
      out.push(outcome("manual"));
      continue;
    }
    try {
      out.push(
        await serially(live.actor.uuid, async () => {
          const view = defenderView(other, live.actor);
          const detonation = view ? resolveDetonation(view.state, trigger, 0, dice) : null;
          if (!detonation?.ok) return outcome("manual");
          const special = detonation.cost.special ? { location: detonation.cost.location?.label ?? null, severity: detonation.cost.special.severity } : null;
          const { writes } = detonation;
          if (writes.shields.length) {
            const result = await writeShields(live.actor, writes.shields);
            if (result !== "applied" && result !== "unchanged") return outcome("failed");
          }
          if ((writes.wounds || writes.temp) && !(await writeWounds(live.actor, writes))) return outcome(writes.shields.length ? "partial" : "failed");
          return outcome("applied", special);
        }),
      );
    } catch (error) {
      console.error("100DOS | Supercombine Blast failed", error);
      out.push(outcome("failed"));
    }
  }
  return out;
}

// ── Reporting ───────────────────────────────────────────────────────────

function stepText(step: Step): string {
  const l = (key: string) => game.i18n.localize(`${D}.step.${key}`);
  switch (step.kind) {
    case "supercombine":
      return `${l("rolled")} #${step.test}.${step.hit} (${step.total})`;
    case "blast":
      return game.i18n.format(`${D}.step.blast`, { names: step.outcomes.map((o) => o.name).join(", ") });
    case "shields":
    case "wounds":
      return step.detonation ? game.i18n.format(`${D}.step.ofDetonation`, { step: l(step.kind), key: `${step.detonation.test}.${step.detonation.hit}` }) : l(step.kind);
    default:
      return l(step.kind);
  }
}

function outstandingText(item: string, name: string): string {
  return item.startsWith("#") ? item : game.i18n.format(`${D}.step.${item}`, { name });
}

function specialText(s: ContingentSpecial): string {
  const where = s.key === null ? `#${s.trigger.test}.${s.trigger.hit} ${game.i18n.localize(`${D}.consequence.detonation`)}` : `#${s.key}`;
  return game.i18n.format(`${D}.step.special`, { name: s.name, where, location: s.location ?? "—", severity: String(s.severity) });
}

// Effects and Blast recipients the run left for the GM.
function attentionText(lines: readonly DeliveryLine[], blast: readonly BlastOutcome[]): string[] {
  const state = (s: string) => (s === "failed" ? "failed" : s === "partial" ? "partial" : "manual");
  return [
    ...lines.map((l) => game.i18n.format(`${D}.step.${state(l.state)}`, { name: l.name })),
    ...blast.filter((b) => b.state !== "applied").map((b) => game.i18n.format(`${D}.step.${state(b.state)}`, { name: b.name })),
  ];
}

type Reviewed = { result: SequenceResult; embedded: EmbeddedPreview[] };

export class ApplyDamageDialog extends PromptDialog<boolean> {
  static #open = new Map<string, ApplyDamageDialog>();

  protected readonly cancelResult = false;

  #route: DamageRoute;
  #drafts: DamageDraft[] = [];
  #expanded = new Set<string>();
  #reviewed: Reviewed | null = null;
  #busy = false;
  #done = false;
  #hooks: [string, number][] = [];
  #focus: string | null = null;
  #key: string;

  static async open(route: DamageRoute): Promise<boolean> {
    if (!recipient(route.ref)) return false;
    const key = `${route.kind}:${route.messageId}:${route.ref.tokenUuid}`;
    const existing = ApplyDamageDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    return new ApplyDamageDialog(route, key).wait();
  }

  constructor(route: DamageRoute, key: string) {
    super({});
    this.#route = route;
    this.#key = key;
    this.#drafts = initialDamageDrafts(this.#rows() ?? []);
    ApplyDamageDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-apply-damage-window"],
    position: { width: 760 },
    window: { resizable: true },
  };

  static override PARTS = {
    form: { template: APPLY_DAMAGE_TEMPLATE },
  };

  get title(): string {
    return game.i18n.format(`${D}.title`, { name: this.#route.ref.name });
  }

  // The Attack's message, as provenance for lodged objects.
  get #sourceId(): string {
    return this.#route.kind === "attack" ? this.#route.messageId : this.#route.sourceId;
  }

  // This route's rows on the recipient as they are now: the same keys, so
  // the drafts carry over when defenses or anatomy change.
  #rows(actor?: Actor): DamageRow[] | null {
    const live = actor ?? liveRecipient(this.#route.ref)?.actor;
    const view = live ? defenderView(this.#route.ref, live) : null;
    if (!view) return null;
    return this.#route.kind === "attack" ? attackDamageRows(this.#route.snapshot, view) : responseDamageRows(this.#route.snapshot, this.#route.flag.rows);
  }

  #viewModel() {
    const live = liveRecipient(this.#route.ref);
    const view = live ? defenderView(this.#route.ref, live.actor) : null;
    const rows = live ? this.#rows(live.actor) : null;
    if (!live || !view || !rows) return null;
    const plan = planDamage(view.state, rows, this.#drafts);
    const consequences = damageConsequences(this.#route.snapshot, plan, this.#route.ref.tokenUuid, view.anatomySource ?? null, this.#sourceId);
    const embedded = consequences.length ? previewEmbedded(storedEmbedded(live.actor), consequences) : [];
    // What the user is looking at is what a click must still find.
    this.#reviewed = { result: plan.result, embedded };
    const unplaced = this.#route.kind === "attack" ? this.#unplaced(view) : this.#route.flag.rows.flatMap((r) => (r.facts.unplaced?.length ? [r.test] : []));
    return damageView({ defender: view, rows, drafts: this.#drafts, open: this.#expanded, origin: this.#route.kind, action: this.#route.snapshot.source.actionName, embedded, unplaced }, gameText());
  }

  // Tests whose area wasn't placed (nobody reached automatically).
  #unplaced(view: NonNullable<ReturnType<typeof defenderView>>): number[] {
    return this.#route.snapshot.tests.filter((t) => t.target === view.ref.tokenUuid && t.hits.some((h) => h.area && !this.#route.snapshot.areas.some((a) => a.test === t.test && a.hit === h.hit))).map((t) => t.test);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { dialogId: this.id, view: this.#viewModel(), busy: this.#busy };
  }

  // ── Events ────────────────────────────────────────────────────────────

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.#form;
    if (!form) return;
    form.addEventListener("change", (event) => this.#onChange(event));
    form.addEventListener("click", (event) => this.#onClick(event));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#submit();
    });
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    });
    bindFocusTooltips(form);
    if (this.#hooks.length === 0) {
      // Current defenses: any change to the recipient recomputes the form.
      const refresh = (document: unknown) => {
        if (this.#busy || !this.rendered) return;
        const actor = liveRecipient(this.#route.ref)?.actor;
        const parent = (document as { parent?: unknown } | null)?.parent;
        if (document === actor || parent === actor) void this.render();
      };
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem"]) this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      // The card the form came from, or the recipient, gone.
      const gone = () => {
        if (this.#busy) return;
        if (!chatMessages()?.get(this.#route.messageId) || !liveRecipient(this.#route.ref)) void this.close();
      };
      for (const hook of ["deleteChatMessage", "deleteToken", "deleteActor", "deleteScene"]) this.#hooks.push([hook, Hooks.on(hook, gone)]);
    }
    if (this.#focus) {
      form.querySelector<HTMLElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  get #form(): HTMLFormElement | null {
    return this.element?.querySelector<HTMLFormElement>("form[data-apply-damage]") ?? null;
  }

  #patch(key: string, patch: Partial<DamageDraft>): void {
    this.#drafts = this.#drafts.map((d) => (d.key === key ? { ...d, ...patch } : d));
  }

  #onChange(event: Event): void {
    if (this.#busy) return;
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    const key = el.dataset.damageRow;
    if (!key) return;
    if (el.name === "damageLocation") {
      this.#patch(key, { location: el.value || null });
      this.#focus = `select[name="damageLocation"][data-damage-row="${key}"]`;
    } else if (el.name === "damageSelect") {
      this.#patch(key, { selected: (el as HTMLInputElement).checked });
      this.#focus = `input[name="damageSelect"][data-damage-row="${key}"]`;
    } else return;
    void this.render();
  }

  #onClick(event: Event): void {
    if (this.#busy) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-damage-set], button[data-damage-toggle]");
    if (!button) return;
    if (button.dataset.damageSet) {
      const rows = this.#rows() ?? [];
      const reset = button.dataset.damageSet === "reset";
      // Reset: the route's defaults and original locations. Clear: nothing.
      this.#drafts = reset ? initialDamageDrafts(rows) : this.#drafts.map((d) => ({ ...d, selected: false }));
      this.#focus = `button[data-damage-set="${button.dataset.damageSet}"]`;
    } else {
      const key = button.dataset.damageToggle!;
      if (this.#expanded.has(key)) this.#expanded.delete(key);
      else this.#expanded.add(key);
      this.#focus = `button[data-damage-toggle="${key}"]`;
    }
    void this.render();
  }

  // ── Writing ───────────────────────────────────────────────────────────

  async #submit(): Promise<void> {
    // One operation per form: a second click while it runs joins nothing,
    // and a form that already wrote can't write again.
    if (this.#busy || this.#done) return;
    const reviewed = this.#reviewed;
    if (!reviewed) return;
    this.#busy = true;
    void this.render();
    const live = recipient(this.#route.ref);
    if (!live) {
      this.#busy = false;
      return void this.render();
    }
    let run: RunReport;
    try {
      // The runner reports its own failures, written steps included; this
      // only catches what fails before it starts.
      run = await damageLane(live.actor.uuid, async () => {
        if (!chatMessages()?.get(this.#route.messageId)) return { outcome: "gone" as const, committed: [], outstanding: [], attempted: false, attention: [], blast: [], costs: [], special: [] };
        const rows = this.#rows(live.actor) ?? [];
        const view = defenderView(this.#route.ref, live.actor);
        return runDamage(
          { snapshot: this.#route.snapshot, rows, drafts: this.#drafts, recipient: this.#route.ref.tokenUuid, name: this.#route.ref.name, anatomySource: view?.anatomySource ?? null, messageId: this.#sourceId, reviewed },
          foundryPorts(this.#route, live.actor),
        );
      });
    } catch (error) {
      console.error("100DOS | Apply Damage failed", error);
      run = { outcome: "failed", committed: [], outstanding: [], attempted: false, attention: [], blast: [], costs: [], special: [] };
    }
    this.#busy = false;
    this.#report(run);
    if (run.outcome === "applied") {
      this.#done = true;
      await this.settle(true);
      return;
    }
    if (run.committed.length || run.attempted) {
      // Part of it landed, or may have: never retried from this form.
      this.#done = true;
      await this.settle(false);
      return;
    }
    void this.render();
  }

  #report(run: RunReport): void {
    const name = this.#route.ref.name;
    // Special Damage a Supercombine caused that the card doesn't keep.
    const unkept = run.special.filter((s) => !s.recorded).map(specialText);
    if (unkept.length) warn("special", { items: unkept.join(", ") });
    switch (run.outcome) {
      case "applied": {
        const items = attentionText(run.attention, run.blast);
        if (items.length) warn("attention", { name, items: items.join(", ") });
        return;
      }
      case "partial":
        return warn("partial", { name, done: run.committed.map(stepText).join(", "), outstanding: run.outstanding.map((o) => outstandingText(o, name)).join(", ") });
      case "failed":
        if (run.attempted) return warn("unknown", { name, outstanding: run.outstanding.map((o) => outstandingText(o, name)).join(", ") });
        return warn("failed");
      case "stale":
        return warn("stale", { name });
      case "nothing":
        return warn("nothing");
      case "location":
        return warn("location");
      case "gone":
        return warn(chatMessages()?.get(this.#route.messageId) ? "gone" : "source");
      default:
        return warn("failed");
    }
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ApplyDamageDialog.#open.get(this.#key) === this) ApplyDamageDialog.#open.delete(this.#key);
    return super.close(options);
  }
}

// Whether this user can apply damage to the recipient here (the cards'
// controls).
export const canTakeDamage = (ref: RecipientRef): boolean => recipient(ref, true) !== null;

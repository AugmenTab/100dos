import type { ResponseCardFlag } from "../../chat/response-card-view.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { stored as storedEmbedded, ingestEmbeddedConsequences } from "../../embedded-commit.js";
import { manageEnergyShields } from "../../energy-shield-reconciler.js";
import {
  type DamageDraft,
  type DamagePlan,
  type DamageRow,
  type EmbeddedPreview,
  attackDamageRows,
  damageConsequences,
  damageEvents,
  damageWrites,
  initialDamageDrafts,
  planDamage,
  previewEmbedded,
  responseDamageRows,
  sameEmbedded,
  supercombineEvent,
} from "../../execution/apply-damage.js";
import { damageView } from "../../execution/apply-damage-view.js";
import { type SequenceResult, resolveSequence, sameResult } from "../../execution/damage-engine.js";
import type { RecipientRef, ResolutionSnapshot } from "../../execution/resolution.js";
import { serially } from "../../execution/run-action.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { defenderView, liveRecipient } from "./defender.js";
import { type Message, chatMessages, responseMode } from "./response-dialog.js";

// ── Apply Damage (Phase 19.8) ──────────────────────────────────────────
//
// One recipient's damage, from the Attack card (no defense assumed) or a
// response card (after defenses), reviewed in one form: the selection is
// the only confirmation. Every edit recomputes from the recipient's
// current defenses. One click re-reads everything in the recipient's write
// lane, recomputes from the same selection, and writes only if the result
// is what was reviewed; otherwise nothing is written, a warning says so and
// the form refreshes for another look. Shields go through the Energy
// Shield executor (each source expected as read), Wounds in one Actor
// update, then lodged objects, confirmed Effects and any Supercombine.
//
// Alpha: no shared Applied history. Reopening either card starts again from
// that card's facts against current defenses and can apply damage again.

const D = "DOS100.damage";
export const APPLY_DAMAGE_TEMPLATE = "systems/100dos/templates/actors/dialogs/apply-damage.hbs";

export type DamageRoute =
  | { kind: "attack"; messageId: string; snapshot: ResolutionSnapshot; ref: RecipientRef }
  | { kind: "response"; messageId: string; snapshot: ResolutionSnapshot; ref: RecipientRef; flag: ResponseCardFlag };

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

  // This route's rows on the recipient as they are now: the same keys, so
  // the drafts carry over when defenses or anatomy change.
  #rows(actor?: Actor): DamageRow[] | null {
    const live = actor ?? liveRecipient(this.#route.ref)?.actor;
    const view = live ? defenderView(this.#route.ref, live) : null;
    if (!view) return null;
    return this.#route.kind === "attack" ? attackDamageRows(this.#route.snapshot, view) : responseDamageRows(this.#route.snapshot, this.#route.flag.rows);
  }

  #plan(actor: Actor): { plan: DamagePlan; embedded: EmbeddedPreview[]; rows: DamageRow[] } | null {
    const view = defenderView(this.#route.ref, actor);
    const rows = this.#rows(actor);
    if (!view || !rows) return null;
    const plan = planDamage(view.state, rows, this.#drafts);
    const consequences = damageConsequences(this.#route.snapshot, plan, this.#route.ref.tokenUuid, this.#route.messageId);
    return { plan, rows, embedded: consequences.length ? previewEmbedded(storedEmbedded(actor), consequences) : [] };
  }

  #viewModel() {
    const live = liveRecipient(this.#route.ref);
    const view = live ? defenderView(this.#route.ref, live.actor) : null;
    const planned = live ? this.#plan(live.actor) : null;
    if (!view || !planned) return null;
    // What the user is looking at is what a click must still find.
    this.#reviewed = { result: planned.plan.result, embedded: planned.embedded };
    return damageView({ defender: view, rows: planned.rows, drafts: this.#drafts, open: this.#expanded, origin: this.#route.kind, action: this.#route.snapshot.source.actionName, embedded: planned.embedded }, gameText());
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
    const done: string[] = [];
    let outcome: "applied" | "stale" | "invalid" | "failed" = "failed";
    try {
      outcome = await serially(live.actor.uuid, () => this.#write(live.actor, reviewed, done));
    } catch (error) {
      console.error("100DOS | Apply Damage failed", error);
      outcome = "failed";
    }
    this.#busy = false;
    if (outcome === "applied") {
      this.#done = true;
      await this.settle(true);
      return;
    }
    if (done.length) {
      // Part of it landed: never retried from this form.
      this.#done = true;
      warn("partial", { name: this.#route.ref.name, done: done.join(", ") });
      await this.settle(false);
      return;
    }
    if (outcome === "stale") warn("stale", { name: this.#route.ref.name });
    else if (outcome === "failed") warn("failed");
    void this.render();
  }

  // Inside the recipient's lane: re-read, recompute from the same
  // selection, compare with what was reviewed, then write.
  async #write(actor: Actor, reviewed: Reviewed, done: string[]): Promise<"applied" | "stale" | "invalid" | "failed"> {
    if (!chatMessages()?.get(this.#route.messageId)) {
      ui.notifications?.warn(game.i18n.localize("DOS100.response.warning.source"));
      return "invalid";
    }
    const planned = this.#plan(actor);
    if (!planned) return "failed";
    const { plan, embedded } = planned;
    if (plan.selected.length === 0) {
      warn("nothing");
      return "invalid";
    }
    if (plan.problems.length) {
      warn("location");
      return "invalid";
    }
    if (!sameResult(reviewed.result, plan.result) || !sameEmbedded(reviewed.embedded, embedded)) return "stale";

    const label = (key: string) => game.i18n.localize(key);
    const writes = damageWrites(plan.result);
    // Every expectation is checked before the first write.
    const system = actor.toObject().system as { wounds: { value: number; temp: number } };
    if ((writes.wounds && system.wounds.value !== writes.wounds.from) || (writes.temp && system.wounds.temp !== writes.temp.from)) return "stale";
    if (writes.shields.length) {
      const primary = (actor.toObject().system as { energyShields: { primarySourceId: string | null } }).energyShields.primarySourceId;
      const result = await manageEnergyShields(actor, { shownPrimary: primary, primary: null, edits: writes.shields.map((s) => ({ itemId: s.itemId, field: "integrity" as const, from: s.from, to: s.to })) });
      if (result === "conflict") return "stale";
      if (result !== "applied" && result !== "unchanged") return "failed";
      done.push(label(`${D}.shieldIntegrity`));
    }
    if (writes.wounds || writes.temp) {
      await actor.update({
        ...(writes.wounds ? { "system.wounds.value": writes.wounds.to } : {}),
        ...(writes.temp ? { "system.wounds.temp": writes.temp.to } : {}),
      });
      done.push(label(`${D}.wounds`));
    }
    const consequences = damageConsequences(this.#route.snapshot, plan, this.#route.ref.tokenUuid, this.#route.messageId);
    let triggered: string[] = [];
    if (consequences.length) {
      const result = await ingestEmbeddedConsequences(actor, consequences);
      if (!result.ok) throw new Error(`Embedded objects not recorded: ${result.error.reason}`);
      triggered = result.value.outcomes.flatMap((o) => o.events);
      if (result.value.changed) done.push(label(`${D}.consequence.label`));
    }
    await deliverConfirmed(this.#route.snapshot, damageEvents(plan, this.#route.ref.tokenUuid), this.#route.ref);
    for (const [index, eventId] of triggered.entries()) await this.#detonate(actor, eventId, index, done);
    return "applied";
  }

  // A Supercombine the application triggered: its X D10 rolled once, shown
  // with its triggering hit, then applied from the state as it now stands
  // (ignoring Armor, Blast 1 m at the least armored location).
  async #detonate(actor: Actor, eventId: string, index: number, done: string[]): Promise<void> {
    const event = storedEmbedded(actor).events[eventId];
    const view = defenderView(this.#route.ref, actor);
    if (!event || !view) return;
    const roll = await new Roll(`${event.dice}d10`).evaluate();
    const dice = roll.dice.flatMap((d) => d.results.map((r) => r.result));
    const trigger = { test: event.trigger.testIndex, hit: event.trigger.hitIndex };
    const source = chatMessages()?.get(this.#route.messageId) as Message | undefined;
    const mode = responseMode(source ?? { whisper: [], blind: false }, !!liveRecipient(this.#route.ref)?.token.hidden, "public");
    const flavor = game.i18n.format(`${D}.consequence.supercombine`, { weapon: event.weapon, test: `${trigger.test}.${trigger.hit}` });
    await ChatMessage.implementation.create({ author: game.user?.id, speaker: ChatMessage.implementation.getSpeaker({ actor }), flavor, content: "", rolls: [roll] }, { messageMode: mode });
    const result = resolveSequence(view.state, [supercombineEvent(trigger, index, dice)]);
    const writes = damageWrites(result);
    if (writes.shields.length) {
      const primary = (actor.toObject().system as { energyShields: { primarySourceId: string | null } }).energyShields.primarySourceId;
      await manageEnergyShields(actor, { shownPrimary: primary, primary: null, edits: writes.shields.map((s) => ({ itemId: s.itemId, field: "integrity" as const, from: s.from, to: s.to })) });
    }
    if (writes.wounds || writes.temp) {
      await actor.update({
        ...(writes.wounds ? { "system.wounds.value": writes.wounds.to } : {}),
        ...(writes.temp ? { "system.wounds.temp": writes.temp.to } : {}),
      });
    }
    done.push(flavor);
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

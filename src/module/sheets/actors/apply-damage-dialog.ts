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
import { type BlastOutcome, type DamagePorts, type RunReport, type ShieldWrite, damageLane, resolveDetonation, runDamage } from "../../execution/apply-damage-run.js";
import { damageWarnings } from "../../execution/apply-damage-report.js";
import { damageView } from "../../execution/apply-damage-view.js";
import type { SequenceResult } from "../../execution/damage-engine.js";
import { recipientKey } from "../../execution/recipients.js";
import { type RecipientRef, type ResolutionSnapshot, boundTo } from "../../execution/resolution.js";
import { type ActionCardFlag, serially } from "../../execution/run-action.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { supercombineBystanders } from "./area-placement.js";
import { chatRecipients } from "./chat-recipients.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { defenderView, liveRecipient } from "./defender.js";
import { openRecipients } from "./open-recipients.js";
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
export function recipient(ref: RecipientRef, quiet = false): { token: { uuid: string; hidden?: boolean } | null; actor: Actor } | null {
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

export function writeShields(actor: Actor, edits: DamageWrites["shields"]): Promise<ShieldWrite> {
  const primary = (actor.toObject().system as { energyShields: { primarySourceId: string | null } }).energyShields.primarySourceId;
  return manageEnergyShields(actor, { shownPrimary: primary, primary: null, edits: edits.map((s) => ({ itemId: s.itemId, field: "integrity" as const, from: s.from, to: s.to })) });
}

// Wounds and Temporary Wounds in one update, each expected as read: true
// only when the stored values read back are the ones written, false only
// when nothing was (an update a hook cancelled resolves without them).
// Anything between, or an update that rejects, may have written: it throws.
export async function writeWounds(actor: Actor, writes: Pick<DamageWrites, "wounds" | "temp">): Promise<boolean> {
  const read = () => {
    const wounds = (actor.toObject().system as { wounds: { value: number; temp?: number | null } }).wounds;
    return { value: wounds.value, temp: Math.max(0, wounds.temp ?? 0) };
  };
  const before = read();
  if ((writes.wounds && before.value !== writes.wounds.from) || (writes.temp && before.temp !== writes.temp.from)) return false;
  await actor.update({
    ...(writes.wounds ? { "system.wounds.value": writes.wounds.to } : {}),
    ...(writes.temp ? { "system.wounds.temp": writes.temp.to } : {}),
  });
  const after = read();
  if ((!writes.wounds || after.value === writes.wounds.to) && (!writes.temp || after.temp === writes.temp.to)) return true;
  if (after.value === before.value && after.temp === before.temp) return false;
  throw new Error("Wounds were written, but not as sent");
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
      const recorded = await recordDetonation(actor, eventId, dice, ref.tokenUuid || null);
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
// that fails never stops the others. Null when it can't be measured.
async function blastAround(ref: RecipientRef, actor: Actor, eventId: string, dice: readonly number[]): Promise<BlastOutcome[] | null> {
  const caught = supercombineBystanders(ref.tokenUuid ? (fromUuidSync(ref.tokenUuid) as { id: string; parent?: { id: string } | null } | null) : null);
  if (!caught) return null;
  const event = storedEmbedded(actor).events[eventId];
  const trigger = { test: event?.trigger.testIndex ?? 0, hit: event?.trigger.hitIndex ?? 0 };
  const out: BlastOutcome[] = [];
  for (const candidate of caught) {
    const other: RecipientRef = { tokenUuid: candidate.tokenUuid, actorUuid: candidate.actorUuid, name: candidate.name };
    const outcome = (state: BlastOutcome["state"], special: BlastOutcome["special"] = null): BlastOutcome => ({ name: candidate.name, tokenUuid: candidate.tokenUuid, hidden: candidate.hidden, state, special });
    const live = liveRecipient(other);
    // The same Actor through another token is the recipient: never twice.
    if (!live || live.actor.uuid === actor.uuid || !live.actor.isOwner || live.actor.type !== "pc") {
      out.push(outcome("manual"));
      continue;
    }
    let shielded = false;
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
            shielded = true;
          }
          if ((writes.wounds || writes.temp) && !(await writeWounds(live.actor, writes))) return outcome(shielded ? "partial" : "failed");
          return outcome("applied", special);
        }),
      );
    } catch (error) {
      console.error("100DOS | Supercombine Blast failed", error);
      out.push(outcome(shielded ? "partial" : "failed"));
    }
  }
  return out;
}

// ── Reporting ───────────────────────────────────────────────────────────

// Whether an Attack card this user can see still presents the execution on
// this recipient: where its Supercombine lines show.
export function attackCardShown(execution: string, ref: RecipientRef): boolean {
  const key = recipientKey(ref);
  const actor = liveRecipient(ref)?.actor.uuid;
  return (chatMessages()?.contents ?? []).some((m) => {
    const card = (m.flags[game.system.id] as { actionCard?: ActionCardFlag } | undefined)?.actionCard;
    return card?.version === 2 && card.execution === execution && (m as { visible?: boolean }).visible !== false && (card.resolution.recipients.some((r) => recipientKey(r) === key) || (!card.withheld && openRecipients(card.resolution).some((r) => r.actorUuid === actor)));
  });
}

type Reviewed = { result: SequenceResult; embedded: EmbeddedPreview[] };

export class ApplyDamageDialog extends PromptDialog<boolean> {
  static #open = new Map<string, ApplyDamageDialog>();

  protected readonly cancelResult = false;

  #route: DamageRoute;
  // Tests fired at nobody: the snapshot as posted, and whoever the click
  // resolved to. Empty for a card's own recipient.
  #source: ResolutionSnapshot;
  #candidates: readonly RecipientRef[];
  // Several could take it: nothing is shown or written until one is chosen.
  #awaiting: boolean;
  #drafts: DamageDraft[] = [];
  #expanded = new Set<string>();
  #reviewed: Reviewed | null = null;
  #busy = false;
  #done = false;
  #hooks: [string, number][] = [];
  #focus: string | null = null;
  #key: string;

  // Tests fired at nobody: the click resolves who takes them
  // (chat-recipients.ts), and the form switches between them.
  static async openTo(messageId: string, snapshot: ResolutionSnapshot): Promise<boolean> {
    const { route, recipients } = chatRecipients(null);
    const ref = recipients[0];
    if (!ref) {
      ui.notifications?.warn(game.i18n.localize(`DOS100.payloadDamage.warning.${route === "none" ? "none" : "ineligible"}`));
      return false;
    }
    return ApplyDamageDialog.open({ kind: "attack", messageId, snapshot, ref }, recipients);
  }

  static async open(route: DamageRoute, candidates: readonly RecipientRef[] = []): Promise<boolean> {
    if (!recipient(route.ref)) return false;
    const key = `${route.kind}:${route.messageId}:${candidates.length ? `open:${candidates.map(recipientKey).join(",")}` : recipientKey(route.ref)}`;
    const existing = ApplyDamageDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    return new ApplyDamageDialog(route, candidates, key).wait();
  }

  constructor(route: DamageRoute, candidates: readonly RecipientRef[], key: string) {
    super({});
    this.#route = route;
    this.#source = route.snapshot;
    this.#candidates = candidates;
    this.#awaiting = candidates.length > 1;
    this.#key = key;
    this.#take(route.ref);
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
    return this.#awaiting ? game.i18n.localize(`${D}.apply`) : game.i18n.format(`${D}.title`, { name: this.#route.ref.name });
  }

  // Fresh rows for this recipient. One chosen after the roll takes the
  // Tests fired at nobody, and never another target's.
  #take(ref: RecipientRef): void {
    if (this.#candidates.length) {
      this.#route = { ...this.#route, ref, snapshot: boundTo(this.#source, ref) };
    }
    this.#drafts = initialDamageDrafts(this.#rows() ?? []);
    this.#expanded.clear();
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
    const consequences = damageConsequences(this.#route.snapshot, plan, recipientKey(this.#route.ref), view.anatomySource ?? null, this.#sourceId);
    const embedded = consequences.length ? previewEmbedded(storedEmbedded(live.actor), consequences) : [];
    // What the user is looking at is what a click must still find.
    this.#reviewed = { result: plan.result, embedded };
    const unplaced = this.#route.kind === "attack" ? this.#unplaced(view) : this.#route.flag.rows.flatMap((r) => (r.facts.unplaced?.length ? [r.test] : []));
    return damageView({ defender: view, rows, drafts: this.#drafts, open: this.#expanded, origin: this.#route.kind, action: this.#route.snapshot.source.actionName, embedded, unplaced }, gameText());
  }

  // Tests whose area wasn't placed (nobody reached automatically).
  #unplaced(view: NonNullable<ReturnType<typeof defenderView>>): number[] {
    return this.#route.snapshot.tests.filter((t) => t.target === recipientKey(view.ref) && t.hits.some((h) => h.area && !this.#route.snapshot.areas.some((a) => a.test === t.test && a.hit === h.hit))).map((t) => t.test);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const chosen = this.#awaiting ? null : recipientKey(this.#route.ref);
    const placeholder = chosen === null ? [{ value: "", label: game.i18n.localize("DOS100.payloadDamage.chooseRecipient"), selected: true }] : [];
    const recipients = this.#candidates.length > 1 ? [...placeholder, ...this.#candidates.map((r) => ({ value: recipientKey(r), label: r.name, selected: recipientKey(r) === chosen }))] : null;
    return { dialogId: this.id, view: this.#awaiting ? null : this.#viewModel(), recipients, busy: this.#busy };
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
    if (el.name === "recipient") {
      const ref = this.#candidates.find((r) => recipientKey(r) === el.value);
      if (ref && recipient(ref)) {
        this.#awaiting = false;
        this.#take(ref);
      }
      this.#focus = "select[name='recipient']";
      return void this.render(false, { window: { title: this.title } });
    }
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
          { snapshot: this.#route.snapshot, rows, drafts: this.#drafts, recipient: recipientKey(this.#route.ref), name: this.#route.ref.name, anatomySource: view?.anatomySource ?? null, messageId: this.#sourceId, reviewed },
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
    // Whether what a Supercombine caused shows on a card: the Attack's, or
    // once that's gone the surviving response's.
    const { snapshot, ref } = this.#route;
    const shown = attackCardShown(snapshot.execution, ref) || (this.#route.kind === "response" && !!this.#route.flag.snapshot && !!chatMessages()?.get(this.#route.messageId));
    for (const w of damageWarnings(run, name, shown, gameText())) ui.notifications?.warn(w.message, { permanent: w.permanent });
    switch (run.outcome) {
      case "applied":
      case "partial":
        return;
      case "failed":
        if (!run.attempted) warn("failed");
        return;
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

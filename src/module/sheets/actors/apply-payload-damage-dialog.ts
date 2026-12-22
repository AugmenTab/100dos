import { gameText } from "../../derivation/foundry-adapter.js";
import { damageWarnings } from "../../execution/apply-damage-report.js";
import { type RunReport, damageLane } from "../../execution/apply-damage-run.js";
import type { SequenceResult } from "../../execution/damage-engine.js";
import { confirmedDeliveries } from "../../execution/deliveries.js";
import { type NamedAttempt, damageAfter } from "../../execution/named-response.js";
import { type DamageMode, type PayloadDraft, initialPayloadDraft, planPayload, resetPayloadDraft, rolledDamage, runPayloadDamage } from "../../execution/payload-damage.js";
import { payloadDamageView } from "../../execution/payload-damage-view.js";
import { recipientKey } from "../../execution/recipients.js";
import { type RecipientRef, type ResolutionSnapshot, type RolledPayload, pendingSources } from "../../execution/resolution.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { recipient, writeShields, writeWounds } from "./apply-damage-dialog.js";
import { chatRecipients } from "./chat-recipients.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { defenderState, liveRecipient } from "./defender.js";
import { chatMessages } from "./response-dialog.js";

// ── Apply Damage from a non-Attack card (Phase 19.9) ────────────────────
//
// The use's one damage roll on one recipient, from the original card (no
// response assumed) or a response's own message (whose result decides only
// whether the damage starts included). Every edit recomputes from the
// recipient's current defenses; one click writes what was reviewed, or
// nothing if it differs. Neither card changes. Alpha: nothing records that
// a card was applied, so applying both the original and a response counts
// the damage twice.

const D = "DOS100.damage";
const A = "DOS100.payloadDamage";

export type PayloadRoute = { messageId: string; snapshot: ResolutionSnapshot; bound: RecipientRef | null; attempt: NamedAttempt | null };

function warn(key: string, data?: Record<string, string>): void {
  ui.notifications?.warn(data ? game.i18n.format(`${D}.warning.${key}`, data) : game.i18n.localize(`${D}.warning.${key}`));
}

export class ApplyPayloadDamageDialog extends PromptDialog<boolean> {
  static #open = new Map<string, ApplyPayloadDamageDialog>();

  protected readonly cancelResult = false;

  #route: PayloadRoute;
  #payload: RolledPayload;
  #candidates: RecipientRef[];
  #chosen: string | null;
  #draft: PayloadDraft;
  #reviewed: SequenceResult | null = null;
  #busy = false;
  #done = false;
  #hooks: [string, number][] = [];
  #focus: string | null = null;
  #key: string;

  static async open(route: PayloadRoute): Promise<boolean> {
    const payload = rolledDamage(route.snapshot);
    if (!payload) return false;
    const key = `${route.messageId}:${route.bound ? recipientKey(route.bound) : ""}`;
    const existing = ApplyPayloadDamageDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    let candidates: RecipientRef[];
    if (route.bound) {
      if (!recipient(route.bound)) return false;
      candidates = [route.bound];
    } else {
      const resolved = chatRecipients(null);
      candidates = resolved.recipients;
      if (candidates.length === 0) {
        ui.notifications?.warn(game.i18n.localize(`${A}.warning.${resolved.route === "none" ? "none" : "ineligible"}`));
        return false;
      }
    }
    return new ApplyPayloadDamageDialog(route, payload, candidates, key).wait();
  }

  constructor(route: PayloadRoute, payload: RolledPayload, candidates: RecipientRef[], key: string) {
    super({});
    this.#route = route;
    this.#payload = payload;
    this.#candidates = candidates;
    this.#chosen = candidates.length === 1 ? recipientKey(candidates[0]!) : null;
    this.#draft = initialPayloadDraft(payload, route.attempt ? damageAfter(route.attempt) : true);
    this.#key = key;
    ApplyPayloadDamageDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-apply-damage-window"],
    position: { width: 560 },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/apply-payload-damage.hbs" },
  };

  get title(): string {
    return game.i18n.localize(`${D}.apply`);
  }

  get #ref(): RecipientRef | null {
    return this.#candidates.find((c) => recipientKey(c) === this.#chosen) ?? null;
  }

  #state(ref: RecipientRef | null) {
    const actor = ref ? liveRecipient(ref)?.actor : null;
    return actor ? defenderState(actor) : null;
  }

  #viewModel() {
    const state = this.#state(this.#ref);
    // What the user is looking at is what a click must still find.
    this.#reviewed = state ? planPayload(state, this.#payload, this.#draft).result : null;
    return payloadDamageView(
      {
        snapshot: this.#route.snapshot,
        payload: this.#payload,
        attempt: this.#route.attempt,
        candidates: this.#candidates.map((ref) => ({ key: recipientKey(ref), ref })),
        chosen: this.#chosen,
        state,
        draft: this.#draft,
      },
      gameText(),
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { dialogId: this.id, busy: this.#busy, view: this.#viewModel() };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.element?.querySelector<HTMLFormElement>("form[data-payload-damage]");
    if (!form) return;
    form.addEventListener("change", (event) => this.#onChange(event));
    form.addEventListener("click", (event) => {
      if (this.#busy) return;
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-damage-mode], button[data-damage-reset]");
      if (!button) return;
      if (button.dataset.damageMode) {
        this.#draft = { ...this.#draft, mode: button.dataset.damageMode as DamageMode };
        this.#focus = `button[data-damage-mode="${button.dataset.damageMode}"]`;
      } else {
        this.#draft = resetPayloadDraft(this.#draft, this.#payload);
        this.#focus = "[name='damage']";
      }
      void this.render();
    });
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
      const refresh = (document: unknown) => {
        if (this.#busy || !this.rendered) return;
        const actor = this.#ref ? liveRecipient(this.#ref)?.actor : null;
        const parent = (document as { parent?: unknown } | null)?.parent;
        if (actor && (document === actor || parent === actor)) void this.render();
      };
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem"]) this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      const gone = () => {
        if (this.#busy) return;
        if (!chatMessages()?.get(this.#route.messageId) || (this.#ref && !liveRecipient(this.#ref))) void this.close();
      };
      for (const hook of ["deleteChatMessage", "deleteToken", "deleteActor", "deleteScene"]) this.#hooks.push([hook, Hooks.on(hook, gone)]);
    }
    if (this.#focus) {
      form.querySelector<HTMLElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  #onChange(event: Event): void {
    if (this.#busy) return;
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    switch (el.name) {
      case "recipient":
        this.#chosen = el.value || null;
        // A location is one body's: chosen again for another.
        this.#draft = { ...this.#draft, location: null };
        break;
      case "include":
        this.#draft = { ...this.#draft, include: (el as HTMLInputElement).checked };
        break;
      case "damage":
      case "pierce":
        this.#draft = { ...this.#draft, [el.name]: el.value };
        break;
      case "location":
        this.#draft = { ...this.#draft, location: el.value || null };
        break;
      default:
        return;
    }
    if (el.id) this.#focus = `#${CSS.escape(el.id)}`;
    void this.render();
  }

  // ── Writing ───────────────────────────────────────────────────────────

  async #submit(): Promise<void> {
    if (this.#busy || this.#done) return;
    const ref = this.#ref;
    const reviewed = this.#reviewed;
    if (!ref || !reviewed) return;
    this.#busy = true;
    const live = recipient(ref);
    if (!live) {
      this.#busy = false;
      return void this.render();
    }
    void this.render();
    const { snapshot, messageId } = this.#route;
    const sources = pendingSources(snapshot);
    const failed = (outcome: RunReport["outcome"]): RunReport => ({ outcome, committed: [], outstanding: [], attempted: false, attention: [], blast: [], costs: [], special: [] });
    let run: RunReport;
    try {
      run = await damageLane(live.actor.uuid, async () => {
        if (!chatMessages()?.get(messageId)) return failed("gone");
        return runPayloadDamage(
          { payload: this.#payload, draft: this.#draft, reviewed, recipient: recipientKey(ref), owesEffects: (event) => confirmedDeliveries(sources, event).length > 0 },
          {
            read: () => (recipient(ref, true) ? this.#state(ref) : null),
            shields: (edits) => writeShields(live.actor, edits),
            wounds: (writes) => writeWounds(live.actor, writes),
            deliver: (events) => deliverConfirmed(snapshot, events, ref),
          },
        );
      });
    } catch (error) {
      console.error("100DOS | Apply Damage failed", error);
      run = failed("failed");
    }
    this.#busy = false;
    this.#report(run, ref.name);
    if (run.outcome === "applied" || run.committed.length || run.attempted) {
      // Written, or perhaps partly: never offered again from this form.
      this.#done = true;
      await this.settle(run.outcome === "applied");
      return;
    }
    void this.render();
  }

  #report(run: RunReport, name: string): void {
    for (const w of damageWarnings(run, name, false, gameText())) ui.notifications?.warn(w.message, { permanent: w.permanent });
    switch (run.outcome) {
      case "applied":
      case "partial":
        return;
      case "stale":
        return warn("stale", { name });
      case "gone":
        return warn(chatMessages()?.get(this.#route.messageId) ? "gone" : "source");
      default:
        if (!run.attempted) warn("failed");
    }
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ApplyPayloadDamageDialog.#open.get(this.#key) === this) ApplyPayloadDamageDialog.#open.delete(this.#key);
    return super.close(options);
  }
}

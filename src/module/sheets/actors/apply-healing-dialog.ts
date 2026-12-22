import { gameText } from "../../derivation/foundry-adapter.js";
import { type HealingPorts, type HealingRecipient, type HealingReport, type HealingRow, type HealingView, type Wounds, healingAmount, healingView, originalAmount, planHealing, rolledHealing, runHealing } from "../../execution/apply-healing.js";
import type { RecipientRef, ResolutionSnapshot, RolledPayload } from "../../execution/resolution.js";
import { serially } from "../../execution/run-action.js";
import { PromptDialog } from "../prompt-dialog.js";
import { writeWounds } from "./apply-damage-dialog.js";
import { chatRecipients, eligibleRecipient, selfRecipient } from "./chat-recipients.js";
import { defenderState } from "./defender.js";

// ── Apply Healing (Phase 19.9) ──────────────────────────────────────────
//
// A card's one healing roll, applied to whoever the click resolved to
// (chat-recipients.ts), held fixed while the form is open. The form shows
// each recipient's Wounds before and after, from their current values;
// every edit or change behind it recomputes them. One click writes what was
// reviewed or, if anything differs, nothing. Shift + Click applies the
// original roll at once, through the same checks. The card never changes.
//
// This guards one submission, not a history: the same card can be applied
// again, deliberately.

const H = "DOS100.healing";

function warn(key: string, data?: Record<string, string>): void {
  ui.notifications?.warn(data ? game.i18n.format(`${H}.warning.${key}`, data) : game.i18n.localize(`${H}.warning.${key}`));
}

const readWounds = (ref: RecipientRef): Wounds | null => {
  const actor = eligibleRecipient(ref);
  const state = actor ? defenderState(actor) : null;
  return state ? { value: state.wounds, max: state.woundsMax } : null;
};

const ports: HealingPorts = {
  read: readWounds,
  lane: (ref, fn) => {
    const actor = eligibleRecipient(ref);
    return actor ? serially(actor.uuid, fn) : fn();
  },
  write: async (ref, from, to) => {
    const actor = eligibleRecipient(ref);
    return actor ? writeWounds(actor, { wounds: { from, to }, temp: null }) : false;
  },
};

function report(result: HealingReport): void {
  switch (result.outcome) {
    case "applied":
      return;
    case "partial":
      return warn("partial", { healed: result.healed.join(", "), failed: result.failed.join(", ") });
    default:
      return warn(result.outcome);
  }
}

export class ApplyHealingDialog extends PromptDialog<boolean> {
  // One form per card, and one quick application at a time.
  static #open = new Map<string, ApplyHealingDialog>();
  static #quick = new Set<string>();

  protected readonly cancelResult = false;

  #messageId: string;
  #snapshot: ResolutionSnapshot;
  #payload: RolledPayload;
  #refs: RecipientRef[];
  #omitted: number;
  #draft: string;
  #reviewed: HealingRow[] = [];
  #busy = false;
  #done = false;
  #hooks: [string, number][] = [];
  #focus: string | null = null;

  static async open(messageId: string, snapshot: ResolutionSnapshot, quick: boolean): Promise<boolean> {
    const payload = rolledHealing(snapshot);
    if (!payload) return false;
    // A form already open keeps its own recipients.
    const existing = ApplyHealingDialog.#open.get(messageId);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    const { route, recipients, omitted } = chatRecipients(snapshot.self ? selfRecipient(snapshot) : null);
    if (recipients.length === 0) {
      warn(route === "none" ? "none" : route === "controlled" ? "ineligible" : route);
      return false;
    }
    if (quick) return ApplyHealingDialog.#applyNow(messageId, payload, recipients, omitted);
    return new ApplyHealingDialog(messageId, snapshot, payload, recipients, omitted).wait();
  }

  static async #applyNow(messageId: string, payload: RolledPayload, refs: RecipientRef[], omitted: number): Promise<boolean> {
    if (ApplyHealingDialog.#quick.has(messageId)) return false;
    ApplyHealingDialog.#quick.add(messageId);
    try {
      const amount = originalAmount(payload);
      const result = await runHealing(amount, planHealing(amount, refs.map((ref) => ({ ref, wounds: readWounds(ref) }))), ports);
      report(result);
      if (omitted) ui.notifications?.warn(game.i18n.format(`${H}.omitted`, { count: String(omitted) }));
      return result.outcome === "applied";
    } finally {
      ApplyHealingDialog.#quick.delete(messageId);
    }
  }

  constructor(messageId: string, snapshot: ResolutionSnapshot, payload: RolledPayload, refs: RecipientRef[], omitted: number) {
    super({});
    this.#messageId = messageId;
    this.#snapshot = snapshot;
    this.#payload = payload;
    this.#refs = refs;
    this.#omitted = omitted;
    this.#draft = String(originalAmount(payload));
    ApplyHealingDialog.#open.set(messageId, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-apply-healing-window"],
    position: { width: 420 },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/apply-healing.hbs" },
  };

  get title(): string {
    return game.i18n.localize(`${H}.apply`);
  }

  #recipients(): HealingRecipient[] {
    return this.#refs.map((ref) => ({ ref, wounds: readWounds(ref) }));
  }

  #viewModel(): HealingView {
    const recipients = this.#recipients();
    // What the user is looking at is what a click must still find.
    this.#reviewed = planHealing(healingAmount(this.#draft) ?? 0, recipients);
    return healingView({ snapshot: this.#snapshot, payload: this.#payload, draft: this.#draft, recipients, omitted: this.#omitted }, gameText());
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return { dialogId: this.id, busy: this.#busy, view: this.#viewModel() };
  }

  // The projections as the amount is typed, in place: the field keeps its
  // caret. The recipients never change, so neither do the rows.
  #sync(form: HTMLFormElement): void {
    const view = this.#viewModel();
    form.querySelectorAll<HTMLElement>("[data-healing-recipient]").forEach((el, i) => {
      el.querySelector("span")!.textContent = view.rows[i]?.change ?? "";
      el.querySelector("small")!.textContent = view.rows[i]?.gain ?? "";
    });
    const hint = form.querySelector<HTMLElement>("[data-healing-hint]")!;
    hint.textContent = view.hint ?? "";
    hint.hidden = view.hint === null;
    form.querySelector("[name='amount']")!.setAttribute("aria-invalid", String(view.invalid));
    form.querySelector<HTMLButtonElement>("[data-healing-reset]")!.disabled = !view.canReset;
    form.querySelector<HTMLButtonElement>("[data-healing-apply]")!.disabled = !view.canApply;
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.element?.querySelector<HTMLFormElement>("form[data-apply-healing]");
    if (!form) return;
    form.addEventListener("input", (event) => {
      const input = event.target as HTMLInputElement;
      if (this.#busy || input.name !== "amount") return;
      this.#draft = input.value;
      this.#sync(form);
    });
    form.addEventListener("click", (event) => {
      if (this.#busy || !(event.target as HTMLElement).closest("button[data-healing-reset]")) return;
      this.#draft = String(originalAmount(this.#payload));
      this.#focus = "[name='amount']";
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
    if (this.#hooks.length === 0) {
      // Any change to a recipient (Wounds, ownership, what its maximum
      // comes from) recomputes the review.
      const refresh = (document: unknown) => {
        if (this.#busy || !this.rendered) return;
        const actors = this.#refs.map((ref) => eligibleRecipient(ref));
        const uuid = (document as { uuid?: string }).uuid;
        const parent = (document as { parent?: unknown } | null)?.parent;
        if (this.#refs.some((ref) => ref.actorUuid === uuid || ref.tokenUuid === uuid) || actors.some((a) => a && parent === a)) void this.render();
      };
      for (const hook of ["updateActor", "deleteActor", "deleteToken", "createItem", "updateItem", "deleteItem"]) this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      // The card the form came from, gone.
      this.#hooks.push(["deleteChatMessage", Hooks.on("deleteChatMessage", (message: unknown) => {
        if (!this.#busy && (message as { id?: string }).id === this.#messageId) void this.close();
      })]);
    }
    if (this.#focus) {
      form.querySelector<HTMLInputElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  async #submit(): Promise<void> {
    if (this.#busy || this.#done) return;
    const amount = healingAmount(this.#draft);
    if (amount === null) return;
    const reviewed = this.#reviewed;
    this.#busy = true;
    void this.render();
    let result: HealingReport;
    try {
      result = await runHealing(amount, reviewed, ports);
    } finally {
      this.#busy = false;
    }
    report(result);
    // Written, or partly: never offered again from this form.
    if (result.healed.length) {
      this.#done = true;
      await this.settle(result.outcome === "applied");
      return;
    }
    void this.render();
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ApplyHealingDialog.#open.get(this.#messageId) === this) ApplyHealingDialog.#open.delete(this.#messageId);
    return super.close(options);
  }
}

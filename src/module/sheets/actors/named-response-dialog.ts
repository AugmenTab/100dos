import { contributionRows, tooltip } from "../../chat/action-card-view.js";
import { namedCardView, namedFormView, untriggeredLines } from "../../chat/named-response-view.js";
import { TEST_MESSAGE_MODES, type TestMessageMode, initialTestMessageMode } from "../../chat/test-card.js";
import { type CharacteristicId, isCharacteristicId } from "../../characteristic.js";
import type { Contribution } from "../../contribution.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { type NamedAttempt, type NamedResponseFlag, initiatorSide, namedEvent, namedMethods, namedSnapshot, namedTarget, rollNamed } from "../../execution/named-response.js";
import { recipientKey } from "../../execution/recipients.js";
import type { RecipientRef, ResolutionSnapshot } from "../../execution/resolution.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { noteRows, standingConditionals } from "../../test-resolution/conditionals.js";
import { PromptDialog } from "../prompt-dialog.js";
import { toggledConditional } from "../test-notes.js";
import { chatRecipients } from "./chat-recipients.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { type DefenderMethod, type MethodChoice, defenderMethods, liveRecipient } from "./defender.js";
import { type Message, chatMessages, nativeResponseDice, optionLabel, postDefenderMessage, responder, responseMode } from "./response-dialog.js";

// ── Responding to a Healing or Other use (Phase 19.9) ──────────────────
//
// Opened from a card's button for one named response. Bound to a listed
// recipient, that recipient responds; otherwise whoever the click resolved
// to (chat-recipients.ts), chosen in the form when there are several and
// never assumed. The Test resolves against the responder as they are now,
// is rolled once, and posts its own message; the original card, its user
// and earlier responses never change.
//
// Once rolled, the result stands: if posting fails, the form keeps it and
// offers only to post it again, under the same identity, so nothing is
// rerolled and no Effect applies twice.

const R = "DOS100.namedResponse";
export const NAMED_RESPONSE_TEMPLATE = "systems/100dos/templates/actors/dialogs/named-response.hbs";
export const NAMED_RESPONSE_CARD_TEMPLATE = "systems/100dos/templates/chat/named-response-card.hbs";

function warn(key: string): void {
  ui.notifications?.warn(game.i18n.localize(`${R}.warning.${key}`));
}

type Rolled = { id: string; attempt: NamedAttempt; rolls: Roll[]; ref: RecipientRef };

export class NamedResponseDialog extends PromptDialog<boolean> {
  static #open = new Map<string, NamedResponseDialog>();

  protected readonly cancelResult = false;

  #messageId: string;
  #snapshot: ResolutionSnapshot;
  #response: { id: string; name: string; resolution: "opposed" | "resistance" };
  #candidates: RecipientRef[];
  #chosen: string | null;
  #choice: MethodChoice = { characteristic: null, education: null, option: null };
  #situational = 0;
  // The Conditionals chosen for this response, by key.
  #conditionals: string[] = [];
  #mode: TestMessageMode = initialTestMessageMode();
  // The Test as last shown: a click rolls exactly it.
  #shown: string | null = null;
  #rolled: Rolled | null = null;
  #busy = false;
  #hooks: [string, number][] = [];
  #focus: string | null = null;
  #key: string;

  static async open(message: ChatMessage, snapshot: ResolutionSnapshot, bound: RecipientRef | null, responseId: string): Promise<boolean> {
    const response = namedMethods(snapshot).find((m) => m.id === responseId);
    if (!response) return false;
    const key = `${(message as Message).id}:${responseId}:${bound ? recipientKey(bound) : ""}`;
    const existing = NamedResponseDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    let candidates: RecipientRef[];
    if (bound) {
      if (!responder(bound)) return false;
      candidates = [bound];
    } else {
      const resolved = chatRecipients(null);
      candidates = resolved.recipients;
      if (candidates.length === 0) {
        warn(resolved.route === "none" ? "none" : "ineligible");
        return false;
      }
    }
    return new NamedResponseDialog(message as Message, snapshot, response, candidates, key).wait();
  }

  constructor(message: Message, snapshot: ResolutionSnapshot, response: { id: string; name: string; resolution: "opposed" | "resistance" }, candidates: RecipientRef[], key: string) {
    super({});
    this.#messageId = message.id;
    this.#snapshot = snapshot;
    this.#response = response;
    this.#candidates = candidates;
    this.#chosen = candidates.length === 1 ? recipientKey(candidates[0]!) : null;
    this.#key = key;
    NamedResponseDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-response-window"],
    position: { width: 560 },
  };

  static override PARTS = {
    form: { template: NAMED_RESPONSE_TEMPLATE },
  };

  get title(): string {
    return game.i18n.localize(`${R}.${this.#response.resolution}`);
  }

  get #ref(): RecipientRef | null {
    return this.#candidates.find((c) => recipientKey(c) === this.#chosen) ?? null;
  }

  // The response as this responder's Test now.
  #test(): { method: DefenderMethod; tn: number | null; contributions: Contribution[]; signature: string } | null {
    const live = this.#ref ? liveRecipient(this.#ref) : null;
    if (!live) return null;
    const id = `named:${this.#response.id}`;
    const method = defenderMethods(this.#snapshot, live.actor, new Map([[id, this.#choice]]), this.#conditionals).find((m) => m.id === id);
    if (!method) return null;
    const { tn, contributions } = namedTarget(method, this.#situational, game.i18n.localize("DOS100.response.situational"));
    const signature = JSON.stringify([this.#chosen, method.option?.id ?? null, method.test?.characteristic ?? null, method.test?.education ?? null, tn, contributions, method.characteristicModifier, method.critical]);
    return { method, tn, contributions, signature };
  }

  // Drops each choice the Test no longer takes, for good.
  #pruneConditionals(): void {
    if (this.#rolled || this.#conditionals.length === 0) return;
    this.#conditionals = standingConditionals(this.#test()?.method.notes ?? [], this.#conditionals);
  }

  // "Willpower (INT)", or a Characteristic alone, as it is tested.
  #testLabel(method: DefenderMethod): string {
    const option = method.option;
    if (!option) return "—";
    return option.basis.type === "characteristic" || !method.test?.characteristic ? optionLabel(option) : `${option.basis.name} (${method.test.characteristic.toUpperCase()})`;
  }

  #viewModel() {
    const text = gameText();
    const test = this.#test();
    this.#shown = test?.signature ?? null;
    const method = test?.method;
    const educations = method?.test?.educations ?? [];
    return namedFormView(
      {
        snapshot: this.#snapshot,
        response: this.#response,
        candidates: this.#candidates.map((ref) => ({ key: recipientKey(ref), ref })),
        chosen: this.#chosen,
        test: test && method
          ? {
              tn: test.tn,
              tip: test.tn === null ? "" : tooltip([text.localize("DOS100.actionCard.tn"), text.number(test.tn)], contributionRows(test.contributions, text)),
              using: method.options.map((o) => ({ value: o.id, label: optionLabel(o), selected: o.id === method.option?.id })),
              characteristics: (method.test?.characteristics ?? []).map((c) => ({ value: c, label: c.toUpperCase(), selected: c === method.test?.characteristic })),
              educations: educations.length ? [{ value: "", label: game.i18n.localize("DOS100.response.noEducation"), selected: !method.test?.education }, ...educations.map((e) => ({ value: e.identifier, label: e.name, selected: e.identifier === method.test?.education }))] : [],
              notes: noteRows(method.notes, this.#conditionals),
            }
          : null,
        situational: this.#situational,
        modes: TEST_MESSAGE_MODES.map((mode) => ({ value: mode, label: game.i18n.localize(`DOS100.test.mode.${mode}`), selected: mode === this.#mode })),
        initiator: this.#response.resolution === "opposed" ? initiatorSide(this.#snapshot) : null,
        rolled: this.#rolled !== null,
        busy: this.#busy,
      },
      text,
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.#pruneConditionals();
    return { dialogId: this.id, view: this.#viewModel() };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.element?.querySelector<HTMLFormElement>("form[data-named-response-form]");
    if (!form) return;
    form.addEventListener("change", (event) => this.#onChange(event));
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
        if (!actor || (document !== actor && parent !== actor)) return;
        this.#pruneConditionals();
        void this.render();
      };
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem"]) this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      const gone = () => {
        // A rolled result is posted whatever became of its source.
        if (this.#busy || this.#rolled) return;
        if (!chatMessages()?.get(this.#messageId) || (this.#ref && !liveRecipient(this.#ref))) void this.close();
      };
      for (const hook of ["deleteChatMessage", "deleteToken", "deleteActor", "deleteScene"]) this.#hooks.push([hook, Hooks.on(hook, gone)]);
    }
    if (this.#focus) {
      form.querySelector<HTMLElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  #onChange(event: Event): void {
    if (this.#busy || this.#rolled) return;
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    switch (el.name) {
      case "responder":
        this.#chosen = el.value || null;
        this.#choice = { characteristic: null, education: null, option: null };
        this.#conditionals = [];
        break;
      case "conditional":
        this.#conditionals = toggledConditional(this.#conditionals, el as HTMLInputElement);
        this.#focus = `[name="conditional"][value="${CSS.escape(el.value)}"]`;
        break;
      case "using":
        this.#choice = { characteristic: null, education: null, option: el.value };
        break;
      case "characteristic":
        this.#choice = { ...this.#choice, characteristic: isCharacteristicId(el.value) ? (el.value as CharacteristicId) : null };
        break;
      case "education":
        this.#choice = { ...this.#choice, education: el.value || null };
        break;
      case "situational": {
        const value = Math.trunc(Number(el.value));
        this.#situational = Number.isFinite(value) ? value : 0;
        break;
      }
      case "mode":
        if ((TEST_MESSAGE_MODES as readonly string[]).includes(el.value)) this.#mode = el.value as TestMessageMode;
        return;
      default:
        return;
    }
    if (el.id) this.#focus = `#${CSS.escape(el.id)}`;
    this.#pruneConditionals();
    void this.render();
  }

  // ── Rolling, then posting ─────────────────────────────────────────────

  async #submit(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      if (!this.#rolled) {
        const rolled = await this.#roll();
        if (!rolled) return;
        this.#rolled = rolled;
      }
      await this.#post(this.#rolled);
      this.#busy = false;
      await this.settle(true);
    } catch (error) {
      console.error("100DOS | Response failed", error);
      warn(this.#rolled ? "unposted" : "failed");
    } finally {
      this.#busy = false;
      if (this.rendered) void this.render();
    }
  }

  async #roll(): Promise<Rolled | null> {
    const ref = this.#ref;
    if (!ref) return null;
    if (!chatMessages()?.get(this.#messageId)) {
      warn("source");
      return null;
    }
    const live = responder(ref);
    if (!live) return null;
    const shown = this.#shown;
    const test = this.#test();
    if (!test || test.tn === null) return null;
    if (test.signature !== shown) {
      warn("changed");
      return null;
    }
    const { dice, rolls } = nativeResponseDice();
    const attempt = await rollNamed(this.#snapshot, test.method, { name: ref.name, test: this.#testLabel(test.method), tn: test.tn, contributions: test.contributions }, dice);
    return { id: foundry.utils.randomID(), attempt, rolls, ref };
  }

  async #post({ id, attempt, rolls, ref }: Rolled): Promise<void> {
    // Posted by an attempt that then failed to hear of it.
    const posted = (chatMessages()?.contents ?? []).some((m) => (m.flags[game.system.id] as { namedResponse?: NamedResponseFlag } | undefined)?.namedResponse?.id === id);
    if (posted) return;
    const live = liveRecipient(ref);
    if (!live) throw new Error("The responder is gone");
    // The source card gone since the roll: its audience is unknown, so the
    // result stays with the GMs.
    const message = chatMessages()?.get(this.#messageId) ?? { whisper: ["gm"], blind: false };
    const mode = responseMode(message, !!live.token?.hidden, this.#mode);
    const deliveries = [...(await deliverConfirmed(this.#snapshot, [namedEvent(attempt, ref, id)], ref)), ...untriggeredLines(this.#snapshot, attempt, gameText())];
    const flag: NamedResponseFlag = {
      version: 1,
      id,
      source: { messageId: this.#messageId, execution: this.#snapshot.execution },
      responder: ref,
      mode,
      attempt,
      snapshot: namedSnapshot(this.#snapshot, ref),
    };
    const view = namedCardView(flag, mode === "public" ? null : game.i18n.localize(`DOS100.test.mode.${mode}`), deliveries, gameText());
    const html = await foundry.applications.handlebars.renderTemplate(NAMED_RESPONSE_CARD_TEMPLATE, view);
    await postDefenderMessage(html, rolls, live, mode, { namedResponse: flag });
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (NamedResponseDialog.#open.get(this.#key) === this) NamedResponseDialog.#open.delete(this.#key);
    return super.close(options);
  }
}

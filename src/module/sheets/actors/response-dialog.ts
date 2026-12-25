import type { DeliveryLine } from "../../chat/action-card-view.js";
import { type ResponseCardFlag, responseCardView, responseSnapshot, responseSource } from "../../chat/response-card-view.js";
import { TEST_MESSAGE_MODES, type TestMessageMode, initialTestMessageMode } from "../../chat/test-card.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { recipientKey } from "../../execution/recipients.js";
import { type RecipientRef, type ResolutionSnapshot, boundTo } from "../../execution/resolution.js";
import { type DisplayMethod, responseView } from "../../execution/response-use-view.js";
import { type ResponseDice, type RowDraft, initialDrafts, responseEvents, rollResponses, rowFacts } from "../../execution/responses.js";
import type { TestOption } from "../../items/action-authoring.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { type TestNote, noteRows, standingConditionals } from "../../test-resolution/conditionals.js";
import { PromptDialog } from "../prompt-dialog.js";
import { toggledConditional } from "../test-notes.js";
import { chatRecipients } from "./chat-recipients.js";
import { deliverConfirmed } from "./confirmed-effects.js";
import { type DefenderMethod, type MethodChoice, defenderMethods, defenderView, liveRecipient } from "./defender.js";

// ── The response dialog (Phase 19.7) ────────────────────────────────────
//
// Opened from an Attack card's per-recipient controls: one defender
// reviews every executed Test, chooses and corrects responses, sees the
// projected outcomes, and rolls them in firing order. It reads the card's
// frozen snapshot and the defender's current defenses, and writes nothing
// but its own message (and the Effects a known response result delivers).
// Nothing on the Attack's card or its user changes.

const P = "DOS100.response";
export const RESPONSE_TEMPLATE = "systems/100dos/templates/actors/dialogs/response.hbs";
export const RESPONSE_CARD_TEMPLATE = "systems/100dos/templates/chat/response-card.hbs";

export type Message = ChatMessage & { id: string; whisper: string[]; blind: boolean; flags: Record<string, unknown> };

// The world's chat log (not in the hand-written Foundry types).
export const chatMessages = () => (game as unknown as { messages?: { contents: Message[]; get(id: string): Message | undefined } }).messages;

export function warn(key: string, data?: Record<string, string>): void {
  ui.notifications?.warn(data ? game.i18n.format(`${P}.warning.${key}`, data) : game.i18n.localize(`${P}.warning.${key}`));
}

// Who can respond as this recipient now: its token still on its Scene with
// the recorded Actor, owned by this user, a character with prepared data.
export function responder(ref: RecipientRef, quiet = false): { token: { uuid: string; hidden?: boolean } | null; actor: Actor } | null {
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

export const optionLabel = (option: TestOption): string =>
  option.basis.type === "characteristic"
    ? option.basis.characteristic.toUpperCase()
    : `${option.basis.name} (${option.basis.characteristics.map((c) => c.toUpperCase()).join("/") || "—"})`;

const shortOf = (method: DefenderMethod): string =>
  method.kind === "evade" ? "AGI" : method.kind === "parry" ? "WFM" : method.option ? optionLabel(method.option) : "—";

// A response never widens the Attack's audience: a whispered or blind
// source card, or a hidden defender, keeps it to the GMs.
export function responseMode(source: { whisper: readonly string[]; blind: boolean }, hidden: boolean, chosen: TestMessageMode): TestMessageMode {
  if (hidden || source.blind || source.whisper.length > 0) return chosen === "public" ? "gm" : chosen;
  return chosen;
}

export class ResponseDialog extends PromptDialog<boolean> {
  static #open = new Map<string, ResponseDialog>();

  protected readonly cancelResult = false;

  #messageId: string;
  #source: ResolutionSnapshot;
  // Opened for Tests fired at nobody: the defender was chosen on the click.
  #chosen: boolean;
  // Several could respond: nothing rolls until one is chosen.
  #awaiting: boolean;
  #candidates: RecipientRef[];
  #ref: RecipientRef;
  #method: string;
  #drafts: RowDraft[] = [];
  #situational = 0;
  #openRow: number | null = null;
  #mode: TestMessageMode = initialTestMessageMode();
  #choices = new Map<string, MethodChoice>();
  #education: string | null = null;
  // The Conditionals chosen for this response, by key, and those last shown
  // as applied: a roll never applies others.
  #conditionals: string[] = [];
  #shown: string | null = null;
  #busy = false;
  #hooks: [string, number][] = [];
  #key: string;

  // From a card's control: this defender, with the clicked method on every
  // eligible row. A dialog already open for that card and defender comes
  // to the front instead. Without one (`bound` null: Tests fired at
  // nobody), the click resolves who responds (chat-recipients.ts).
  static async open(message: ChatMessage, snapshot: ResolutionSnapshot, bound: RecipientRef | null, method: string): Promise<boolean> {
    const resolved = bound ? null : chatRecipients(null);
    const chosen = resolved?.recipients ?? [];
    const ref = bound ?? chosen[0];
    if (!ref) {
      ui.notifications?.warn(game.i18n.localize(`DOS100.namedResponse.warning.${resolved?.route === "none" ? "none" : "ineligible"}`));
      return false;
    }
    if (!responder(ref)) return false;
    const key = `${(message as Message).id}:${bound ? recipientKey(bound) : `open:${chosen.map(recipientKey).join(",")}`}`;
    const existing = ResponseDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    const candidates = bound ? snapshot.recipients.filter((r) => responder(r, true)) : chosen;
    return new ResponseDialog(message as Message, snapshot, candidates, ref, method, key, !bound).wait();
  }

  constructor(message: Message, snapshot: ResolutionSnapshot, candidates: RecipientRef[], ref: RecipientRef, method: string, key: string, chosen: boolean) {
    super({});
    this.#messageId = message.id;
    this.#source = snapshot;
    this.#chosen = chosen;
    this.#awaiting = chosen && candidates.length > 1;
    this.#candidates = candidates.length ? candidates : [ref];
    this.#ref = ref;
    this.#method = method;
    this.#key = key;
    this.#reset();
    ResponseDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-response-window"],
    position: { width: 820 },
    window: { resizable: true },
  };

  static override PARTS = {
    form: { template: RESPONSE_TEMPLATE },
  };

  get title(): string {
    return this.#viewModel()?.title ?? game.i18n.localize(`${P}.title.respond`);
  }

  // What the card recorded, aimed at the defender chosen for it.
  get #snapshot(): ResolutionSnapshot {
    return this.#chosen ? boundTo(this.#source, this.#ref) : this.#source;
  }

  #defender() {
    const live = liveRecipient(this.#ref);
    if (!live) return null;
    const view = defenderView(this.#ref, live.actor);
    return view ? { live, view } : null;
  }

  #methods(actor: Actor): (DisplayMethod & DefenderMethod)[] {
    const choices = new Map(this.#choices);
    for (const id of ["evade", "parry"]) choices.set(id, { characteristic: null, option: null, ...choices.get(id), education: this.#education });
    return defenderMethods(this.#snapshot, actor, choices, this.#conditionals).map((m) => ({ ...m, short: shortOf(m) }));
  }

  // The Conditionals of the methods the rows use, each once.
  #notes(methods: readonly DefenderMethod[]): TestNote[] {
    const used = new Set(this.#drafts.map((d) => d.method));
    return [...new Map(methods.filter((m) => used.has(m.id)).flatMap((m) => m.notes.map((n) => [n.key, n] as const))).values()];
  }

  // Drops each choice no row's Test takes any more, for good.
  #pruneConditionals(): void {
    if (this.#conditionals.length === 0) return;
    const d = this.#defender();
    this.#conditionals = standingConditionals(d ? this.#notes(this.#methods(d.live.actor)) : [], this.#conditionals);
  }

  #applied(methods: readonly DefenderMethod[]): string {
    const used = new Set(this.#drafts.map((d) => d.method));
    return JSON.stringify(methods.filter((m) => used.has(m.id)).flatMap((m) => (m.conditionals ?? []).map((c) => [m.id, c.key, c.label, c.value])));
  }

  // The user's own edit: what it leaves applied is what they see.
  #edited(): void {
    this.#pruneConditionals();
    const d = this.#defender();
    if (d) this.#shown = this.#applied(this.#methods(d.live.actor));
    void this.render();
  }

  // Fresh rows for the current defender: their hits and exposures checked,
  // the clicked method on each (or the first legal one).
  #reset(): void {
    const d = this.#defender();
    if (!d) return;
    const methods = this.#methods(d.live.actor);
    const method = methods.find((m) => m.id === this.#method)?.id ?? methods[0]?.id ?? this.#method;
    this.#drafts = initialDrafts(this.#snapshot, d.view, method);
    this.#conditionals = [];
    this.#openRow = null;
  }

  #viewModel() {
    const d = this.#defender();
    if (!d) return null;
    const methods = this.#methods(d.live.actor);
    const text = gameText();
    const evasion = methods.find((m) => m.kind !== "named");
    const educations = evasion?.test?.educations ?? [];
    const single = methods.length === 1 ? methods[0]! : null;
    return responseView(
      {
        snapshot: this.#snapshot,
        defenders: this.#candidates.map((ref) => ({ ref, label: ref.name })),
        defender: d.view,
        methods,
        drafts: this.#drafts,
        notes: noteRows(this.#notes(methods), this.#conditionals),
        situational: this.#situational,
        open: this.#openRow,
        mode: this.#mode,
        modeOptions: TEST_MESSAGE_MODES.map((mode) => ({ value: mode, label: game.i18n.localize(`DOS100.test.mode.${mode}`) })),
        testUsing: single ? single.options.map((o) => ({ value: o.id, label: single.kind === "named" ? optionLabel(o) : game.i18n.format(`${P}.evasionTest`, { characteristic: single.short }), selected: o.id === single.option?.id })) : null,
        educations: educations.length ? [{ value: "", label: game.i18n.localize(`${P}.noEducation`), selected: !this.#education }, ...educations.map((e) => ({ value: e.identifier, label: e.name, selected: e.identifier === this.#education }))] : null,
      },
      text,
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.#pruneConditionals();
    const d = this.#defender();
    this.#shown = d ? this.#applied(this.#methods(d.live.actor)) : null;
    const choosing = this.#awaiting ? [{ value: "", label: game.i18n.localize("DOS100.namedResponse.chooseResponder") }, ...this.#candidates.map((r) => ({ value: recipientKey(r), label: r.name }))] : null;
    return { dialogId: this.id, view: this.#viewModel(), choosing };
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
      // The defender's current defenses: any change to its Actor or Items
      // recomputes every projection.
      const refresh = (document: unknown) => {
        if (this.#busy || !this.rendered) return;
        const actor = liveRecipient(this.#ref)?.actor;
        const parent = (document as { parent?: unknown } | null)?.parent;
        if (document !== actor && parent !== actor) return;
        this.#pruneConditionals();
        void this.render();
      };
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem"]) this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      const gone = () => {
        if (this.#busy) return;
        if (!chatMessages()?.get(this.#messageId) || !liveRecipient(this.#ref)) void this.close();
      };
      for (const hook of ["deleteChatMessage", "deleteToken", "deleteActor", "deleteScene"]) this.#hooks.push([hook, Hooks.on(hook, gone)]);
    }
    if (this.#focus) {
      form.querySelector<HTMLElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  #focus: string | null = null;

  get #form(): HTMLFormElement | null {
    return this.element?.querySelector<HTMLFormElement>("form[data-response-dialog]") ?? null;
  }

  #patch(test: number, patch: Partial<RowDraft>): void {
    this.#drafts = this.#drafts.map((d) => (d.test === test ? { ...d, ...patch } : d));
  }

  #onChange(event: Event): void {
    const el = event.target as HTMLInputElement | HTMLSelectElement;
    const row = Number(el.dataset.row ?? el.dataset.rowSelect);
    const number = () => {
      const value = Math.trunc(Number(el.value));
      return Number.isFinite(value) ? value : 0;
    };
    switch (el.name || (el.dataset.rowSelect ? "select" : "")) {
      case "defender": {
        const ref = this.#candidates.find((r) => recipientKey(r) === el.value);
        if (ref && responder(ref)) {
          this.#ref = ref;
          this.#awaiting = false;
          this.#reset();
        }
        break;
      }
      case "bulk":
        if (el.value !== "mixed") {
          this.#method = el.value;
          this.#drafts = this.#drafts.map((d) => ({ ...d, method: el.value }));
        }
        break;
      case "using": {
        const method = this.#drafts[0]?.method ?? this.#method;
        this.#choices.set(method, { characteristic: null, education: null, ...this.#choices.get(method), option: el.value });
        break;
      }
      case "education":
        this.#education = el.value || null;
        break;
      case "conditional":
        this.#conditionals = toggledConditional(this.#conditionals, el as HTMLInputElement);
        this.#focus = `[name="conditional"][value="${CSS.escape(el.value)}"]`;
        break;
      case "situational":
        this.#situational = number();
        break;
      case "mode":
        if ((TEST_MESSAGE_MODES as readonly string[]).includes(el.value)) this.#mode = el.value as TestMessageMode;
        return;
      case "select":
        this.#patch(row, { selected: (el as HTMLInputElement).checked });
        this.#focus = `[data-row-select="${row}"]`;
        break;
      case "rowTarget":
        this.#patch(row, { target: el.value, location: null });
        this.#focus = `select[name="rowTarget"][data-row="${row}"]`;
        break;
      case "rowLocation":
        this.#patch(row, { location: el.value || null });
        this.#focus = `select[name="rowLocation"][data-row="${row}"]`;
        break;
      case "rowAttackModifier":
        this.#patch(row, { attackModifier: number() });
        this.#focus = `input[name="rowAttackModifier"][data-row="${row}"]`;
        break;
      case "rowResponseModifier":
        this.#patch(row, { responseModifier: number() });
        this.#focus = `input[name="rowResponseModifier"][data-row="${row}"]`;
        break;
      default:
        return;
    }
    if (!this.#focus && el.id) this.#focus = `#${CSS.escape(el.id)}`;
    this.#edited();
  }

  #onClick(event: Event): void {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-select], button[data-row-method], button[data-toggle-row]");
    if (!button) return;
    const d = this.#defender();
    if (!d) return;
    if (button.dataset.select) {
      const kind = button.dataset.select;
      this.#drafts = this.#drafts.map((draft) => ({ ...draft, selected: kind === "all" ? true : kind === "hits" ? !!rowFacts(this.#snapshot, draft, d.view)?.own : false }));
      this.#focus = `button[data-select="${kind}"]`;
    } else if (button.dataset.rowMethod) {
      const test = Number(button.dataset.rowMethod);
      this.#patch(test, { method: button.dataset.method ?? this.#method });
      this.#focus = `button[data-row-method="${test}"][data-method="${button.dataset.method}"]`;
    } else {
      const test = Number(button.dataset.toggleRow);
      this.#openRow = this.#openRow === test ? null : test;
      this.#focus = `button[data-toggle-row="${test}"]`;
    }
    this.#edited();
  }

  // ── Rolling ───────────────────────────────────────────────────────────

  async #submit(): Promise<void> {
    if (this.#busy || this.#awaiting) return;
    this.#busy = true;
    try {
      const message = chatMessages()?.get(this.#messageId);
      if (!message) return warn("source");
      const live = responder(this.#ref);
      if (!live) return;
      const view = defenderView(this.#ref, live.actor)!;
      const methods = this.#methods(live.actor);
      const byId = new Map(methods.map((m) => [m.id, m] as const));
      const selected = this.#drafts.filter((d) => d.selected);
      if (selected.length === 0) return warn("nothing");
      if (selected.some((d) => byId.get(d.method)?.value === null || !byId.has(d.method))) return warn("unresolved");
      if (this.#applied(methods) !== this.#shown) {
        warn("changed");
        void this.render();
        return;
      }
      const facts = this.#drafts.map((d) => rowFacts(this.#snapshot, d, view));
      const { dice, rolls } = nativeResponseDice();
      const rows = await rollResponses(this.#snapshot, facts, this.#drafts, byId, this.#situational, dice);
      const id = foundry.utils.randomID();
      const deliveries = await deliverConfirmed(this.#snapshot, responseEvents(rows, recipientKey(this.#ref), id), this.#ref);
      const mode = responseMode(message, !!live.token?.hidden, this.#mode);
      const names = Object.fromEntries([...this.#snapshot.recipients, this.#ref].map((r) => [recipientKey(r), r.name]));
      const flag: ResponseCardFlag = {
        version: 1,
        id,
        source: responseSource(message.id, this.#snapshot),
        defender: this.#ref,
        mode,
        situational: this.#situational,
        names,
        rows,
        snapshot: responseSnapshot(this.#snapshot, this.#ref, rows),
      };
      await postResponseCard(flag, rolls, live, mode, this.#snapshot.opposition?.characteristicModifier ?? null, deliveries);
      this.#busy = false;
      await this.settle(true);
    } catch (error) {
      console.error("100DOS | Response failed", error);
      warn("failed");
    } finally {
      this.#busy = false;
    }
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ResponseDialog.#open.get(this.#key) === this) ResponseDialog.#open.delete(this.#key);
    return super.close(options);
  }
}

// D100s for the responses and D10s for roll-offs, as native Rolls in order.
export function nativeResponseDice(): { dice: ResponseDice; rolls: Roll[] } {
  const rolls: Roll[] = [];
  const roll = async (formula: string, max: number) => {
    const r = await new Roll(formula).evaluate();
    rolls.push(r);
    const total = r.total;
    if (typeof total !== "number" || total < 1 || total > max) throw new Error(`Unexpected ${formula} result: ${String(total)}`);
    return total;
  };
  return { rolls, dice: { d100: () => roll("1d100", 100), d10: () => roll("1d10", 10) } };
}

export async function postResponseCard(flag: ResponseCardFlag, rolls: Roll[], live: { token: { uuid: string } | null; actor: Actor }, mode: TestMessageMode, attackModifier: number | null, deliveries: DeliveryLine[]): Promise<ChatMessage> {
  const text = gameText();
  const view = { ...responseCardView(flag, attackModifier, game.i18n.localize(`DOS100.test.mode.${mode}`), text), deliveries };
  const html = await foundry.applications.handlebars.renderTemplate(RESPONSE_CARD_TEMPLATE, view);
  return postDefenderMessage(html, rolls, live, mode, { responseCard: flag });
}

// A responder's own message, as their token or Actor, with its Rolls.
export async function postDefenderMessage(html: string, rolls: Roll[], live: { token: { uuid: string } | null; actor: Actor }, mode: TestMessageMode, flags: object): Promise<ChatMessage> {
  const token = live.token ? (fromUuidSync(live.token.uuid) as foundry.documents.TokenDocument | null) : null;
  const speaker = ChatMessage.implementation.getSpeaker(token ? { token } : { actor: live.actor });
  const message = await ChatMessage.implementation.create(
    { author: game.user?.id, speaker, content: html, rolls, flags: { [game.system.id]: flags } },
    { messageMode: mode, chatBubble: false },
  );
  if (!message) throw new Error("The response card wasn't created");
  return message;
}

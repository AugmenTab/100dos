import type { Dos100Actor } from "../../documents/actor.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import {
  TEST_MESSAGE_MODES,
  type TestMessageMode,
  initialTestMessageMode,
  isTestMessageMode,
  postTestCard,
  speakerIsLive,
} from "../../chat/test-card.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import {
  type Option as SelectOption,
  type TestDialogModel,
  type TestDialogState,
  changeDialogState,
  initialDialogState,
  testDialogModel,
} from "../../test-resolution/dialog-model.js";
import { isCharacteristicId } from "../../characteristic.js";
import {
  DIFFICULTIES,
  type DifficultyKey,
} from "../../test-resolution/rules.js";
import type { TestEntry } from "../../test-resolution/selection.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { syncTestNotes, toggledConditional } from "../test-notes.js";
import {
  canTest,
  testActorView,
  testEntryKey,
  warnFailed,
  warnGone,
  warnUnavailable,
} from "./test-flow.js";

const P = "DOS100.test";

// The Test dialog (Phase 19.2): one opening per Actor and entry, each
// starting from fresh defaults. Every edit recomputes the model from a
// fresh view of the Actor and updates the form in place; a change to the
// Actor while it's open refreshes the preview too. Roll revalidates,
// rolls and posts once, then closes; if the target moved since the
// player last saw it, it shows the new one and waits for another Roll.
// Cancel, Escape and the close control resolve false and change nothing.
export class TestDialog extends PromptDialog<boolean> {
  protected override readonly cancelResult = false;
  static readonly #open = new Map<string, TestDialog>();

  readonly #speaker: ItemCardSpeaker;
  readonly #entry: TestEntry;
  readonly #key: string;
  #state: TestDialogState;
  #mode: TestMessageMode;
  #model: TestDialogModel | null = null;
  // The targets the form shows: what the player confirms by rolling.
  #shown: string | null = null;
  #pending = false;
  // Closed (Cancel, Escape, the close control, a deleted source) while a
  // Roll was pending: nothing posts.
  #cancelled = false;
  // The message is being written: it will post, so the dialog stays open
  // until it has and then closes as rolled.
  #committing = false;
  #hooks: [string, number][] = [];

  /** Opens the entry's dialog, or raises the one already open. */
  static async open(
    speaker: ItemCardSpeaker,
    entry: TestEntry,
  ): Promise<boolean> {
    if (!speakerIsLive(speaker)) {
      warnGone();
      return false;
    }
    if (!canTest(speaker.actor)) return false;
    const key = `${speaker.actor.uuid}:${testEntryKey(entry)}`;
    const existing = TestDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    const view = testActorView(speaker.actor);
    const state = view ? initialDialogState(view, entry) : null;
    if (!state) {
      warnUnavailable();
      return false;
    }
    return new TestDialog(speaker, entry, key, state).wait();
  }

  constructor(
    speaker: ItemCardSpeaker,
    entry: TestEntry,
    key: string,
    state: TestDialogState,
    options?: Partial<Record<string, unknown>>,
  ) {
    super(options);
    this.#speaker = speaker;
    this.#entry = entry;
    this.#key = key;
    this.#state = state;
    this.#mode = initialTestMessageMode();
    TestDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-test-dialog-window"],
    position: { width: 420 },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/test.hbs" },
  };

  get #actor(): Dos100Actor {
    return this.#speaker.actor as Dos100Actor;
  }

  get title(): string {
    return game.i18n.format(`${P}.dialogTitle`, {
      title: this.#model?.title ?? this.#computeModel()?.title ?? "",
      actor: this.#actor.name,
    });
  }

  #computeModel(): TestDialogModel | null {
    const view = testActorView(this.#actor);
    return view
      ? testDialogModel(view, this.#entry, this.#state, gameText())
      : null;
  }

  override async _prepareContext(
    _options: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    this.#model = this.#computeModel();
    this.#shown = this.#targetsKey(this.#model);
    return {
      dialogId: this.id,
      model: this.#model,
      state: this.#state,
      mode: this.#mode,
      modeOptions: TEST_MESSAGE_MODES.map((mode) => ({
        value: mode,
        label: game.i18n.localize(`${P}.mode.${mode}`),
      })),
    };
  }

  override _onRender(
    context: Record<string, unknown>,
    options: Record<string, unknown>,
  ): void {
    super._onRender(context, options);
    const form = this.#form;
    if (!form) return;
    form.addEventListener("input", (event) => this.#onEdit(event));
    form.addEventListener("change", (event) => this.#onEdit(event));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#submit();
    });
    // Core ignores Escape while a field has focus, and this form opens
    // with one focused: Escape cancels from anywhere in it. (A tooltip
    // shown by focus takes the first Escape; see tooltip-focus.ts.)
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    });
    bindFocusTooltips(form);
    // The notes take their in-place form before anyone focuses one.
    const notes = form.querySelector<HTMLUListElement>("[data-test-notes]");
    if (notes && this.#model) syncTestNotes(notes, this.#model.notes);
    if (this.#hooks.length === 0) {
      const refresh = (document: unknown) => this.#onDocumentChange(document);
      for (const hook of [
        "updateActor",
        "createItem",
        "updateItem",
        "deleteItem",
      ])
        this.#hooks.push([hook, Hooks.on(hook, refresh)]);
      // The Actor deleted, or the Token deleted (alone or with its Scene)
      // or given another Actor: the dialog closes, and a pending Roll
      // posts nothing.
      const identity = () => this.#onIdentityChange();
      for (const hook of [
        "deleteActor",
        "deleteToken",
        "updateToken",
        "deleteScene",
      ])
        this.#hooks.push([hook, Hooks.on(hook, identity)]);
    }
    // Ready for a modifier straight away.
    form
      .querySelector<HTMLInputElement>("input[name='situational']")
      ?.focus({ preventScroll: true });
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    // Once the message is being written it will post: closing now would
    // report a cancellation that didn't happen. The dialog closes as
    // rolled when it's done.
    if (this.#committing) return this;
    if (this.#pending) this.#cancelled = true;
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (TestDialog.#open.get(this.#key) === this)
      TestDialog.#open.delete(this.#key);
    return super.close(options);
  }

  get #form(): HTMLFormElement | null {
    return (
      this.element?.querySelector<HTMLFormElement>("form[data-test-dialog]") ??
      null
    );
  }

  #targetsKey(model: TestDialogModel | null): string | null {
    if (!model?.resolved) return null;
    // Which Conditionals are in force as well as what they come to.
    const chosen = model.notes.filter((note) => note.selected);
    return [...model.targets, ...chosen.map((n) => `${n.key}${n.value}`)].join(
      ",",
    );
  }

  #onIdentityChange(): void {
    if (this.#committing || speakerIsLive(this.#speaker)) return;
    warnGone();
    void this.close();
  }

  // The Actor or one of its Items changed: show what the Test would be now.
  #onDocumentChange(document: unknown): void {
    const actor = this.#actor;
    const parent = (document as { parent?: unknown } | null)?.parent;
    if (document !== actor && parent !== actor) return;
    const view = testActorView(actor);
    // The entry itself is gone (its record deleted): nothing to test.
    if (!view || !initialDialogState(view, this.#entry)) {
      warnUnavailable();
      void this.close();
      return;
    }
    const before = this.#shown;
    // A choice that no longer applies is cleared for the player to make
    // again, never replaced.
    const state = this.#state;
    this.#state = changeDialogState(view, this.#entry, state, {});
    const cleared =
      this.#state.education !== state.education ||
      this.#state.characteristic !== state.characteristic ||
      this.#state.conditionals.length !== state.conditionals.length;
    this.#sync();
    if (cleared || (this.#model?.invalid === "selection" && before !== null))
      this.#notice(game.i18n.localize(`${P}.notice.stale`));
    else if (before !== null && this.#shown !== before)
      this.#notice(game.i18n.localize(`${P}.notice.changed`));
  }

  #onEdit(event: Event): void {
    const target = event.target as HTMLInputElement | HTMLSelectElement | null;
    if (!target?.name) return;
    if (target.name === "mode") {
      if (isTestMessageMode(target.value)) this.#mode = target.value;
      return;
    }
    const view = testActorView(this.#actor);
    if (!view) return;
    const patch: Partial<TestDialogState> = {};
    switch (target.name) {
      case "route":
        patch.route = target.value;
        break;
      case "characteristic":
        if (isCharacteristicId(target.value))
          patch.characteristic = target.value;
        break;
      case "education":
        patch.education = target.value;
        break;
      case "difficulty":
        if (DIFFICULTIES.some((d) => d.key === target.value))
          patch.difficulty = target.value as DifficultyKey;
        break;
      case "conditional":
        patch.conditionals = toggledConditional(
          this.#state.conditionals,
          target as HTMLInputElement,
        );
        break;
      case "applyMythic":
        patch.applyMythic = (target as HTMLInputElement).checked;
        break;
      case "situational":
      case "count":
      case "stackingPenalty":
        // A number input holding text it can't parse reads as invalid,
        // never as blank.
        patch[target.name] = (target as HTMLInputElement).validity?.badInput
          ? "?"
          : target.value;
        break;
      default:
        return;
    }
    this.#state = changeDialogState(view, this.#entry, this.#state, patch);
    this.#notice(null);
    this.#sync();
  }

  #notice(text: string | null): void {
    const notice = this.#form?.querySelector<HTMLElement>("[data-test-notice]");
    if (!notice) return;
    notice.textContent = text ?? "";
    notice.hidden = !text;
  }

  // Brings the form up to date with the state and a fresh model.
  #sync(): void {
    const form = this.#form;
    const model = (this.#model = this.#computeModel());
    this.#shown = this.#targetsKey(model);
    if (!form || !model) return;
    const query = <T extends Element>(selector: string) =>
      form.querySelector<T>(selector);
    const fill = (
      select: HTMLSelectElement | null,
      options: SelectOption[],
      value: string,
      placeholder: string | null,
    ) => {
      if (!select) return;
      // A choice the Actor no longer offers shows as a dash until the
      // player picks another.
      const missing =
        placeholder === null &&
        !options.some((option) => option.value === value);
      const entries = [
        ...(placeholder !== null || missing
          ? [{ value: missing ? value : "", label: placeholder ?? "—" }]
          : []),
        ...options,
      ];
      select.replaceChildren(
        ...entries.map(
          (option) =>
            new Option(
              option.label,
              option.value,
              false,
              option.value === value,
            ),
        ),
      );
      select.value = value;
    };
    if (model.routeOptions)
      fill(
        query("select[name='route']"),
        model.routeOptions,
        this.#state.route ?? "",
        null,
      );
    const characteristic = query<HTMLSelectElement>(
      "select[name='characteristic']",
    );
    fill(
      characteristic,
      model.characteristicOptions,
      this.#state.characteristic,
      this.#state.characteristic === "" ? "—" : null,
    );
    if (characteristic)
      characteristic.disabled =
        !model.characteristicChoice && this.#state.characteristic !== "";
    const education = query<HTMLSelectElement>("select[name='education']");
    if (education) {
      fill(
        education,
        model.educationOptions,
        this.#state.education,
        game.i18n.localize(
          model.educationOptions.length
            ? `${P}.educationNone`
            : `${P}.educationNoneApplicable`,
        ),
      );
      education.disabled = model.educationOptions.length === 0;
    }

    const output = query<HTMLOutputElement>("[data-test-target]");
    if (output) {
      output.textContent = model.target === null ? "—" : String(model.target);
      output.dataset.tooltipHtml = model.tooltipHtml;
      output.setAttribute("aria-label", model.caption);
    }
    const setText = (selector: string, text: string) => {
      const element = query<HTMLElement>(selector);
      if (element) element.textContent = text;
    };
    setText("[data-test-caption]", model.caption);
    setText("[data-test-basis]", model.basis);
    const notes = query<HTMLUListElement>("[data-test-notes]");
    if (notes) syncTestNotes(notes, model.notes);
    const mythic = query<HTMLElement>("[data-test-mythic]");
    if (mythic) mythic.hidden = model.mythicLabel === null;
    setText("[data-test-mythic-label]", model.mythicLabel ?? "");
    const many = query<HTMLElement>("[data-test-many]");
    if (many) many.hidden = !model.multiple;
    setText("[data-test-sequence]", model.targets.join(" · "));

    for (const name of ["situational", "count", "stackingPenalty"]) {
      const input = query<HTMLInputElement>(`input[name='${name}']`);
      if (input)
        input.setAttribute("aria-invalid", String(model.invalid === name));
    }
    const roll = query<HTMLButtonElement>("[data-test-roll]");
    if (roll) {
      roll.textContent = model.rollLabel;
      roll.disabled = this.#pending || model.invalid !== null;
    }
  }

  async #submit(): Promise<void> {
    if (this.#pending) return;
    const shown = this.#shown;
    this.#pending = true;
    this.#sync();
    try {
      if (!speakerIsLive(this.#speaker)) {
        warnGone();
        await this.close();
        return;
      }
      if (!canTest(this.#actor)) return;
      // Revalidated against the Actor as it is now.
      const view = testActorView(this.#actor);
      const model = view
        ? testDialogModel(view, this.#entry, this.#state, gameText())
        : null;
      if (!model?.resolved) {
        warnUnavailable();
        return;
      }
      if (this.#targetsKey(model) !== shown) {
        // The Actor changed since the player last looked: show the new
        // target and let them roll again.
        this.#notice(game.i18n.localize(`${P}.notice.changed`));
        return;
      }
      // Cancelling while the dice roll posts nothing; once the message is
      // being written, closing waits for it (see close).
      const posted = await postTestCard(
        model.resolved,
        this.#speaker,
        this.#mode,
        {
          proceed: () => !this.#cancelled,
          onCommit: () => {
            this.#committing = true;
          },
        },
      );
      this.#committing = false;
      if (posted === "stopped") return;
      if (posted === "gone") {
        warnGone();
        await this.close();
        return;
      }
      if (!posted) throw new Error("No message was created");
      this.#pending = false;
      await this.settle(true);
    } catch (error) {
      this.#committing = false;
      warnFailed(error);
    } finally {
      this.#pending = false;
      if (this.rendered) this.#sync();
    }
  }
}

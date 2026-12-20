import { CHARACTERISTIC_IDS, type CharacteristicId, isCharacteristicId } from "../../characteristic.js";
import {
  type ActionResponse,
  type DeliveryDurationChoice,
  type DeliveryProblem,
  type DeliveryTrigger,
  type EffectDelivery,
  type EvasionOverride,
  type ResponseProblem,
  type ResponseResolution,
  type TestOption,
  CRITICAL_DEFAULTS,
  DEFAULT_DELIVERY_DURATION,
  DELIVERY_DURATIONS,
  DELIVERY_TRIGGERS,
  durationHasAmount,
  durationHasExpiry,
  isResponseTrigger,
  normalizeDeliveryDuration,
  testOptionProblems,
} from "../../items/action-authoring.js";
import type { ItemRef } from "../../items/action.js";
import type { SkillData } from "../../items/skill.js";
import { PromptDialog } from "../prompt-dialog.js";
import { testLabel } from "./action-editor-context.js";

// The Action editor's authoring dialogs (Phase 19.4). Each answers one
// question through PromptDialog: Save validates and settles a whole new
// value; Cancel, Escape and the close control settle null and the caller
// writes nothing.

const text = () => ({ localize: (key: string) => game.i18n.localize(key), format: (key: string, data: Record<string, string>) => game.i18n.format(key, data) });
const formulaValid = (formula: string): boolean => Roll.validate(formula);
const warn = (keys: string[]): void => {
  for (const key of keys) ui.notifications?.warn(game.i18n.localize(key));
};

// Reads a dropped Item of the given type, or null.
async function droppedItem(event: DragEvent, type: string): Promise<Item | null> {
  const raw = event.dataTransfer?.getData("text/plain");
  if (!raw) return null;
  let data: { type?: string; uuid?: string };
  try {
    data = JSON.parse(raw) as { type?: string; uuid?: string };
  } catch {
    return null;
  }
  if (data.type !== "Item" || !data.uuid) return null;
  const item = await fromUuid<Item>(data.uuid);
  return item && item.type === type ? item : null;
}

function bindDrop(root: HTMLElement, onDrop: (event: DragEvent) => void): void {
  root.addEventListener("dragover", (event) => event.preventDefault());
  root.addEventListener("drop", (event) => {
    event.preventDefault();
    onDrop(event);
  });
}

// ── One Test option ─────────────────────────────────────────────────────

export class TestOptionDialog extends PromptDialog<TestOption | null> {
  protected readonly cancelResult = null;
  #test: TestOption;
  #titleKey: string;

  constructor(test: TestOption | null, titleKey: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#test = test ?? { id: foundry.utils.randomID(), basis: { type: "characteristic", characteristic: "wfr" }, bonus: "", critical: { ...CRITICAL_DEFAULTS } };
    this.#titleKey = titleKey;
  }

  static prompt(test: TestOption | null, titleKey = test ? "DOS100.action.tests.editTitle" : "DOS100.action.tests.addTitle"): Promise<TestOption | null> {
    return new TestOptionDialog(test, titleKey).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "action-authoring-dialog"],
    position: { width: 420 },
    window: { title: "DOS100.action.tests.optionTitle" },
    actions: { saveTestOption: TestOptionDialog.prototype._onSave },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/test-option.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#titleKey);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const basis = this.#test.basis;
    const skill = basis.type === "skill" ? basis : null;
    const selected: CharacteristicId = basis.type === "characteristic" ? basis.characteristic : "wfr";
    return {
      dialogId: this.id,
      skill: skill !== null,
      characteristics: CHARACTERISTIC_IDS.map((id) => ({ value: id, labelKey: `DOS100.characteristic.${id}.full`, abbrKey: `DOS100.characteristic.${id}.abbr`, selected: id === selected, checked: skill?.characteristics.includes(id) ?? false })),
      skillName: skill?.name ?? "",
      identifier: skill?.identifier ?? "",
      bonus: this.#test.bonus,
      success: this.#test.critical.success,
      failure: this.#test.critical.failure,
    };
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    const kind = this.element.querySelector<HTMLSelectElement>("[name='testType']");
    const sync = (): void => {
      for (const section of Array.from(this.element.querySelectorAll<HTMLElement>("[data-test-section]"))) {
        const shown = section.dataset.testSection === kind?.value;
        section.hidden = !shown;
        for (const input of Array.from(section.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"))) input.disabled = !shown;
      }
    };
    kind?.addEventListener("change", sync);
    sync();
    // A dropped Skill fills in its name, identifier and Characteristics.
    bindDrop(this.element, (event) => void droppedItem(event, "skill").then((item) => {
      if (!item) return;
      const system = item.system as SkillData;
      if (kind) kind.value = "skill";
      this.#field("skillName").value = item.name ?? "";
      this.#field("identifier").value = system.identifier ?? "";
      for (const box of Array.from(this.element.querySelectorAll<HTMLInputElement>("[name='allowed']"))) box.checked = system.characteristics.includes(box.value as CharacteristicId);
      sync();
    }));
  }

  #field(name: string): HTMLInputElement {
    return this.element.querySelector<HTMLInputElement>(`[name='${name}']`)!;
  }

  #read(): TestOption {
    const kind = this.element.querySelector<HTMLSelectElement>("[name='testType']")?.value;
    const characteristic = this.element.querySelector<HTMLSelectElement>("[name='characteristic']")?.value ?? "";
    const allowed = Array.from(this.element.querySelectorAll<HTMLInputElement>("[name='allowed']:checked")).map((box) => box.value).filter(isCharacteristicId);
    return {
      id: this.#test.id,
      basis: kind === "skill"
        ? { type: "skill", name: this.#field("skillName").value.trim(), identifier: this.#field("identifier").value.trim(), characteristics: allowed }
        : { type: "characteristic", characteristic: characteristic as CharacteristicId },
      bonus: this.#field("bonus").value.trim(),
      critical: { success: Number(this.#field("success").value), failure: Number(this.#field("failure").value) },
    };
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const test = this.#read();
    const problems = testOptionProblems(test, formulaValid);
    if (problems.length > 0) return warn(problems.map((p) => `DOS100.action.tests.problems.${p}`));
    await this.settle(test);
  }
}

// ── The inherited Evasion row ───────────────────────────────────────────

export type EvasionDialogInput = { allowed: CharacteristicId[]; characteristics: CharacteristicId[]; bonus: string };

export class EvasionDialog extends PromptDialog<EvasionOverride | null> {
  protected readonly cancelResult = null;
  #input: EvasionDialogInput;

  constructor(input: EvasionDialogInput, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#input = input;
  }

  static prompt(input: EvasionDialogInput): Promise<EvasionOverride | null> {
    return new EvasionDialog(input).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "action-authoring-dialog"],
    position: { width: 400 },
    window: { title: "DOS100.action.evasion.title" },
    actions: { saveEvasion: EvasionDialog.prototype._onSave },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/evasion.hbs" },
  };

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      dialogId: this.id,
      characteristics: this.#input.allowed.map((id) => ({ value: id, labelKey: `DOS100.characteristic.${id}.full`, checked: this.#input.characteristics.includes(id) })),
      bonus: this.#input.bonus,
    };
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const characteristics = Array.from(this.element.querySelectorAll<HTMLInputElement>("[name='allowed']:checked")).map((box) => box.value).filter(isCharacteristicId);
    const bonus = this.element.querySelector<HTMLInputElement>("[name='bonus']")?.value.trim() ?? "";
    if (characteristics.length === 0) return warn(["DOS100.action.evasion.needOne"]);
    if (bonus !== "" && !formulaValid(bonus)) return warn(["DOS100.action.tests.problems.bonus"]);
    await this.settle({ disabled: false, characteristics, bonus });
  }
}

// ── A named response ────────────────────────────────────────────────────

export type ResponseDialogInput = {
  response: ActionResponse | null;
  // Opposed needs an initiating Test.
  resolutions: ResponseResolution[];
  validate: (response: ActionResponse) => ResponseProblem[];
};

export class ResponseDialog extends PromptDialog<ActionResponse | null> {
  protected readonly cancelResult = null;
  #input: ResponseDialogInput;
  #draft: ActionResponse;

  constructor(input: ResponseDialogInput, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#input = input;
    this.#draft = structuredClone(input.response) ?? { id: foundry.utils.randomID(), name: "", resolution: input.resolutions[0] ?? "resistance", options: [] };
  }

  static prompt(input: ResponseDialogInput): Promise<ActionResponse | null> {
    return new ResponseDialog(input).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "action-authoring-dialog"],
    position: { width: 480 },
    window: { title: "DOS100.action.responses.addTitle" },
    actions: {
      saveResponse: ResponseDialog.prototype._onSave,
      addResponseOption: ResponseDialog.prototype._onAddOption,
      editResponseOption: ResponseDialog.prototype._onEditOption,
      removeResponseOption: ResponseDialog.prototype._onRemoveOption,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/response.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#input.response ? "DOS100.action.responses.editTitle" : "DOS100.action.responses.addTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      dialogId: this.id,
      name: this.#draft.name,
      resolutions: this.#input.resolutions.map((value) => ({ value, labelKey: `DOS100.action.responses.resolutions.${value}`, selected: value === this.#draft.resolution })),
      options: this.#draft.options.map((option) => ({ id: option.id, label: testLabel(option, text()) })),
    };
  }

  // Keeps typed fields across a nested dialog's re-render.
  #capture(): void {
    this.#draft.name = this.element.querySelector<HTMLInputElement>("[name='name']")?.value ?? this.#draft.name;
    const resolution = this.element.querySelector<HTMLSelectElement>("[name='resolution']")?.value;
    if (resolution === "resistance" || resolution === "opposed") this.#draft.resolution = resolution;
  }

  protected async _onAddOption(): Promise<void> {
    this.#capture();
    const option = await TestOptionDialog.prompt(null, "DOS100.action.responses.addOption");
    if (!option) return;
    this.#draft.options.push(option);
    await this.render();
  }

  protected async _onEditOption(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#capture();
    const index = this.#draft.options.findIndex((o) => o.id === target.dataset.optionId);
    if (index < 0) return;
    const option = await TestOptionDialog.prompt(this.#draft.options[index]!, "DOS100.action.tests.editTitle");
    if (!option) return;
    this.#draft.options[index] = option;
    await this.render();
  }

  protected async _onRemoveOption(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#capture();
    this.#draft.options = this.#draft.options.filter((o) => o.id !== target.dataset.optionId);
    await this.render();
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    this.#capture();
    const response = { ...this.#draft, name: this.#draft.name.trim() };
    const problems = this.#input.validate(response);
    if (problems.length > 0) return warn(problems.map((p) => `DOS100.action.responses.problems.${p}`));
    await this.settle(response);
  }
}

// ── A delivered Effect ──────────────────────────────────────────────────

export type DeliveryDialogInput = {
  delivery: EffectDelivery | null;
  // An Effect dropped to start this delivery.
  effect: ItemRef | null;
  // Effect Items to choose from.
  effects: ItemRef[];
  triggers: DeliveryTrigger[];
  responses: { id: string; name: string }[];
  validate: (delivery: EffectDelivery) => DeliveryProblem[];
};

export class DeliveryDialog extends PromptDialog<EffectDelivery | null> {
  protected readonly cancelResult = null;
  #input: DeliveryDialogInput;
  #effect: ItemRef | null;

  constructor(input: DeliveryDialogInput, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#input = input;
    this.#effect = input.delivery?.effect ?? input.effect;
  }

  static prompt(input: DeliveryDialogInput): Promise<EffectDelivery | null> {
    return new DeliveryDialog(input).wait();
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "action-authoring-dialog"],
    position: { width: 460 },
    window: { title: "DOS100.delivery.addTitle" },
    actions: { saveDelivery: DeliveryDialog.prototype._onSave },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/delivery.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#input.delivery ? "DOS100.delivery.editTitle" : "DOS100.delivery.addTitle");
  }

  #choices(): ItemRef[] {
    const list = [...this.#input.effects];
    if (this.#effect && !list.some((e) => e.uuid === this.#effect!.uuid)) list.unshift(this.#effect);
    return list;
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const delivery = this.#input.delivery;
    const trigger = delivery?.trigger ?? (this.#input.triggers.includes("hit") ? "hit" : this.#input.triggers.includes("success") ? "success" : this.#input.triggers[0] ?? "use");
    const duration = delivery?.duration ?? DEFAULT_DELIVERY_DURATION;
    return {
      dialogId: this.id,
      effects: this.#choices().map((effect) => ({ value: effect.uuid, label: effect.name, selected: effect.uuid === this.#effect?.uuid })),
      triggers: this.#input.triggers.map((value) => ({ value, labelKey: DELIVERY_TRIGGERS[value], selected: value === trigger })),
      responses: this.#input.responses.map((r) => ({ value: r.id, label: r.name, selected: r.id === delivery?.responseId })),
      recipients: (["target", "user"] as const).map((value) => ({ value, labelKey: `DOS100.delivery.recipient.${value}`, selected: value === (delivery?.recipient ?? "target") })),
      durations: DELIVERY_DURATIONS.map((value) => ({ value, labelKey: `DOS100.delivery.duration.choice.${value}`, selected: value === duration.choice })),
      amount: duration.amount,
      expirations: (["startOfTurn", "endOfTurn"] as const).map((value) => ({ value, labelKey: `DOS100.effect.duration.expiration.${value}`, selected: value === (duration.expiration ?? "endOfTurn") })),
      anchors: (["recipient", "user"] as const).map((value) => ({ value, labelKey: `DOS100.delivery.duration.anchors.${value}`, selected: value === (duration.anchor ?? "recipient") })),
    };
  }

  override _onRender(_context: Record<string, unknown>, _options: Record<string, unknown>): void {
    const value = (name: string) => this.element.querySelector<HTMLSelectElement>(`[name='${name}']`)?.value ?? "";
    const show = (selector: string, shown: boolean): void => {
      for (const row of Array.from(this.element.querySelectorAll<HTMLElement>(selector))) {
        row.hidden = !shown;
        for (const input of Array.from(row.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"))) input.disabled = !shown;
      }
    };
    const sync = (): void => {
      const choice = value("duration") as DeliveryDurationChoice;
      show("[data-delivery-response]", isResponseTrigger(value("trigger") as DeliveryTrigger));
      show("[data-delivery-amount]", durationHasAmount(choice));
      show("[data-delivery-expiry]", durationHasExpiry(choice));
    };
    for (const name of ["trigger", "duration"]) this.element.querySelector(`[name='${name}']`)?.addEventListener("change", sync);
    sync();
    // Dropping an Effect chooses it.
    bindDrop(this.element, (event) => void droppedItem(event, "effect").then((item) => {
      if (!item) return warn(["DOS100.delivery.notEffect"]);
      this.#effect = { uuid: item.uuid, name: item.name ?? "", img: item.img ?? "" };
      void this.render();
    }));
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const value = (name: string) => this.element.querySelector<HTMLInputElement | HTMLSelectElement>(`[name='${name}']`)?.value ?? "";
    const uuid = value("effect");
    const effect = this.#choices().find((e) => e.uuid === uuid) ?? { uuid: "", name: "", img: "" };
    const trigger = value("trigger") as DeliveryTrigger;
    const delivery: EffectDelivery = {
      id: this.#input.delivery?.id ?? foundry.utils.randomID(),
      effect,
      recipient: value("recipient") === "user" ? "user" : "target",
      trigger,
      responseId: isResponseTrigger(trigger) ? value("response") || null : null,
      duration: normalizeDeliveryDuration({
        choice: value("duration") as DeliveryDurationChoice,
        amount: value("amount"),
        expiration: value("expiration") === "startOfTurn" ? "startOfTurn" : "endOfTurn",
        anchor: value("anchor") === "user" ? "user" : "recipient",
      }),
    };
    const problems = this.#input.validate(delivery);
    if (problems.length > 0) return warn(problems.map((p) => `DOS100.delivery.problems.${p}`));
    await this.settle(delivery);
  }
}

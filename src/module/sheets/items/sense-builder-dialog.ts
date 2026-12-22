import { type ChangeData, type ChangeTarget, type ConditionalChangeData, type ConditionalNoteTarget } from "../../change.js";
import { type ActorContext, resolveTargetLabel } from "../../change-targets.js";
import {
  DETECTION_OBSTRUCTIONS,
  DETECTION_RESOLUTIONS,
  SENSE_ACTIVATIONS,
  SENSE_DETECTION_MODES,
  SENSE_VISION_MODES,
  type Sense,
  type SenseDetection,
  blankDetection,
  blankSense,
  rangeInput,
  senseErrors,
} from "../../sense.js";
import { signedModifier } from "../../test-resolution/conditionals.js";
import { PromptDialog } from "../prompt-dialog.js";
import { ChangeEditorDialog } from "./change-editor-dialog.js";

// The Sense Builder: adds or edits one Sense of an Item as a whole — its
// name and description, activation, optional environmental vision, any
// number of detection behaviours, and its own Computed Changes and
// Conditional Notes (through the shared Change editor). Vision and
// detection are each optional; a Sense with neither is descriptive.
// Resolves the Sense, or null on cancel (the Item is left as it was).
// Only the supported mechanical modes are offered (see sense-canvas.ts).
export class SenseBuilderDialog extends PromptDialog<Sense | null> {
  protected override readonly cancelResult: Sense | null = null;
  #sense: Sense;
  readonly #adding: boolean;
  readonly #owner: { id: string; name: string };
  readonly #actor: ActorContext;

  static async prompt(initial: Sense | null, owner: { id: string; name: string }, actor: ActorContext = null): Promise<Sense | null> {
    return new SenseBuilderDialog(initial, owner, actor).wait();
  }

  constructor(initial: Sense | null, owner: { id: string; name: string }, actor: ActorContext, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#adding = initial === null;
    this.#sense = structuredClone(initial ?? blankSense(foundry.utils.randomID(), game.i18n.localize("DOS100.sense.new")));
    this.#owner = owner;
    this.#actor = actor;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "sense-builder-dialog"],
    // Wide enough for the detection table's four fields with the range
    // still readable, as the Energy Shield sources dialog's table.
    position: { width: 640 },
    actions: {
      addDetection: SenseBuilderDialog.prototype._onAddDetection,
      removeDetection: SenseBuilderDialog.prototype._onRemoveDetection,
      addSenseChange: SenseBuilderDialog.prototype._onAddChange,
      editSenseChange: SenseBuilderDialog.prototype._onEditChange,
      removeSenseChange: SenseBuilderDialog.prototype._onRemoveChange,
      saveAndClose: SenseBuilderDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/sense-builder.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#adding ? "DOS100.sense.addTitle" : "DOS100.sense.editTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sense = this.#sense;
    const localize = (key: string) => game.i18n.localize(key);
    const options = (values: readonly string[], prefix: string, selected: string) => values.map((value) => ({ value, label: localize(`${prefix}.${value}`), selected: value === selected }));
    return {
      sheetId: this.id,
      sense,
      activations: options(SENSE_ACTIVATIONS, "DOS100.sense.activation", sense.activation),
      hasVision: sense.vision !== null,
      visionModes: options(SENSE_VISION_MODES, "DOS100.sense.visionMode", sense.vision?.mode ?? "darkvision"),
      visionRange: sense.vision?.range ?? "",
      detection: sense.detection.map((d) => ({
        ...d,
        rangeText: d.range ?? "",
        modes: options(SENSE_DETECTION_MODES, "DOS100.sense.detectionMode", d.mode),
        obstructions: options(DETECTION_OBSTRUCTIONS, "DOS100.sense.obstruction", d.obstruction),
        resolutions: options(DETECTION_RESOLUTIONS, "DOS100.sense.resolution", d.resolution),
      })),
      computed: sense.changes.computed.map((c) => ({ ...c, kind: "computed", targetLabel: resolveTargetLabel(c.target, localize, this.#actor), detail: `${c.mode === "set" ? "=" : "+"} ${c.formula}` })),
      conditional: sense.changes.conditional.map((c) => ({ ...c, kind: "conditional", targetLabel: resolveTargetLabel(c.target, localize, this.#actor), detail: [c.modifier === null ? "" : signedModifier(c.modifier), c.value].filter(Boolean).join(" · ") })),
    };
  }

  // Reads the form into the working copy, so a re-render (an added row,
  // an edited Change) keeps what was typed.
  #readForm(): void {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (!form) return;
    const value = (name: string) => form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(`[name="${name}"]`)?.value ?? "";
    const sense = this.#sense;
    sense.name = value("name").trim();
    sense.description = value("description");
    sense.activation = value("activation") as Sense["activation"];
    const hasVision = form.querySelector<HTMLInputElement>('[name="hasVision"]')?.checked === true;
    sense.vision = hasVision ? { mode: (value("visionMode") || "darkvision") as NonNullable<Sense["vision"]>["mode"], range: rangeInput(value("visionRange")) } : null;
    sense.detection = sense.detection.map((d) => ({
      ...d,
      mode: value(`detection.${d.id}.mode`) as SenseDetection["mode"],
      obstruction: value(`detection.${d.id}.obstruction`) as SenseDetection["obstruction"],
      resolution: value(`detection.${d.id}.resolution`) as SenseDetection["resolution"],
      range: rangeInput(value(`detection.${d.id}.range`)),
    }));
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // Vision's fields follow its checkbox.
    const toggle = this.element.querySelector<HTMLInputElement>('[name="hasVision"]');
    const sync = () => {
      for (const field of Array.from(this.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-vision-field]"))) field.disabled = toggle?.checked !== true;
    };
    toggle?.addEventListener("change", sync);
    sync();
  }

  protected async _onAddDetection(): Promise<void> {
    this.#readForm();
    this.#sense.detection.push(blankDetection(foundry.utils.randomID()));
    await this.render();
  }

  protected async _onRemoveDetection(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#readForm();
    this.#sense.detection = this.#sense.detection.filter((d) => d.id !== target.dataset.detectionId);
    await this.render();
  }

  protected async _onAddChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#readForm();
    const base = { id: foundry.utils.randomID(), enabled: true, source: { ...this.#owner } };
    if (target.dataset.kind === "conditional") {
      const note = await ChangeEditorDialog.promptConditional({ ...base, target: "" as ConditionalNoteTarget, value: "", modifier: null }, "DOS100.item.changeEditor.title.addConditional", this.#actor);
      if (note) this.#sense.changes.conditional.push(note);
    } else {
      const change = await ChangeEditorDialog.promptChange({ ...base, target: "" as ChangeTarget, mode: "add", formula: "" }, "DOS100.item.changeEditor.title.addChange", this.#actor);
      if (change) this.#sense.changes.computed.push(change);
    }
    await this.render();
  }

  protected async _onEditChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#readForm();
    const id = target.dataset.changeId;
    const changes = this.#sense.changes;
    if (target.dataset.kind === "conditional") {
      const existing = changes.conditional.find((c) => c.id === id);
      const edited = existing && (await ChangeEditorDialog.promptConditional(existing, "DOS100.item.changeEditor.title.editConditional", this.#actor));
      if (edited) changes.conditional = changes.conditional.map((c): ConditionalChangeData => (c.id === id ? edited : c));
    } else {
      const existing = changes.computed.find((c) => c.id === id);
      const edited = existing && (await ChangeEditorDialog.promptChange(existing, "DOS100.item.changeEditor.title.editChange", this.#actor));
      if (edited) changes.computed = changes.computed.map((c): ChangeData => (c.id === id ? edited : c));
    }
    await this.render();
  }

  protected async _onRemoveChange(_event: PointerEvent, target: HTMLElement): Promise<void> {
    this.#readForm();
    const id = target.dataset.changeId;
    const changes = this.#sense.changes;
    if (target.dataset.kind === "conditional") changes.conditional = changes.conditional.filter((c) => c.id !== id);
    else changes.computed = changes.computed.filter((c) => c.id !== id);
    await this.render();
  }

  protected async _onSaveAndClose(): Promise<void> {
    this.#readForm();
    const errors = senseErrors(this.#sense);
    const name = this.element.querySelector<HTMLInputElement>('[name="name"]');
    name?.setCustomValidity(errors.includes("blankName") ? game.i18n.localize("DOS100.sense.errors.blankName") : "");
    if (errors.length > 0) {
      if (!errors.includes("blankName")) ui.notifications?.warn(errors.map((code) => game.i18n.localize(`DOS100.sense.errors.${code}`)).join(" "));
      name?.reportValidity();
      return;
    }
    await this.settle(this.#sense);
  }
}

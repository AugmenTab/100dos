import {
  BODY_LOCATION_TYPES,
  LOCATION_PLACEMENTS,
  type AnatomyLocation,
  type BodyLocation,
  type BodyLocationType,
  type HitRange,
  type LocationPlacement,
} from "../../body-location.js";
import { identifierProblemMessage } from "../../identifier.js";
import { PromptDialog } from "../prompt-dialog.js";

export type BodyLocationDialogResult = { identifier: string; location: AnatomyLocation } | null;

// The context of the shared anatomical fields partial
// (dialogs/body-location-fields.hbs), for any dialog that edits a
// BodyLocation: this one and the Armor protective-region editor.
export function bodyLocationFieldsContext(current: BodyLocation): Record<string, unknown> {
  return {
    label: current.label,
    order: current.order,
    types: BODY_LOCATION_TYPES.map((type) => ({
      value: type,
      label: game.i18n.localize(`DOS100.damageResistance.categories.${type}`),
      selected: type === current.type,
    })),
    placements: LOCATION_PLACEMENTS.map((placement) => ({
      value: placement,
      label: game.i18n.localize(`DOS100.foundation.bodyLocations.placements.${placement}`),
      selected: placement === current.placement,
    })),
  };
}

// Reads the shared anatomical fields back from a submitted form.
export function readBodyLocation(form: HTMLFormElement): BodyLocation {
  const order = Math.trunc(Number(form.querySelector<HTMLInputElement>('[name="order"]')?.value ?? 0));
  return {
    type: (form.querySelector<HTMLSelectElement>('[name="type"]')?.value ?? "head") as BodyLocationType,
    label: form.querySelector<HTMLInputElement>('[name="label"]')?.value.trim() ?? "",
    placement: (form.querySelector<HTMLSelectElement>('[name="placement"]')?.value ?? "none") as LocationPlacement,
    order: Number.isFinite(order) ? order : 0,
  };
}

// Adds or edits one Body Location. A new location's identifier is entered
// here and validated like every other identifier (allowed characters, not a
// reserved Characteristic ID) plus uniqueness within its collection. When
// editing, the identifier is shown read-only: it is the location's stable
// key, so editing the label or any other property can never move it.
// Resolves the saved location with its identifier, or null on cancel.
export class BodyLocationDialog extends PromptDialog<BodyLocationDialogResult> {
  protected override readonly cancelResult: BodyLocationDialogResult = null;
  readonly #identifier: string | null;
  readonly #initial: AnatomyLocation | null;
  readonly #taken: ReadonlySet<string>;

  static async promptAdd(taken: ReadonlySet<string>): Promise<BodyLocationDialogResult> {
    return new BodyLocationDialog(null, null, taken).wait();
  }

  static async promptEdit(identifier: string, location: AnatomyLocation): Promise<BodyLocationDialogResult> {
    return new BodyLocationDialog(identifier, location, new Set()).wait();
  }

  constructor(
    identifier: string | null,
    initial: AnatomyLocation | null,
    taken: ReadonlySet<string>,
    options?: Partial<Record<string, unknown>>,
  ) {
    super(options);
    this.#identifier = identifier;
    this.#initial = initial;
    this.#taken = taken;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "body-location-dialog"],
    position: { width: 380 },
    window: { title: "DOS100.foundation.bodyLocations.addTitle" },
    actions: {
      saveAndClose: BodyLocationDialog.prototype._onSaveAndClose,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/body-location.hbs" },
  };

  get title(): string {
    return game.i18n.localize(
      this.#identifier === null
        ? "DOS100.foundation.bodyLocations.addTitle"
        : "DOS100.foundation.bodyLocations.editTitle",
    );
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const current: AnatomyLocation = this.#initial ?? { type: "head", label: "", placement: "none", order: 0 };
    return {
      sheetId: this.id,
      editing: this.#identifier !== null,
      identifier: this.#identifier ?? "",
      hitFrom: current.hit?.from ?? "",
      hitTo: current.hit?.to ?? "",
      ...bodyLocationFieldsContext(current),
    };
  }

  // The hit range typed: both bounds or neither, 1–100, in order. A
  // cleared range is written as null only when one was stored.
  #readHit(form: HTMLFormElement): { hit?: HitRange | null } | "invalid" {
    const from = form.querySelector<HTMLInputElement>('[name="hitFrom"]');
    const to = form.querySelector<HTMLInputElement>('[name="hitTo"]');
    const a = from?.value.trim() ?? "";
    const b = to?.value.trim() ?? "";
    from?.setCustomValidity("");
    if (a === "" && b === "") return this.#initial?.hit ? { hit: null } : {};
    const range = { from: Number(a), to: Number(b) };
    const valid = a !== "" && b !== "" && Number.isInteger(range.from) && Number.isInteger(range.to) && range.from >= 1 && range.to <= 100 && range.from <= range.to;
    if (!valid) {
      from?.setCustomValidity(game.i18n.localize("DOS100.foundation.bodyLocations.hitInvalid"));
      return "invalid";
    }
    return { hit: range };
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const identifierInput = form.querySelector<HTMLInputElement>('[name="identifier"]');
    const identifier = this.#identifier ?? identifierInput?.value.trim() ?? "";
    if (this.#identifier === null && identifierInput) {
      const problem =
        identifier === ""
          ? ""
          : (identifierProblemMessage(identifier) ??
            (this.#taken.has(identifier)
              ? game.i18n.format("DOS100.foundation.bodyLocations.duplicate", { identifier })
              : ""));
      identifierInput.setCustomValidity(problem);
    }
    const hit = this.#readHit(form);
    if (!form.reportValidity() || hit === "invalid") return;

    const location: AnatomyLocation = { ...readBodyLocation(form), ...hit };
    await this.settle({ identifier, location });
  }
}

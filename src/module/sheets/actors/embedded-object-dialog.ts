import { PromptDialog } from "../prompt-dialog.js";
import { type DraftProblem, type EmbeddedDraft, type EmbeddedLocation, type EmbeddedObject, type EmbeddedObjectKind, EMBEDDED_OBJECT_KINDS, isEmbeddedObjectKind } from "../../embedded-objects.js";

export type EmbeddedDialogResult = { action: "save"; draft: EmbeddedDraft } | { action: "cancel" };

// The choices the sheet offers: the current anatomy's locations (by both
// keys) and the Needle groups a new record may join.
export type EmbeddedDialogInput = {
  editing: EmbeddedObject | null;
  // Joins this group when adding from a group's row.
  group: string | null;
  locations: EmbeddedLocation[];
  groups: { group: string; label: string; weapon: string; shooter: string; threshold: number }[];
  validate: (draft: EmbeddedDraft) => DraftProblem[];
};

const P = "DOS100.embedded";

// Adds or edits one embedded object. The kind decides the inputs: a Needle
// has a count and its group's threshold, a Spike or Arrow its Base Damage,
// an Impaled Object its full damage formula. Save validates (refusing
// with the problems named) and returns a draft; nothing is written here,
// nothing is rolled, and Cancel, Escape or closing returns nothing.
export class EmbeddedObjectDialog extends PromptDialog<EmbeddedDialogResult> {
  protected override readonly cancelResult: EmbeddedDialogResult = { action: "cancel" };
  readonly #input: EmbeddedDialogInput;

  static async prompt(input: EmbeddedDialogInput): Promise<EmbeddedDialogResult> {
    return new EmbeddedObjectDialog(input).wait();
  }

  constructor(input: EmbeddedDialogInput, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#input = input;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "ability-acquisition-dialog"],
    position: { width: 440 },
    actions: {
      save: EmbeddedObjectDialog.prototype._onSave,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/embedded-object.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#input.editing ? `${P}.editTitle` : `${P}.addTitle`);
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const { editing, group, locations, groups } = this.#input;
    const kind: EmbeddedObjectKind = editing?.kind ?? "needle";
    const joined = group ? groups.find((g) => g.group === group) : undefined;
    const stored = editing?.location ?? null;
    const known = stored && locations.some((l) => l.sourceItemId === stored.sourceItemId && l.locationId === stored.locationId);
    // A stored location the anatomy no longer has stays selectable as it
    // was, so an edit never silently moves the record.
    const options = [...locations, ...(stored && !known ? [{ ...stored, label: game.i18n.format(`${P}.locationUnavailable`, { label: stored.label || stored.locationId }) }] : [])];
    const isSelected = (l: EmbeddedLocation) => !!stored && l.sourceItemId === stored.sourceItemId && l.locationId === stored.locationId;
    return {
      editing: !!editing,
      kind,
      kinds: EMBEDDED_OBJECT_KINDS.map((value) => ({ value, label: game.i18n.localize(`${P}.kinds.${value}`), selected: value === kind })),
      groups: groups.map((g) => ({ ...g, selected: g.group === group })),
      joined: !!joined,
      weapon: editing?.source.label ?? joined?.weapon ?? "",
      shooter: editing?.shooter?.label ?? joined?.shooter ?? "",
      locations: options.map((l) => ({ value: `${l.sourceItemId}.${l.locationId}`, label: l.label, selected: isSelected(l) })),
      quantity: editing?.kind === "needle" ? editing.quantity : 1,
      threshold: editing?.threshold ?? joined?.threshold ?? 5,
      damage: editing?.damage ?? "",
      notes: editing?.notes ?? "",
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    this.element.querySelector("[name='kind']")?.addEventListener("change", () => this.#sync());
    this.element.querySelector("[name='group']")?.addEventListener("change", () => this.#sync());
    this.#sync();
  }

  #field<T extends HTMLElement = HTMLInputElement>(name: string): T | null {
    return this.element.querySelector<T>(`[name='${name}']`);
  }

  // Shows only the kind's inputs; a joined group's weapon and threshold
  // are the group's and read-only here (edit them from a record).
  #sync(): void {
    const kind = this.#field<HTMLSelectElement>("kind")?.value ?? "needle";
    const needle = kind === "needle";
    for (const element of Array.from(this.element.querySelectorAll<HTMLElement>("[data-embedded-for]"))) {
      element.hidden = !(element.dataset.embeddedFor ?? "").split(" ").includes(kind);
    }
    const damageLabel = this.element.querySelector<HTMLElement>("[data-embedded-damage-label]");
    if (damageLabel) damageLabel.textContent = game.i18n.localize(kind === "impaled" ? `${P}.fields.damageFormula` : `${P}.fields.baseDamage`);
    const guide = this.element.querySelector<HTMLElement>("[data-embedded-guide]");
    if (guide && isEmbeddedObjectKind(kind)) guide.textContent = game.i18n.localize(`${P}.help.${kind}`);
    if (this.#input.editing) return;
    const group = needle ? this.#field<HTMLSelectElement>("group")?.value ?? "" : "";
    const joined = this.#input.groups.find((g) => g.group === group);
    const weapon = this.#field("weapon");
    const threshold = this.#field("threshold");
    if (weapon) weapon.readOnly = !!joined;
    if (threshold) threshold.readOnly = !!joined;
    if (joined) {
      if (weapon) weapon.value = joined.weapon;
      if (threshold) threshold.value = String(joined.threshold);
    }
  }

  #draft(): EmbeddedDraft | null {
    const read = (name: string) => this.#field<HTMLInputElement | HTMLSelectElement>(name)?.value ?? "";
    const kind = read("kind");
    if (!isEmbeddedObjectKind(kind)) return null;
    const locationValue = read("location");
    const location = locationValue === "" ? null : this.#locationFor(locationValue);
    const group = kind === "needle" && !this.#input.editing ? read("group") || null : null;
    return { kind, group, weapon: read("weapon"), shooter: read("shooter"), location, quantity: read("quantity"), threshold: read("threshold"), damage: read("damage"), notes: read("notes") };
  }

  #locationFor(value: string): EmbeddedLocation | null {
    const stored = this.#input.editing?.location;
    const all = [...this.#input.locations, ...(stored ? [stored] : [])];
    return all.find((l) => `${l.sourceItemId}.${l.locationId}` === value) ?? null;
  }

  protected async _onSave(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const draft = this.#draft();
    if (!draft) return;
    // A formula must also be one Foundry's Roll accepts.
    const rollProblem = draft.kind === "impaled" && !Roll.validate(draft.damage);
    const problems = [...this.#input.validate(draft), ...(rollProblem ? (["damage"] as const) : [])];
    if (problems.length) {
      ui.notifications?.warn(game.i18n.format(`${P}.invalid`, { problems: [...new Set(problems)].map((p) => game.i18n.localize(`${P}.problems.${p}`)).join(", ") }));
      return;
    }
    await this.settle({ action: "save", draft });
  }
}

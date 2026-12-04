import { ARMOR_RATING_DAMAGE_TYPES, type ArmorRating, isUniformArmorRating, universalArmorRating } from "../../armor-rating.js";
import { type BodyLocationType } from "../../body-location.js";
import { type ArmorProtection, defaultArmorProtection, suggestedPermutationHardpoints } from "../../items/armor-protection.js";
import { PromptDialog } from "../prompt-dialog.js";
import { armorProtectionDialogContext } from "./armor-context.js";
import { bodyLocationFieldsContext, readBodyLocation } from "./body-location-dialog.js";

// Adds or edits one protective region of an Armor Item: its anatomy (the
// shared Body Location fields), its three Damage Type ratings, and its
// Permutation Hardpoints. The region's stable key is the caller's: a new
// region gets a fresh one, and editing never moves it. Resolves the saved
// region, or null on cancel.
export class ArmorProtectionDialog extends PromptDialog<ArmorProtection | null> {
  protected override readonly cancelResult: ArmorProtection | null = null;
  readonly #initial: ArmorProtection | null;

  static async prompt(initial: ArmorProtection | null): Promise<ArmorProtection | null> {
    return new ArmorProtectionDialog(initial).wait();
  }

  constructor(initial: ArmorProtection | null, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#initial = initial;
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "armor-protection-dialog"],
    position: { width: 420 },
    window: { title: "DOS100.armor.protection.addTitle" },
    actions: {
      saveAndClose: ArmorProtectionDialog.prototype._onSaveAndClose,
      toggleRatingsLinked: ArmorProtectionDialog.prototype._onToggleRatingsLinked,
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/dialogs/armor-protection.hbs" },
  };

  get title(): string {
    return game.i18n.localize(this.#initial === null ? "DOS100.armor.protection.addTitle" : "DOS100.armor.protection.editTitle");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return armorProtectionDialogContext(this.id, this.#initial ?? defaultArmorProtection(), bodyLocationFieldsContext);
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const inputs = Array.from(form.querySelectorAll<HTMLInputElement>("input[data-rating]"));
    // Linked, editing any rating sets all three to it.
    for (const input of inputs) {
      input.addEventListener("input", () => {
        if (ratingsLinked(form)) for (const other of inputs) if (other !== input) other.value = input.value;
        refreshRatings(form);
      });
    }

    // The suggestion only fills the field when asked: changing the type
    // never rewrites an authored capacity.
    const type = form.querySelector<HTMLSelectElement>('[name="type"]');
    const suggest = form.querySelector<HTMLButtonElement>("button[data-suggest-hardpoints]");
    const hardpoints = form.querySelector<HTMLInputElement>('[name="permutationHardpoints"]');
    const refreshSuggestion = () => {
      if (suggest && type) suggest.disabled = suggestedPermutationHardpoints(type.value as BodyLocationType) === null;
    };
    type?.addEventListener("change", refreshSuggestion);
    suggest?.addEventListener("click", () => {
      const value = type ? suggestedPermutationHardpoints(type.value as BodyLocationType) : null;
      if (value !== null && hardpoints) hardpoints.value = String(value);
    });
    refreshSuggestion();
  }

  // Switches Linked / Independent in place: no re-render, so the values
  // being edited are kept, and linking unequal ratings changes none of
  // them (the hint says what the next edit will do).
  protected _onToggleRatingsLinked(_event: PointerEvent, target: HTMLElement): void {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null) return;
    const linked = target.getAttribute("aria-pressed") !== "true";
    target.setAttribute("aria-pressed", String(linked));
    target.querySelector("i")?.classList.replace(linked ? "fa-link-slash" : "fa-link", linked ? "fa-link" : "fa-link-slash");
    const label = target.querySelector("span");
    if (label) label.textContent = game.i18n.localize(linked ? "DOS100.armor.rating.linked" : "DOS100.armor.rating.independent");
    refreshRatings(form);
  }

  protected async _onSaveAndClose(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const form = this.element.querySelector<HTMLFormElement>("form");
    if (form === null || !form.reportValidity()) return;
    const rating = readRating(form);
    const hardpoints = Number(form.querySelector<HTMLInputElement>('[name="permutationHardpoints"]')?.value);
    if (rating === null || !Number.isInteger(hardpoints) || hardpoints < 0) return;
    await this.settle({ location: readBodyLocation(form), rating, permutationHardpoints: hardpoints });
  }
}

// The editor's Linked / Independent mode, held by its toggle.
function ratingsLinked(form: HTMLFormElement): boolean {
  return form.querySelector("[data-link-ratings]")?.getAttribute("aria-pressed") === "true";
}

// Recomputes Universal from the entered ratings, and shows the hint while
// the editor is Linked but the ratings differ.
function refreshRatings(form: HTMLFormElement): void {
  const rating = readRating(form);
  const universal = form.querySelector<HTMLInputElement>("input[data-universal]");
  if (universal) universal.value = rating ? String(universalArmorRating(rating)) : "";
  const hint = form.querySelector<HTMLElement>("[data-link-hint]");
  if (hint) hint.hidden = !(ratingsLinked(form) && rating !== null && !isUniformArmorRating(rating));
}

// The three ratings as entered, or null while any isn't a whole number of
// at least zero.
function readRating(form: HTMLFormElement): ArmorRating | null {
  const rating: Partial<ArmorRating> = {};
  for (const type of ARMOR_RATING_DAMAGE_TYPES) {
    const raw = form.querySelector<HTMLInputElement>(`[name="${type}"]`)?.value ?? "";
    const value = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(value) || value < 0) return null;
    rating[type] = value;
  }
  return rating as ArmorRating;
}

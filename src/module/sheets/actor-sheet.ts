import { independentItemCopy } from "../items/grant-relationships.js";
import { clearCopiedLocation } from "../effect-location.js";
import { controlAddress, findControl } from "./control-focus.js";
import { UnsavedTyping } from "./items/unsaved-typing.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

type FormDataExtended = foundry.applications.ux.FormDataExtended;

// An Actor sheet is redrawn whenever anything about its Actor changes, by
// whoever changes it, so also while someone is typing in it, and its form
// may be showing values someone else has just replaced. Hence, here:
// - a change saves its own field alone (_processFormData);
// - what is being typed stays through a redraw (unsaved-typing.ts), and so
//   does the focus of a control Foundry can't find again (control-focus.ts).
export abstract class Dos100ActorSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #typing = new UnsavedTyping();

  // Core's copy of an Item dropped from another Actor or the world, made
  // an independent copy: it takes none of the source Actor's links (see
  // independentItemCopy). Sorting on this Actor, a non-owner's drop and a
  // compendium import stay with core; a compendium Item, like any world
  // Item, holds no links (see Dos100Item._preCreate).
  //
  // An injury from another Actor leaves its specific Body Location behind
  // (clearCopiedLocation), and says so; a world Item holds none.
  override async _onDropItem(event: DragEvent, item: Item): Promise<Item | null> {
    if (!this.actor.isOwner || item.parent?.uuid === this.actor.uuid || item.pack) return super._onDropItem(event, item);
    const keepId = this.actor.items.get(item.id) === undefined;
    const data = independentItemCopy(item.toObject(), game.system.id);
    const cleared = item.parent !== null && clearCopiedLocation(data);
    const [created] = await this.actor.createEmbeddedDocuments("Item", [data], { keepId });
    if (created && cleared) ui.notifications?.info(game.i18n.format("DOS100.effect.medical.location.cleared", { name: created.name }));
    return created ?? null;
  }

  static override DEFAULT_OPTIONS: Record<string, unknown> = {
    classes: ["dos100", "sheet", "actor"],
    position: { width: 1000, height: 760 },
    window: { resizable: true },
    form: { submitOnChange: true, closeOnSubmit: false },
  };

  override async _onFirstRender(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void> {
    await super._onFirstRender(context, options);
    this.#typing.watch(this.element, () => false);
  }

  override _replaceHTML(result: Record<string, HTMLElement>, content: HTMLElement, options: Record<string, unknown>): void {
    if (!this.#typing.replaceBody(this, result, content)) super._replaceHTML(result, content, options);
  }

  override _preSyncPartState(partId: string, newElement: HTMLElement, priorElement: HTMLElement, state: Record<string, unknown>): void {
    super._preSyncPartState(partId, newElement, priorElement, state);
    state.control = controlAddress(priorElement);
    if (state.control) state.focus = undefined;
  }

  override _syncPartState(partId: string, newElement: HTMLElement, priorElement: HTMLElement, state: Record<string, unknown>): void {
    super._syncPartState(partId, newElement, priorElement, state);
    if (state.control) findControl(newElement, state.control as NonNullable<ReturnType<typeof controlAddress>>)?.focus({ preventScroll: true });
  }

  // Core drops a change made while the sheet is being redrawn, because a
  // whole-form submission would then read a form half replaced. One field's
  // own value is safe to save at any time.
  override _onChangeForm(formConfig: object, event: Event): void {
    const rendering = this.state === foundry.applications.api.ApplicationV2.RENDER_STATES.RENDERING;
    if (rendering && (event.target as HTMLInputElement).name) void this._onSubmitForm(formConfig, event);
    else super._onChangeForm(formConfig, event);
  }

  // A change saves the field that changed, and nothing else. Core submits
  // the whole form, so a sheet drawn before another client's (or another
  // window's) edit would write its old values back over that edit. The one
  // submission that isn't a field's change is core's image picker, which
  // saves the image it just set.
  override _processFormData(event: Event | null, form: HTMLFormElement, formData: FormDataExtended): Record<string, unknown> {
    const names =
      event?.type === "change"
        ? [(event.target as HTMLInputElement).name]
        : Array.from(form.querySelectorAll<HTMLElement>("img[data-edit]"), (image) => image.dataset.edit!);
    return foundry.utils.expandObject(Object.fromEntries(Object.entries(formData.object).filter(([name]) => names.includes(name))));
  }

  // A value that isn't saved (refused, or no change to what is stored)
  // doesn't stay on the sheet as if it were: the stored one is shown again.
  override _prepareSubmitData(event: Event, form: HTMLFormElement, formData: FormDataExtended, updateData?: object): Record<string, unknown> {
    try {
      return super._prepareSubmitData(event, form, formData, updateData);
    } catch (error) {
      if (this.rendered) void this.render();
      throw error;
    }
  }

  override async _processSubmitData(event: Event, form: HTMLFormElement, submitData: object, options?: object): Promise<{ created?: Actor; updated?: Actor }> {
    if (Object.keys(submitData).length === 0) return {};
    let saved = false;
    try {
      const result = await super._processSubmitData(event, form, submitData, options);
      saved = result.updated !== undefined;
      return result;
    } finally {
      if (!saved && this.rendered) void this.render();
    }
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...await super._prepareContext(options),
      actor: this.actor,
    };
  }
}

import { localizeNumber } from "../../handlebars-helpers.js";
import {
  type ContainerData,
  type ContainerWeightBehavior,
  isContainerWeightBehaviorType,
  isReductionBehavior,
  replaceWeightBehavior,
} from "../../items/container.js";
import { placeDroppedItem } from "../../items/container-operations.js";
import { deleteItem } from "../delete-item.js";
import { collectionDocument, collectionDocuments, collectionItemUuid, collectionItems, collectionRef, operationTarget } from "../../items/item-collection.js";
import { PHYSICAL_ITEM_TYPES } from "../../items/physical-item.js";
import { containerContext, localizedBreakdownLabels } from "./container-context.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";
import { UnsavedTyping } from "./unsaved-typing.js";

// The Container sheet: the shared physical sheet with a Contents tab after
// Details. Its Details fields are the two advisory capacities and the
// Weight Behavior; its aggregate figures (with contents) are at the top of
// Contents, never in the shared sidebar, which holds only its own.
// Contents lists what it immediately holds, resolved from its whole
// collection (an Actor's Items, the world's, or a compendium's): drop a
// physical Item on it to store it there, drag a row elsewhere to move it,
// open one (a nested Container opens its own sheet), or delete one.
//
// It is redrawn whenever a physical Item of its collection changes (see
// container-hooks.ts), so also while someone is typing in it: what they
// typed is kept (see unsaved-typing.ts).
export class ContainerItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "container"],
    position: { width: 820, height: 640 },
    actions: {
      setWeightBehavior: ContainerItemSheet.prototype._onSetWeightBehavior,
      toggleReductionWhen: ContainerItemSheet.prototype._onToggleReductionWhen,
      openContent: ContainerItemSheet.prototype._onOpenContent,
      deleteContent: ContainerItemSheet.prototype._onDeleteContent,
      addContent: ContainerItemSheet.prototype._onAddContent,
    },
  };

  static override TABS = {
    ...PhysicalItemSheet.TABS,
    primary: {
      initial: "description",
      tabs: [
        { id: "description", label: "DOS100.item.tabs.description" },
        { id: "details", label: "DOS100.item.tabs.details" },
        { id: "contents", label: "DOS100.container.contents.label" },
        { id: "changes", label: "DOS100.item.tabs.changes" },
        { id: "links", label: "DOS100.item.tabs.links" },
      ],
    },
  };

  #typing = new UnsavedTyping();

  override async _onFirstRender(context: Record<string, unknown>, options: Record<string, unknown>): Promise<void> {
    await super._onFirstRender(context, options);
    this.#typing.watch(this.element, () => this.state === foundry.applications.api.ApplicationV2.RENDER_STATES.RENDERING);
  }

  // The part's view is kept as Foundry's own replacement keeps it.
  override _replaceHTML(result: Record<string, HTMLElement>, content: HTMLElement, options: Record<string, unknown>): void {
    const prior = content.querySelector<HTMLElement>("[data-application-part='body']");
    const next = result.body;
    if (!prior || !next) return super._replaceHTML(result, content, options);
    const active = prior.ownerDocument.activeElement;
    const state: Record<string, unknown> = {};
    this._preSyncPartState("body", next, prior, state);
    if (!this.#typing.redrawAround(prior, next)) return super._replaceHTML(result, content, options);
    // Focusing an editor again would move its caret.
    if (active?.isConnected) state.focus = undefined;
    this._syncPartState("body", prior, prior, state);
  }

  protected override get _hasActions(): boolean {
    return true;
  }

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/container-details-fields.hbs";
  }

  protected override get _typeTabsPartial(): string | null {
    return "systems/100dos/templates/items/container-contents-tab.hbs";
  }

  private get containerSystem(): ContainerData {
    return this.item.system as ContainerData;
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const labels = localizedBreakdownLabels((key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key)), localizeNumber);
    return {
      ...(await super._prepareContext(options)),
      container: containerContext(this.item.id, collectionItems(collectionRef(this.item)), labels),
    };
  }

  private async writeBehavior(next: ContainerWeightBehavior): Promise<void> {
    await this.item.update({ "system.weightBehavior": foundry.data.operators.ForcedReplacement.create(next) });
  }

  // Choosing a behavior replaces the whole variant: nothing that only
  // applied to the previous one is kept.
  protected async _onSetWeightBehavior(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const type = target.dataset.behavior;
    if (!isContainerWeightBehaviorType(type)) return;
    const current = this.containerSystem.weightBehavior;
    const next = replaceWeightBehavior(current, type);
    if (next !== current) await this.writeBehavior(next);
  }

  protected async _onToggleReductionWhen(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const current = this.containerSystem.weightBehavior;
    if (!isReductionBehavior(current)) return;
    await this.writeBehavior({ ...current, when: current.when === "always" ? "equipped" : "always" });
  }

  // The stored Item a row names, loaded from its compendium if it isn't yet.
  private async contentFrom(target: HTMLElement): Promise<Item | undefined> {
    const id = target.closest<HTMLElement>("[data-content-id]")?.dataset.contentId;
    if (!id) return undefined;
    const ref = collectionRef(this.item);
    return collectionDocument(ref, id) ?? (await collectionDocuments(ref, [id]))[0];
  }

  protected async _onOpenContent(_event: PointerEvent, target: HTMLElement): Promise<void> {
    (await this.contentFrom(target))?.sheet?.render(true);
  }

  // Deletes that stored Item, as an Inventory row's Delete does: a stored
  // Container with everything in it (see deleteItem). To take an Item out
  // instead, drag its row elsewhere.
  protected async _onDeleteContent(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const item = await this.contentFrom(target);
    if (item) await deleteItem(item);
  }

  // A new physical Item, created directly inside this Container.
  protected async _onAddContent(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const ref = collectionRef(this.item);
    await Item.implementation.createDialog({ system: { containerId: this.item.id } }, operationTarget(ref), { types: [...PHYSICAL_ITEM_TYPES] });
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    this._bindChange<HTMLInputElement>("input[data-reduction-value]", async (input) => {
      const current = this.containerSystem.weightBehavior;
      const value = Number(input.value);
      if (!isReductionBehavior(current) || input.value === "" || !Number.isFinite(value) || value < 0 || (current.type === "percent" && value > 100)) return this.render();
      return this.writeBehavior({ ...current, value });
    });
    this.#typing.sendHeld();
    const section = this.element.querySelector<HTMLElement>("section[data-group='primary'][data-tab='contents']");
    if (!section || !this.isEditable) return;
    // A stored Item is dragged out by its row, as an ordinary Item drag:
    // onto another Container (here, on another Container's sheet, or in
    // the Inventory) it moves there, keeping its identity.
    const ref = collectionRef(this.item);
    for (const row of Array.from(section.querySelectorAll<HTMLElement>("tr[data-content-id][draggable]"))) {
      row.addEventListener("dragstart", (event: DragEvent) => {
        event.dataTransfer?.setData("text/plain", JSON.stringify({ type: "Item", uuid: collectionItemUuid(ref, row.dataset.contentId!) }));
      });
    }
    section.addEventListener("dragenter", (event) => {
      event.preventDefault();
      section.classList.add("drop-target");
    });
    section.addEventListener("dragover", (event) => event.preventDefault());
    section.addEventListener("dragleave", (event) => {
      if (!section.contains(event.relatedTarget as Node)) section.classList.remove("drop-target");
    });
    section.addEventListener("drop", (event) => {
      section.classList.remove("drop-target");
      void this._onDropContent(event);
    });
  }

  // A physical Item dropped on Contents goes into this Container. An
  // existing object (an Actor's own Item, or one already stored in a
  // Container of this collection) moves, keeping everything; a root-level
  // world or compendium definition, or an Item from elsewhere, is copied in
  // whole as a new independent Item (see placeDroppedItem). Dropped on a
  // nested Container's row, it goes into that Container instead.
  protected async _onDropContent(event: DragEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    const raw = event.dataTransfer?.getData("text/plain");
    if (!raw) return;
    let data: { type?: string; uuid?: string };
    try {
      data = JSON.parse(raw) as { type?: string; uuid?: string };
    } catch {
      return;
    }
    if (data.type !== "Item" || !data.uuid) return;
    const dropped = await fromUuid<Item>(data.uuid);
    if (!dropped) return;
    const row = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-content-id][data-content-container]");
    const destination = row?.dataset.contentId ?? this.item.id;
    const ref = collectionRef(this.item);
    // Dropped back on itself (this Container, or its own row): nothing to do.
    if (dropped.uuid === this.item.uuid || dropped.uuid === collectionItemUuid(ref, destination)) return;
    if (!PHYSICAL_ITEM_TYPES.has(dropped.type)) {
      ui.notifications?.warn(game.i18n.format("DOS100.container.errors.notPhysical", { name: dropped.name }));
      return;
    }
    await placeDroppedItem(dropped, ref, destination);
  }
}

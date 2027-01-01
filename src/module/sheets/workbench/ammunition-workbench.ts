import type { Dos100Item } from "../../documents/item.js";
import { displayName } from "../../display-name.js";
import { inventoryView, localizeInventoryError, runInventoryOperation } from "../../inventory/actor-inventory.js";
import { operationHistory, undoLast } from "../../inventory/executor.js";
import type { InventoryPlan } from "../../inventory/plan.js";
import {
  planDrain,
  planEject,
  planFill,
  planInstall,
  planRecharge,
  planRefill,
  planSwap,
  planTopUp,
  planUnload,
} from "../../inventory/planners.js";
import { installedMagazineId, type WeaponAmmunition } from "../../items/weapon-ammunition.js";
import { type DraftRow, ammunitionOptions, draftPattern, initialDraft, reorderDraft, workbenchContext } from "./workbench-context.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;

// The player-facing ammunition management interface for an owned Weapon
// (or a Magazine directly). It mutates nothing itself: every control goes
// through the same planners and transactional commit as the Item sheets.
export class AmmunitionWorkbench extends HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  static #open = new Map<string, AmmunitionWorkbench>();

  #item: Dos100Item;
  #draft: DraftRow[] | null = null;
  #draftMagazineId: string | null = null;
  #hookIds: [string, number][] = [];

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "ammunition-workbench"],
    position: { width: 720, height: 680 },
    window: { resizable: true, title: "DOS100.workbench.title" },
    actions: {
      openWorkbenchItem: AmmunitionWorkbench.prototype._onOpenItem,
      installMagazine: AmmunitionWorkbench.prototype._onInstall,
      installIntoWeapon: AmmunitionWorkbench.prototype._onInstallIntoWeapon,
      ejectMagazine: AmmunitionWorkbench.prototype._onEject,
      topUp: AmmunitionWorkbench.prototype._onTopUp,
      refill: AmmunitionWorkbench.prototype._onRefill,
      unload: AmmunitionWorkbench.prototype._onUnload,
      recharge: AmmunitionWorkbench.prototype._onRecharge,
      fillTank: AmmunitionWorkbench.prototype._onFill,
      drainTank: AmmunitionWorkbench.prototype._onDrain,
      addPatternRow: AmmunitionWorkbench.prototype._onAddPatternRow,
      deletePatternRow: AmmunitionWorkbench.prototype._onDeletePatternRow,
      resetPattern: AmmunitionWorkbench.prototype._onResetPattern,
      undoOperation: AmmunitionWorkbench.prototype._onUndo,
    },
  };

  static override PARTS = {
    body: { template: "systems/100dos/templates/workbench/ammunition-workbench.hbs", scrollable: [".dos100-workbench-body"] },
  };

  constructor(item: Dos100Item, options?: Partial<Record<string, unknown>>) {
    super({ ...options, id: `dos100-workbench-${item.uuid.replaceAll(".", "-")}` });
    this.#item = item;
  }

  // One Workbench per Item: opening it again brings the existing one up.
  static async open(item: Dos100Item): Promise<AmmunitionWorkbench | null> {
    if (!item.actor) {
      ui.notifications?.warn(game.i18n.localize("DOS100.workbench.needsOwner"));
      return null;
    }
    const existing = AmmunitionWorkbench.#open.get(item.uuid);
    const workbench = existing ?? new AmmunitionWorkbench(item);
    AmmunitionWorkbench.#open.set(item.uuid, workbench);
    await workbench.render(true);
    return workbench;
  }

  get title(): string {
    return `${game.i18n.localize("DOS100.workbench.title")}: ${displayName(this.#item)}`;
  }

  get #actor(): Actor {
    return this.#item.actor!;
  }

  // The Magazine the pattern editor works on: the Weapon's installed or
  // locked one, or the Magazine the Workbench was opened on.
  #magazineId(): string | null {
    if (this.#item.type === "magazine") return this.#item.id;
    const ammunition = (this.#item.system as { ammunition?: WeaponAmmunition }).ammunition;
    return ammunition ? installedMagazineId(ammunition) : null;
  }

  #currentDraft(): DraftRow[] {
    const view = inventoryView(this.#actor);
    const magazineId = this.#magazineId();
    const magazine = magazineId ? view.magazines.find((m) => m.id === magazineId) : undefined;
    // A different Magazine (after a swap) starts a fresh draft.
    if (!magazine) return [];
    if (this.#draft === null || this.#draftMagazineId !== magazine.id) {
      this.#draft = initialDraft(magazine, ammunitionOptions(view, magazine));
      this.#draftMagazineId = magazine.id;
    }
    return this.#draft;
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const draft = this.#currentDraft();
    const last = operationHistory(this.#actor.uuid).at(-1) ?? null;
    return {
      ...(await super._prepareContext(options)),
      sheetId: this.id,
      workbench: workbenchContext(inventoryView(this.#actor), this.#item.id, draft),
      lastOperation: last ? { label: last.label } : null,
    };
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    this.#watchDocuments();
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("tr[data-pattern-row]"))) {
      const index = Number(row.dataset.patternRow);
      row.querySelector<HTMLSelectElement>("select")?.addEventListener("change", (event) => {
        this.#editDraft(index, { key: (event.target as HTMLSelectElement).value });
      });
      row.querySelector<HTMLInputElement>("input[type=number]")?.addEventListener("change", (event) => {
        const quantity = Number((event.target as HTMLInputElement).value);
        if (Number.isInteger(quantity) && quantity > 0) this.#editDraft(index, { quantity });
        else void this.render();
      });
      // Drag to reorder: the pattern's order is mechanically significant.
      row.addEventListener("dragstart", (event) => event.dataTransfer?.setData("application/x-dos100-pattern-row", String(index)));
      row.addEventListener("dragover", (event) => event.preventDefault());
      row.addEventListener("drop", (event) => {
        event.preventDefault();
        const from = Number(event.dataTransfer?.getData("application/x-dos100-pattern-row"));
        if (!Number.isInteger(from) || from === index) return;
        this.#draft = reorderDraft(this.#currentDraft(), from, index);
        void this.render();
      });
    }
  }

  #editDraft(index: number, change: Partial<DraftRow>): void {
    const draft = [...this.#currentDraft()];
    const row = draft[index];
    if (!row) return;
    draft[index] = { ...row, ...change };
    this.#draft = draft;
    void this.render();
  }

  // Stays synchronized: any change to the Actor's Items re-renders.
  #watchDocuments(): void {
    if (this.#hookIds.length > 0) return;
    const actorId = this.#actor.id;
    const onChange = (doc: unknown): void => {
      if ((doc as Item).parent?.id !== actorId) return;
      if ((doc as Item).id === this.#item.id && !this.#actor.items.get(this.#item.id)) {
        void this.close();
        return;
      }
      void this.render();
    };
    for (const hook of ["createItem", "updateItem", "deleteItem"]) this.#hookIds.push([hook, Hooks.on(hook, onChange)]);
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
    AmmunitionWorkbench.#open.delete(this.#item.uuid);
    return super.close(options);
  }

  // Runs an operation and re-renders once it has finished. The document
  // hooks re-render as soon as the writes arrive, but when another client
  // executes the plan its reply (and so the Undo record) comes after
  // them; this render is the one that shows Undo. It's needed locally
  // too: a hook render can still be in progress when the operation
  // returns, having read the history before the record was added, so
  // "still rendering" counts as open (a queued render runs after it).
  async #operate(
    label: string,
    planner: Parameters<typeof runInventoryOperation>[2],
    confirm?: Parameters<typeof runInventoryOperation>[3],
  ): Promise<void> {
    const result = await runInventoryOperation(this.#actor, label, planner, confirm);
    const { RENDERING } = foundry.applications.api.ApplicationV2.RENDER_STATES;
    if (result.ok && this.state >= RENDERING) await this.render();
  }

  #label(key: string): string {
    return `${game.i18n.localize(key)}: ${displayName(this.#item)}`;
  }

  protected _onOpenItem(_event: PointerEvent, target: HTMLElement): void {
    const id = target.dataset.identifier;
    if (id) this.#actor.items.get(id)?.sheet?.render(true);
  }

  protected async _onInstall(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.identifier;
    if (!id) return;
    const swapping = this.#magazineId() !== null;
    await this.#operate(this.#label(swapping ? "DOS100.workbench.swap" : "DOS100.workbench.install"), (view) =>
      swapping ? planSwap(view, this.#item.id, id) : planInstall(view, this.#item.id, id));
  }

  // Opened on a Magazine: puts it into the chosen Weapon, swapping out
  // what that Weapon holds. The same planners as the Weapon's side.
  protected async _onInstallIntoWeapon(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const weaponId = target.dataset.identifier;
    const weapon = weaponId ? this.#actor.items.get(weaponId) : undefined;
    if (!weapon) return;
    const swapping = installedMagazineId((weapon.system as { ammunition: WeaponAmmunition }).ammunition) !== null;
    await this.#operate(
      `${game.i18n.localize(swapping ? "DOS100.workbench.swap" : "DOS100.workbench.install")}: ${displayName(weapon)}`,
      (view) => (swapping ? planSwap(view, weapon.id, this.#item.id) : planInstall(view, weapon.id, this.#item.id)),
    );
  }

  protected async _onEject(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    await this.#operate(this.#label("DOS100.workbench.eject"), (view) => planEject(view, this.#item.id));
  }

  protected async _onTopUp(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    if (id) await this.#operate(this.#label("DOS100.workbench.topUp"), (view) => planTopUp(view, id));
  }

  // Refill replaces the contents from the draft pattern. When that returns
  // rounds to the pack, the player first confirms what will be loaded and
  // returned (cancelling changes nothing); an empty Magazine just loads,
  // since there's nothing to lose and the editor already shows the
  // preview and where loading stops.
  protected async _onRefill(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    if (!id) return;
    const draft = this.#currentDraft();
    await this.#operate(
      this.#label("DOS100.workbench.refill"),
      (view) => {
        const magazine = view.magazines.find((m) => m.id === id);
        const pattern = magazine ? draftPattern(draft, ammunitionOptions(view, magazine)) : null;
        return pattern ? planRefill(view, id, pattern) : { ok: false, error: { reason: "invalidPattern" } };
      },
      (plan) => this.#confirmRefill(plan),
    );
  }

  async #confirmRefill(plan: InventoryPlan): Promise<boolean> {
    const { loaded, returned, stopped } = plan.summary;
    if (!returned) return true;
    const lines = [
      game.i18n.format("DOS100.workbench.confirm.loaded", { count: String(loaded) }),
      game.i18n.format("DOS100.workbench.confirm.returned", { count: String(returned) }),
      ...(stopped?.reason === "unavailable" ? [game.i18n.format("DOS100.workbench.confirm.stopped", { ammunition: stopped.ammunition })] : []),
    ];
    return foundry.applications.api.DialogV2.confirm({
      window: { title: game.i18n.localize("DOS100.workbench.refill") },
      content: lines.map((line) => `<p>${foundry.utils.escapeHTML(line)}</p>`).join(""),
    });
  }

  protected async _onUnload(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    if (id) await this.#operate(this.#label("DOS100.workbench.unload"), (view) => planUnload(view, id));
  }

  protected async _onRecharge(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    if (id) await this.#operate(this.#label("DOS100.workbench.recharge"), (view) => planRecharge(view, id));
  }

  protected async _onFill(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    const stackId = target.dataset.identifier;
    if (id && stackId) await this.#operate(this.#label("DOS100.workbench.fill"), (view) => planFill(view, id, stackId));
  }

  protected async _onDrain(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const id = this.#magazineId();
    if (id) await this.#operate(this.#label("DOS100.workbench.drain"), (view) => planDrain(view, id));
  }

  protected async _onAddPatternRow(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const view = inventoryView(this.#actor);
    const id = this.#magazineId();
    const magazine = id ? view.magazines.find((m) => m.id === id) : undefined;
    const [first] = magazine ? ammunitionOptions(view, magazine) : [];
    if (!first) {
      ui.notifications?.warn(game.i18n.localize("DOS100.workbench.noCompatibleAmmunition"));
      return;
    }
    this.#draft = [...this.#currentDraft(), { key: first.key, quantity: 1 }];
    await this.render();
  }

  protected async _onDeletePatternRow(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const index = Number(target.dataset.index);
    this.#draft = this.#currentDraft().filter((_, i) => i !== index);
    await this.render();
  }

  protected async _onResetPattern(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    this.#draft = null;
    await this.render();
  }

  protected async _onUndo(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const result = await undoLast(this.#actor);
    if (!result.ok) ui.notifications?.warn(localizeInventoryError(result.error));
    else await this.render();
  }
}

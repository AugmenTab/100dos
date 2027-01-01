import { type Breakpoints, breakpointsMaxUpdate } from "../../items/breakpoints.js";
import { displayName } from "../../display-name.js";
import { convertStacking } from "../../items/gear-stacking.js";
import type { AttackOverrides } from "../../items/overrides.js";
import { gearContext } from "./gear-context.js";
import { type Weight, actualWeightUpdate } from "../../items/weight.js";
import { AbstractItemSheet } from "./abstract-item-sheet.js";
import { OverrideEditorDialog } from "./override-editor-dialog.js";

// The shared sheet for physical inventory Items (Weapon, Ammunition,
// Magazine): AbstractItemSheet's layout, tabs, Changes and Links, with the
// shared physical fields (Quantity, Weight, Felt Weight, Price,
// Breakpoints) in the sidebar.
export abstract class PhysicalItemSheet extends AbstractItemSheet {
  static override DEFAULT_OPTIONS: Record<string, unknown> = {
    actions: {
      editAttackOverrides: PhysicalItemSheet.prototype._onEditAttackOverrides,
      toggleStacking: PhysicalItemSheet.prototype._onToggleStacking,
    },
  };

  // Converts Gear or a Weapon between an individual object and a stack,
  // never creating or discarding objects: a refused conversion says why and
  // changes nothing. The stacking is replaced whole, since an individual
  // object has no quantity to keep.
  protected async _onToggleStacking(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.item.system as Parameters<typeof gearContext>[0];
    const { target, blockedKey } = gearContext(system).stacking;
    if (blockedKey) {
      ui.notifications?.warn(game.i18n.format(blockedKey, { name: displayName(this.item) }));
      return;
    }
    await this.item.update({ "system.stacking": foundry.data.operators.ForcedReplacement.create(convertStacking(system.stacking, target)) });
  }

  // Ammunition and Magazines contribute Attack Overrides; one editor.
  protected async _onEditAttackOverrides(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const current = (this.item.system as { attackOverrides?: AttackOverrides }).attackOverrides;
    if (current === undefined) return;
    const result = await OverrideEditorDialog.prompt(current, "attack");
    if (result === null) return;
    await this.item.update({ "system.attackOverrides": foundry.data.operators.ForcedReplacement.create(result) });
  }

  protected override get _hasActions(): boolean {
    return false;
  }

  // Inputs whose value isn't a plain field write: they are handled here
  // and kept out of the form submit. Bound once: a redraw may leave a field
  // in place (see unsaved-typing.ts).
  #bound = new WeakMap<Element, Set<string>>();

  protected _bindChange<T extends HTMLElement & { value: string }>(selector: string, handler: (element: T) => Promise<unknown>): void {
    for (const element of Array.from(this.element.querySelectorAll<T>(selector))) {
      const bound = this.#bound.get(element) ?? new Set();
      if (bound.has(selector)) continue;
      this.#bound.set(element, bound.add(selector));
      element.addEventListener("change", (event) => {
        event.stopImmediatePropagation();
        void handler(element);
      });
    }
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    this._bindChange<HTMLInputElement>("input[data-weight-actual]", async (input) => {
      const base = Number(input.value);
      if (!Number.isFinite(base) || base < 0) return this.render();
      const weight = (this.item.system as { weight: Weight }).weight;
      return this.item.update(actualWeightUpdate(weight, base));
    });
    // Any physical type with Breakpoints (Weapon, Gear): an undamaged Item
    // stays undamaged as its maximum moves (see breakpointsMaxUpdate).
    this._bindChange<HTMLInputElement>("input[data-breakpoints-max]", async (input) => {
      const breakpoints = (this.item.system as { breakpoints?: Breakpoints }).breakpoints;
      const max = Number(input.value);
      if (!breakpoints || !Number.isFinite(max)) return this.render();
      return this.item.update({ "system.breakpoints": breakpointsMaxUpdate(breakpoints, max) });
    });
  }
}

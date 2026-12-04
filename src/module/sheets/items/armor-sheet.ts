import type { ArmorData } from "../../items/armor.js";
import { type ArmorProtection, duplicateArmorProtection, standardHumanoidProtections } from "../../items/armor-protection.js";
import { armorContext } from "./armor-context.js";
import { ArmorProtectionDialog } from "./armor-protection-dialog.js";
import { PhysicalItemSheet } from "./physical-item-sheet.js";

export class ArmorItemSheet extends PhysicalItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "armor"],
    position: { width: 820, height: 640 },
    actions: {
      addProtection: ArmorItemSheet.prototype._onAddProtection,
      editProtection: ArmorItemSheet.prototype._onEditProtection,
      duplicateProtection: ArmorItemSheet.prototype._onDuplicateProtection,
      deleteProtection: ArmorItemSheet.prototype._onDeleteProtection,
      addHumanoidProtection: ArmorItemSheet.prototype._onAddHumanoidProtection,
    },
  };

  // Armor adds a Protection tab after Details, for its anatomical profile.
  static override TABS = {
    ...PhysicalItemSheet.TABS,
    primary: {
      initial: "description",
      tabs: [
        { id: "description", label: "DOS100.item.tabs.description" },
        { id: "details", label: "DOS100.item.tabs.details" },
        { id: "protection", label: "DOS100.item.tabs.protection" },
        { id: "changes", label: "DOS100.item.tabs.changes" },
        { id: "links", label: "DOS100.item.tabs.links" },
      ],
    },
  };

  protected override get _hasActions(): boolean {
    return true;
  }

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/armor-details-fields.hbs";
  }

  protected override get _typeTabsPartial(): string | null {
    return "systems/100dos/templates/items/armor-protection-tab.hbs";
  }

  private get armorSystem(): ArmorData {
    return this.item.system as ArmorData;
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    return {
      ...(await super._prepareContext(options)),
      armor: armorContext(this.armorSystem),
    };
  }

  // A new region gets a fresh stable key; edits keep theirs.
  protected async _onAddProtection(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const result = await ArmorProtectionDialog.prompt(null);
    if (result === null) return;
    await this.item.update({ [`system.protection.${foundry.utils.randomID()}`]: result });
  }

  protected async _onEditProtection(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.identifier;
    const existing = key ? this.armorSystem.protection[key] : undefined;
    if (!key || !existing) return;
    const result = await ArmorProtectionDialog.prompt(existing);
    if (result === null) return;
    await this.item.update({ [`system.protection.${key}`]: result });
  }

  protected async _onDuplicateProtection(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.identifier;
    const existing = key ? this.armorSystem.protection[key] : undefined;
    if (!existing) return;
    const copy = duplicateArmorProtection(existing, (label) => game.i18n.format("DOCUMENT.CopyOf", { name: label }));
    await this.item.update({ [`system.protection.${foundry.utils.randomID()}`]: copy });
  }

  // Like a Body Location or an Action, a region is deleted without asking.
  protected async _onDeleteProtection(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const key = target.dataset.identifier;
    if (!key || !(key in this.armorSystem.protection)) return;
    await this.item.update({ "system.protection": { [key]: new foundry.data.operators.ForcedDeletion() } });
  }

  // Only offered on an empty profile, so it never overwrites authored
  // regions.
  protected async _onAddHumanoidProtection(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    if (Object.keys(this.armorSystem.protection).length > 0) return;
    const regions: Record<string, ArmorProtection> = {};
    for (const region of standardHumanoidProtections((key) => game.i18n.localize(key))) regions[foundry.utils.randomID()] = region;
    await this.item.update({ "system.protection": regions });
  }
}

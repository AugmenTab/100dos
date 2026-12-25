import { DURATION_EVENTS, DURATION_KINDS, DURATION_UNITS, EFFECT_EXPIRATIONS, type EffectData, STACKING_RULES, authorDuration, authoredDuration, grantedStatuses, unusedFormula } from "../../items/effect.js";
import { STATUS_ICONS } from "../../status.js";
import { planGrantWrite } from "../../status-grants.js";
import { StatusSetDialog } from "./status-set-dialog.js";
import { AbstractItemSheet } from "./abstract-item-sheet.js";

export class EffectItemSheet extends AbstractItemSheet {
  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "item", "effect"],
    actions: {
      editGrantedStatuses: EffectItemSheet.prototype._onEditGrantedStatuses,
    },
  };

  protected override get _typeDetailsPartial(): string | null {
    return "systems/100dos/templates/items/effect-details-fields.hbs";
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const system = this.item.system as EffectData;
    return {
      ...await super._prepareContext(options),
      durationKinds: DURATION_KINDS,
      durationUnits: DURATION_UNITS,
      durationEvents: DURATION_EVENTS,
      effectExpirations: EFFECT_EXPIRATIONS,
      stackingRules: STACKING_RULES,
      // Blank is unknown, 0 is zero.
      durationAuthored: authoredDuration(system.duration),
      unusedFormula: unusedFormula(system.duration),
      durationRemaining: system.duration.remaining ?? "",
      owned: this.item.actor !== null,
      grantedStatuses: grantedStatuses(system).map((id) => ({ id, label: game.i18n.localize(`DOS100.status.${id}`), img: STATUS_ICONS[id] })),
    };
  }

  // The Duration field has no name: its text is a number or a formula,
  // stored apart and written together here (authorDuration). A number that
  // isn't a count is refused and what is stored shown again.
  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const input = this.element.querySelector<HTMLInputElement>("input[data-duration-authored]");
    input?.addEventListener("change", () => {
      if (!this.isEditable) return;
      const authored = authorDuration(input.value, (this.item.system as EffectData).duration);
      if (authored) {
        void this.item.update({ "system.duration.value": authored.value, "system.duration.formula": authored.formula });
        return;
      }
      ui.notifications?.warn(game.i18n.format("DOS100.effect.duration.invalid", { text: input.value.trim() }));
      void this.render();
    });
  }

  // The picker opens on the grants stored now; saving writes only if they
  // are still what it opened with (planGrantWrite).
  private async _onEditGrantedStatuses(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const item = this.item;
    const opened = [...((item.system as EffectData).statuses ?? [])];
    const chosen = await StatusSetDialog.prompt(grantedStatuses(item.system as EffectData));
    if (!chosen) return;
    const live = fromUuidSync<Item>(item.uuid);
    const plan = planGrantWrite(opened, live ? [...((live.system as EffectData).statuses ?? [])] : null, chosen);
    if (plan.ok) await live!.update({ "system.statuses": plan.statuses });
    else if (plan.reason !== "unchanged") ui.notifications?.warn(game.i18n.format(`DOS100.effect.statuses.errors.${plan.reason}`, { name: item.name }));
  }
}

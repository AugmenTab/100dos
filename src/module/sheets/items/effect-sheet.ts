import { DURATION_EVENTS, DURATION_KINDS, DURATION_UNITS, EFFECT_EXPIRATIONS, type EffectData, STACKING_RULES, grantedStatuses } from "../../items/effect.js";
import { type AnatomyLocation, locationChoiceValue, locationOptions, planLocationWrite, resolveEffectLocation } from "../../effect-location.js";
import { STATUS_ICONS, STATUS_IDS } from "../../status.js";
import { planGrantWrite } from "../../status-grants.js";
import { ChoiceSetDialog } from "./choice-set-dialog.js";
import { AbstractItemSheet } from "./abstract-item-sheet.js";

// Body Location choices for a Medical Effect, by the localized labels.
export function gameLocationText() {
  return {
    category: (type: string) => game.i18n.localize(`DOS100.damageResistance.categories.${type}`),
    repeated: (label: string, n: number) => game.i18n.format("DOS100.bodyState.repeated", { label, n: String(n) }),
    sided: (label: string, side: "left" | "right") => game.i18n.format(`DOS100.bodyState.sided.${side}`, { label }),
  };
}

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
      // A count is kept as written: blank is unknown, 0 is zero.
      durationValue: system.duration.value ?? "",
      durationRemaining: system.duration.remaining ?? "",
      owned: this.item.actor !== null,
      grantedStatuses: grantedStatuses(system).map((id) => ({ id, label: game.i18n.localize(`DOS100.status.${id}`), img: STATUS_ICONS[id] })),
      medicalLocation: this.locationContext(system),
    };
  }

  // The location select: None, Whole Body, then on an owned Effect every
  // location of its Actor's current anatomy, plus the stored link when it
  // names nothing there (shown unavailable, kept until reassigned). An
  // unowned Effect offers no specific location: it is bound on the copy.
  private locationContext(system: EffectData) {
    const actor = this.item.actor;
    const options = this.currentLocationOptions();
    const resolved = resolveEffectLocation(system.medical.location, options);
    const choices = [
      { value: "none", label: game.i18n.localize("DOS100.effect.medical.location.none") },
      { value: "wholeBody", label: game.i18n.localize("DOS100.effect.medical.location.wholeBody") },
      ...options.map((option) => ({ value: `location:${option.sourceItemId}:${option.locationId}`, label: option.label })),
    ];
    if (resolved.kind === "unavailable") {
      const name = resolved.locationId ?? "";
      choices.push({ value: locationChoiceValue(system.medical.location), label: game.i18n.format("DOS100.effect.medical.location.unavailable", { name }) });
    }
    return { value: locationChoiceValue(system.medical.location), choices, unavailable: resolved.kind === "unavailable", owned: actor !== null };
  }

  // Every location of the owning Actor's anatomy as it is now.
  private currentLocationOptions() {
    const actor = this.item.actor;
    const dr = actor?.type === "pc" ? ((actor.system as { dr?: Record<string, AnatomyLocation> }).dr ?? {}) : {};
    return locationOptions(dr, gameLocationText());
  }

  // The location select has no name: its one value is three fields,
  // written together here, checked against the link it showed and the
  // anatomy now (planLocationWrite). A refusal says why and shows what is
  // stored and available again.
  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const select = this.element.querySelector<HTMLSelectElement>("select[data-medical-location]");
    select?.addEventListener("change", () => {
      if (!this.isEditable) return;
      const plan = planLocationWrite(select.value, select.dataset.shown ?? "", (this.item.system as EffectData).medical.location, this.currentLocationOptions());
      if (plan.ok) {
        void this.item.update({ "system.medical.location": plan.location });
        return;
      }
      if (plan.reason === "stale") ui.notifications?.warn(game.i18n.format("DOS100.effect.medical.location.errors.stale", { name: this.item.name }));
      if (plan.reason === "unavailable") ui.notifications?.warn(game.i18n.localize("DOS100.effect.medical.location.errors.unavailable"));
      void this.render();
    });
  }

  // The picker opens on the grants stored now; saving writes only if they
  // are still what it opened with (planGrantWrite).
  private async _onEditGrantedStatuses(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    if (!this.isEditable) return;
    const item = this.item;
    const opened = [...((item.system as EffectData).statuses ?? [])];
    const current = new Set(grantedStatuses(item.system as EffectData));
    const choices = STATUS_IDS.map((id) => ({ value: id, label: `DOS100.status.${id}`, img: STATUS_ICONS[id], selected: current.has(id) }));
    const save = async (values: string[]) => {
      const live = fromUuidSync<Item>(item.uuid);
      const plan = planGrantWrite(opened, live ? [...((live.system as EffectData).statuses ?? [])] : null, values);
      if (plan.ok) return live!.update({ "system.statuses": plan.statuses });
      if (plan.reason !== "unchanged") ui.notifications?.warn(game.i18n.format(`DOS100.effect.statuses.errors.${plan.reason}`, { name: item.name }));
      return undefined;
    };
    await new ChoiceSetDialog(choices, save, { window: { title: "DOS100.effect.statuses.dialogTitle" } }).render(true);
  }
}

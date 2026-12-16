import { type Dos100Item } from "../../documents/item.js";
import { ACTION_TYPES, ATTACK_ACTION_TYPES, ATTACK_CHARACTERISTIC_DEFAULTS, ACTIVATION_TYPES, COST_HIDDEN_TYPES, DAMAGE_DICE, DAMAGE_TYPE_TAGS, DURATION_TYPES, DURATION_VALUE_TYPES, FIRING_ACTION_TYPES, HELD_TYPES, RANGE_TYPES, RANGE_VALUE_TYPES, SPECIAL_RULES, USAGE_PERIODS, availableRangeTypes, changeFiringType, isFiringTypeId, normalizeFiring, ordinaryOutcomeProbability, type ActionAttack, type ActionDamage, type ActionData, type ActionDurationType, type ActionOutcome, type ActionRangeType, type ActionSpecialRules, type ActionType, type Actions, type ActivationType, type DamageDie, type FiringMode, type FiringModes, type ItemRef, type OpposedTestOption, type SpecialRuleId, type SpecialRuleOverride, type WeaponRange } from "../../items/action.js";
import { type SkillData } from "../../items/skill.js";
import { authoredSpecialRuleText } from "../../items/special-rules.js";
import { CHARACTERISTIC_IDS } from "../../characteristic.js";
import { buildActionUpdates, buildOpposedTestRows, deleteOpposedTestOption, firingModeRows, inheritedRangeLabel, outcomeRows, rangeFormData, reorderOpposedTestOptions } from "./action-updates.js";
import { OverrideEditorDialog } from "./override-editor-dialog.js";
import { DamageTypeDialog } from "./damage-type-dialog.js";
import { OpposedTestDialog } from "./opposed-test-dialog.js";
import { SpecialRulesDialog, specialRulesUpdate } from "./special-rules-dialog.js";
import { attackIdentity } from "../../attack-identity.js";
import { type IdentityEditor, bindIdentityEditors, editedIdentities, identityEditor } from "../identity-editor.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;

// An attack's own identity sets (ActionAttack.materials / .properties).
const ATTACK_IDENTITY_FIELDS = [
  { field: "materials", label: "DOS100.identity.materials" },
  { field: "properties", label: "DOS100.identity.attackProperties" },
] as const;

export class ActionSheet extends HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  #item: Dos100Item;
  #actionId: string;
  #updateHookId: number | undefined;
  #tabPanelsScrollTop: number = 0;

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "action-sheet"],
    position: { width: 600, height: 480 },
    window: { resizable: true, title: "DOS100.item.actionSheet.title" },
    form: { submitOnChange: true },
    actions: {
      addActionEffectNote: ActionSheet.prototype._onAddActionEffectNote,
      deleteActionEffectNote: ActionSheet.prototype._onDeleteActionEffectNote,
      addActionFootnote: ActionSheet.prototype._onAddActionFootnote,
      deleteActionFootnote: ActionSheet.prototype._onDeleteActionFootnote,
      editDamageTypes: ActionSheet.prototype._onEditDamageTypes,
      editSpecialRules: ActionSheet.prototype._onEditSpecialRules,
      editImage: ActionSheet.prototype._onEditImage,
      addOpposedTest: ActionSheet.prototype._onAddOpposedTest,
      editOpposedTest: ActionSheet.prototype._onEditOpposedTest,
      deleteOpposedTest: ActionSheet.prototype._onDeleteOpposedTest,
      createOpposedTestEffect: ActionSheet.prototype._onCreateOpposedTestEffect,
      editOpposedTestEffect: ActionSheet.prototype._onEditOpposedTestEffect,
      deleteOpposedTestEffect: ActionSheet.prototype._onDeleteOpposedTestEffect,
      addFiringMode: ActionSheet.prototype._onAddFiringMode,
      deleteFiringMode: ActionSheet.prototype._onDeleteFiringMode,
      addOutcome: ActionSheet.prototype._onAddOutcome,
      editOutcome: ActionSheet.prototype._onEditOutcome,
      deleteOutcome: ActionSheet.prototype._onDeleteOutcome,
      addIdentity: ActionSheet.prototype._onEditAttackIdentities,
      removeIdentity: ActionSheet.prototype._onEditAttackIdentities,
      ownIdentities: ActionSheet.prototype._onEditAttackIdentities,
      inheritIdentities: ActionSheet.prototype._onEditAttackIdentities,
    },
  };

  static override TABS = {
    primary: {
      initial: "description",
      tabs: [
        { id: "description", label: "DOS100.item.actionSheet.tabs.description" },
        { id: "usage", label: "DOS100.item.actionSheet.tabs.usage" },
        { id: "action", label: "DOS100.item.actionSheet.tabs.action" },
        // TODO: Reintroduce the Action Miscellaneous tab post-MVP.
        // Planned features include optional Action sound effects and
        // measured-template configuration for area-of-effect placement.
      ],
    },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/items/action/action-shell.hbs", scrollable: [".dos100-action-tab-panels"] },
  };

  constructor(item: Dos100Item, actionId: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#item = item;
    this.#actionId = actionId;
  }

  get title(): string {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    return action?.name ?? game.i18n.localize("DOS100.item.actionSheet.title");
  }

  override async _prepareContext(options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    const activationTypes = Object.entries(ACTIVATION_TYPES).map(([value, label]) => ({
      value,
      label,
      selected: value === action.activation.type,
    }));
    const rangeType = action.range?.type ?? "none";
    const onWeapon = this.#item.type === "weapon";
    const rangeTypes = availableRangeTypes(onWeapon, action.type).map((value) => ({
      value,
      label: RANGE_TYPES[value],
      selected: value === rangeType,
    }));
    const inheritedRange = onWeapon
      ? inheritedRangeLabel(action.type, (this.#item.system as { range: WeaponRange }).range, (key) => game.i18n.localize(key))
      : null;
    const durationType = action.duration?.type ?? "na";
    const durationTypes = Object.entries(DURATION_TYPES).map(([value, label]) => ({
      value,
      label,
      selected: value === durationType,
    }));
    const usagePeriods = Object.entries(USAGE_PERIODS).map(([value, label]) => ({
      value,
      label,
      selected: value === action.uses?.per,
    }));
    const actionTypes = Object.entries(ACTION_TYPES).map(([value, label]) => ({
      value,
      label,
      selected: value === (action.type ?? "other"),
    }));
    const parentPoolUnlimited = system.actions.uses.per === "unlimited";

    const attackData: ActionAttack = {
      name: action.attack?.name ?? "",
      held: action.attack?.held ?? "default",
      characteristic: action.attack?.characteristic ?? (ATTACK_CHARACTERISTIC_DEFAULTS[action.type as ActionType] ?? "wfm"),
      bonus: action.attack?.bonus ?? "",
      critical: {
        success: action.attack?.critical?.success ?? 1,
        failure: action.attack?.critical?.failure ?? 100,
      },
    };
    const heldTypes = Object.entries(HELD_TYPES).map(([value, label]) => ({
      value,
      label,
      selected: value === attackData.held,
    }));
    const characteristicTypes = CHARACTERISTIC_IDS.map((id) => ({
      value: id,
      label: `DOS100.characteristic.${id}.full`,
      selected: id === attackData.characteristic,
    }));

    const damageData: ActionDamage = {
      dice: {
        count: action.damage?.dice?.count ?? "0",
        die: action.damage?.dice?.die ?? "d10",
      },
      base: action.damage?.base ?? "",
      pierce: action.damage?.pierce ?? "",
      types: action.damage?.types ?? ["universal"],
      specialDamageBonus: action.damage?.specialDamageBonus ?? "",
    };
    const diceTypes = (Object.entries(DAMAGE_DICE) as [DamageDie, string][]).map(([value, label]) => ({
      value,
      label,
      selected: value === damageData.dice.die,
    }));
    const damageTypeLabel = damageData.types.map(t => DAMAGE_TYPE_TAGS[t]).join(" ");

    const opposedTestRows = buildOpposedTestRows(
      action.opposedTest?.options ?? [],
      (key: string) => game.i18n.localize(key),
    );
    const targetFailureEffect = action.opposedTest?.targetFailureEffect ?? null;

    const specialRulesMap: ActionSpecialRules = action.specialRules ?? {};
    const specialRulePills = (Object.entries(specialRulesMap) as [SpecialRuleId, SpecialRuleOverride][]).map(([id, override]) => {
      const displayName = game.i18n.localize(SPECIAL_RULES[id]?.name ?? id);
      // The shared reading (special-rules.ts), a long formula shortened
      // with the whole of it in the tooltip.
      const formula = "formula" in override ? override.formula ?? "" : "";
      const label = authoredSpecialRuleText((key, data) => game.i18n.format(key, data), displayName, override, (f) => (f.length > 12 ? `${f.slice(0, 12)}…` : f));
      return { label, variant: override.mode === "disabled" ? "destructive" : "neutral", tooltip: formula.length > 12 ? formula : null };
    });

    const canCreateEffect = opposedTestRows.length > 0 && targetFailureEffect === null;

    return {
      ...await super._prepareContext(options),
      sheetId: this.id,
      tabs: { primary: this._prepareTabs("primary") },
      action,
      activationTypes,
      rangeTypes,
      rangeData: rangeFormData(action.range),
      inheritedRange,
      firingModes: firingModeRows(action.attack?.firingModes),
      outcomes: outcomeRows(action.outcomes, (key) => game.i18n.localize(key)),
      durationTypes,
      actionTypes,
      usagePeriods,
      parentPoolUnlimited,
      attackData,
      heldTypes,
      characteristicTypes,
      damageData,
      diceTypes,
      damageTypeLabel,
      specialRulePills,
      opposedTestRows,
      targetFailureEffect,
      canCreateEffect,
      identityEditors: this.#identityEditors(action),
    };
  }

  // The attack's own Materials and Attack Properties, or what it inherits
  // (attack-identity.ts) until it authors them.
  #identityEditors(action: ActionData): IdentityEditor[] {
    const localize = (key: string) => game.i18n.localize(key);
    const weapon = this.#item.type === "weapon" ? (this.#item.system as { materials: string[]; attackProperties: string[]; ammunition: { type: string } }) : null;
    const inheritedFrom = attackIdentity({
      action: { type: action.type },
      weapon: weapon ? { materials: weapon.materials, attackProperties: weapon.attackProperties, feedsAmmunition: weapon.ammunition.type !== "none" } : null,
      fired: null,
    });
    const firesRounds = weapon !== null && action.type === "rangedAttack" && weapon.ammunition.type !== "none";
    const inheritedText = (values: string[]) =>
      firesRounds ? localize("DOS100.identity.fromAmmunition")
      : values.length > 0 ? game.i18n.format("DOS100.identity.inherited", { values: values.join(", ") })
      : localize("DOS100.identity.noneInherited");
    return ATTACK_IDENTITY_FIELDS.map(({ field, label }) => {
      const own = action.attack?.[field];
      return identityEditor(field, localize(label), own ?? [], {
        inheritable: true,
        own: own != null,
        inheritedText: inheritedText(field === "materials" ? inheritedFrom.materials : inheritedFrom.properties),
      });
    });
  }

  // Adds or removes one of the attack's own identities, starts authoring
  // them (from none), or returns to inheriting.
  protected async _onEditAttackIdentities(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const field = target.dataset.identityField as (typeof ATTACK_IDENTITY_FIELDS)[number]["field"] | undefined;
    if (!field || !ATTACK_IDENTITY_FIELDS.some((f) => f.field === field)) return;
    const path = `system.actions.items.${this.#actionId}.attack.${field}`;
    let next: string[] | null;
    switch (target.dataset.action) {
      case "ownIdentities":
        next = [];
        break;
      case "inheritIdentities":
        next = null;
        break;
      default: {
        next = editedIdentities(this.element, target, this.#action.attack?.[field] ?? []);
        if (next === null) return;
      }
    }
    // An Action never given an attack gets a whole one, as the sheet shows
    // it, rather than an attack of this one field.
    const action = this.#action;
    const update = action.attack
      ? { [path]: next }
      : {
          [`system.actions.items.${this.#actionId}.attack`]: {
            name: "",
            held: "default",
            characteristic: ATTACK_CHARACTERISTIC_DEFAULTS[action.type] ?? "wfm",
            bonus: "",
            critical: { success: 1, failure: 100 },
            [field]: next,
          },
        };
    await this.#write(update);
    await this.render();
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    bindIdentityEditors(this.element);

    const savedScrollTop = this.#tabPanelsScrollTop;
    requestAnimationFrame(() => {
      const panels = this.element?.querySelector<HTMLElement>(".dos100-action-tab-panels");
      if (panels !== null && panels !== undefined) panels.scrollTop = savedScrollTop;
    });

    if (this.#updateHookId !== undefined) Hooks.off("updateItem", this.#updateHookId);
    this.#updateHookId = Hooks.on("updateItem", (doc: unknown, _changes: unknown, options: unknown) => {
      if ((doc as { id: string }).id !== this.#item.id) return;
      if ((options as { render?: boolean }).render === false) return;
      this.#tabPanelsScrollTop = this.element?.querySelector<HTMLElement>(".dos100-action-tab-panels")?.scrollTop ?? 0;
      void this.render(true);
    });

    const activationSelect = this.element.querySelector<HTMLSelectElement>('[name="activation.type"]');
    const costInput = this.element.querySelector<HTMLInputElement>('[name="activation.cost"]');

    const syncCostInput = (type: string): void => {
      if (costInput === null) return;
      const hide = COST_HIDDEN_TYPES.has(type as ActivationType);
      costInput.hidden = hide;
      costInput.disabled = hide;
    };

    if (activationSelect !== null) {
      syncCostInput(activationSelect.value);
      activationSelect.addEventListener("change", () => syncCostInput(activationSelect.value));
    }

    // Each range variant shows only its own fields.
    const rangeSelect = this.element.querySelector<HTMLSelectElement>('[name="range.type"]');
    const syncRangeFields = (type: string): void => {
      const visible = new Set<string>(
        RANGE_VALUE_TYPES.has(type as ActionRangeType) ? ["value"] : type === "melee" ? ["reach"] : type === "optimal" ? ["optimal"] : type === "weapon" ? ["weapon"] : [],
      );
      for (const el of Array.from(this.element.querySelectorAll<HTMLElement>("[data-range-field]"))) {
        const show = visible.has(el.dataset.rangeField ?? "");
        el.hidden = !show;
        for (const input of [el, ...Array.from(el.querySelectorAll<HTMLElement>("input"))]) {
          if (input instanceof HTMLInputElement) input.disabled = !show;
        }
      }
    };
    if (rangeSelect !== null) {
      syncRangeFields(rangeSelect.value);
      rangeSelect.addEventListener("change", () => syncRangeFields(rangeSelect.value));
    }

    this.#bindFiringModes();
    this.#bindOutcomes();

    const durationSelect = this.element.querySelector<HTMLSelectElement>('[name="duration.type"]');
    const durationValue = this.element.querySelector<HTMLInputElement>('[name="duration.value"]');

    const syncDurationValue = (type: string): void => {
      if (durationValue === null) return;
      const hide = !DURATION_VALUE_TYPES.has(type as ActionDurationType);
      durationValue.hidden = hide;
      durationValue.disabled = hide;
    };

    if (durationSelect !== null) {
      syncDurationValue(durationSelect.value);
      durationSelect.addEventListener("change", () => syncDurationValue(durationSelect.value));
    }

    const itemCostFormula = this.element.querySelector<HTMLInputElement>('[name="uses.itemCost.formula"]');
    const itemCostPerAttack = this.element.querySelector<HTMLInputElement>('[name="uses.itemCost.perAttack"]');

    const syncItemCost = (unlimited: boolean): void => {
      for (const el of [itemCostFormula, itemCostPerAttack]) {
        if (el === null) continue;
        el.hidden = unlimited;
        el.disabled = unlimited;
      }
    };

    const parentPoolUnlimited = (context["parentPoolUnlimited"] as boolean) === true;
    syncItemCost(parentPoolUnlimited);

    const usesSelect = this.element.querySelector<HTMLSelectElement>('[name="uses.per"]');
    const usesCurrent = this.element.querySelector<HTMLInputElement>('[name="uses.value"]');
    const usesMax = this.element.querySelector<HTMLElement>('.dos100-uses-max');

    const syncActionUses = (per: string): void => {
      const unlimited = per === "unlimited";
      if (usesCurrent !== null) { usesCurrent.hidden = unlimited; usesCurrent.disabled = unlimited; }
      if (usesMax !== null) usesMax.hidden = unlimited;
    };

    if (usesSelect !== null) {
      syncActionUses(usesSelect.value);
      usesSelect.addEventListener("change", () => syncActionUses(usesSelect.value));
    }

    const actionTypeSelect = this.element.querySelector<HTMLSelectElement>('[name="type"]');
    const attackSection = this.element.querySelector<HTMLFieldSetElement>('fieldset.dos100-attack-section');

    const firingSection = this.element.querySelector<HTMLElement>("[data-firing-modes]");
    const outcomesSection = this.element.querySelector<HTMLElement>("[data-outcomes]");
    const syncAttackSection = (type: string): void => {
      const show = ATTACK_ACTION_TYPES.has(type as ActionType);
      if (attackSection !== null) {
        attackSection.hidden = !show;
        attackSection.disabled = !show;
      }
      if (firingSection !== null) firingSection.hidden = !FIRING_ACTION_TYPES.has(type as ActionType);
      if (outcomesSection !== null) outcomesSection.hidden = !show;
    };

    const syncDamageSection = (type: string): void => {
      const isHealing = type === "healing";
      for (const el of Array.from(this.element.querySelectorAll<HTMLElement>('[data-damage-label][data-healing-label]'))) {
        el.textContent = isHealing ? (el.dataset.healingLabel ?? "") : (el.dataset.damageLabel ?? "");
      }
      for (const row of Array.from(this.element.querySelectorAll<HTMLElement>('.dos100-pierce-row, .dos100-damage-type-row'))) {
        row.hidden = isHealing;
        for (const input of Array.from(row.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))) {
          input.disabled = isHealing;
        }
      }
    };

    const specialRulesSection = this.element.querySelector<HTMLElement>(".dos100-special-rules-section");
    const syncSpecialRulesSection = (type: string): void => {
      if (specialRulesSection === null) return;
      specialRulesSection.hidden = type === "healing";
    };

    if (actionTypeSelect !== null) {
      syncAttackSection(actionTypeSelect.value);
      syncDamageSection(actionTypeSelect.value);
      syncSpecialRulesSection(actionTypeSelect.value);
      const characteristicSelect = this.element.querySelector<HTMLSelectElement>('[name="attack.characteristic"]');
      actionTypeSelect.addEventListener("change", () => {
        syncAttackSection(actionTypeSelect.value);
        // Choosing an Attack type selects its usual characteristic; the
        // form submits after this listener, so the choice is saved with it.
        const defaultCharacteristic = ATTACK_CHARACTERISTIC_DEFAULTS[actionTypeSelect.value as ActionType];
        if (characteristicSelect !== null && defaultCharacteristic !== undefined) characteristicSelect.value = defaultCharacteristic;
        syncDamageSection(actionTypeSelect.value);
        syncSpecialRulesSection(actionTypeSelect.value);
      });
    }

    let dragIndex: number | null = null;
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>(".dos100-opposed-tests-body tr[data-index]"))) {
      row.addEventListener("dragstart", () => { dragIndex = Number(row.dataset.index); });
      row.addEventListener("dragover", (e) => e.preventDefault());
      row.addEventListener("drop", () => {
        const targetIndex = Number(row.dataset.index);
        if (dragIndex === null || dragIndex === targetIndex) { dragIndex = null; return; }
        const system = this.#item.system as { actions: Actions };
        const reordered = reorderOpposedTestOptions(
          system.actions.items[this.#actionId].opposedTest?.options ?? [],
          dragIndex,
          targetIndex,
        );
        dragIndex = null;
        this.#saveScrollTop();
        void this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.options`]: reordered }).then(() => this.render());
      });
    }

    const updateSlider = (slider: HTMLInputElement): void => {
      const value = Number(slider.value);
      const min = Number(slider.min);
      const max = Number(slider.max);
      const pct = ((value - min) / (max - min)) * 100;
      slider.style.setProperty("--dos100-fill-pct", `${pct}%`);
      const group = slider.closest(".dos100-slider-group");
      const output = group?.querySelector<HTMLOutputElement>("output");
      if (output !== null && output !== undefined) output.value = String(value);
    };

    for (const slider of Array.from(this.element.querySelectorAll<HTMLInputElement>("input.dos100-slider"))) {
      updateSlider(slider);
      slider.addEventListener("input", () => updateSlider(slider));
    }

    const dd = new foundry.applications.ux.DragDrop.implementation({
      dropSelector: null,
      permissions: { drop: () => true },
      callbacks: { drop: (e: DragEvent) => { void this._onDrop(e); } },
    });
    dd.bind(this.element);

    const dropZone = this.element.querySelector<HTMLElement>("[data-drop-zone='targetFailureEffect']");
    if (dropZone !== null) {
      dropZone.addEventListener("dragenter", (e) => { e.preventDefault(); dropZone.classList.add("drop-target"); });
      dropZone.addEventListener("dragover", (e) => { e.preventDefault(); });
      dropZone.addEventListener("dragleave", (e) => {
        if (!dropZone.contains(e.relatedTarget as Node)) dropZone.classList.remove("drop-target");
      });
      dropZone.addEventListener("drop", () => { dropZone.classList.remove("drop-target"); });
    }

    const actionForm = this.element.querySelector<HTMLFormElement>("form");
    if (actionForm !== null) {
      actionForm.addEventListener("change", async (event: Event) => {
        const fd = new foundry.applications.ux.FormDataExtended(actionForm);
        await this._onSubmitForm(event, actionForm, fd);
      });
    }
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    if (this.#updateHookId !== undefined) Hooks.off("updateItem", this.#updateHookId);
    this.#refreshDependents();
    return super.close(options);
  }

  override _onDrop(event: DragEvent): void | Promise<void> {
    return (async () => {
      const raw = event.dataTransfer?.getData("text/plain");
      if (!raw) return;
      let dropData: { type?: string; uuid?: string };
      try { dropData = JSON.parse(raw) as { type?: string; uuid?: string }; } catch { return; }
      if (dropData.type !== "Item" || dropData.uuid === undefined) return;
      const dropped = await fromUuid<Item>(dropData.uuid);
      if (dropped === null) return;
      if (dropped.type === "skill") {
        await this.#onDropSkill(dropped);
      } else if (dropped.type === "effect") {
        await this.#onDropEffect(dropped);
      }
    })();
  }

  async #onDropSkill(dropped: Item): Promise<void> {
    if (this.element.querySelector('[data-tab="action"].active') === null) return;
    const sys = dropped.system as SkillData;
    if (!sys.identifier) {
      ui.notifications?.warn(game.i18n.localize("DOS100.actorSkill.notification.noIdentifier"));
      return;
    }
    const system = this.#item.system as { actions: Actions };
    const options = system.actions.items[this.#actionId].opposedTest?.options ?? [];
    if (options.some(o => o.type === "skill" && o.identifier === sys.identifier)) {
      ui.notifications?.warn(
        game.i18n.format("DOS100.action.opposedTest.notification.duplicateSkill", { identifier: sys.identifier }),
      );
      return;
    }
    const newOption: OpposedTestOption = {
      type: "skill",
      name: dropped.name ?? "",
      identifier: sys.identifier,
      characteristics: [...sys.characteristics],
    };
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.options`]: [...options, newOption] });
    await this.render();
  }

  async #onDropEffect(dropped: Item): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    if ((action.opposedTest?.options ?? []).length === 0) return;
    const ref: ItemRef = { uuid: dropped.uuid, name: dropped.name, img: dropped.img };
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.targetFailureEffect`]: ref });
    await this.render();
  }

  protected async _onAddActionEffectNote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.effectNotes ?? [];
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.effectNotes`]: [...notes, ""] });
    await this.render();
  }

  protected async _onDeleteActionEffectNote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.effectNotes ?? [];
    const index = Number(target.dataset.identifier);
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.effectNotes`]: notes.filter((_: string, i: number) => i !== index) });
    await this.render();
  }

  protected async _onAddActionFootnote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.footnotes ?? [];
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.footnotes`]: [...notes, ""] });
    await this.render();
  }

  protected async _onDeleteActionFootnote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.footnotes ?? [];
    const index = Number(target.dataset.identifier);
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.footnotes`]: notes.filter((_: string, i: number) => i !== index) });
    await this.render();
  }

  protected _onEditImage(_event: PointerEvent, target: HTMLElement): void {
    const current = (target as HTMLImageElement).src;
    const fp = new FilePicker({
      type: "image",
      current,
      callback: (path: string) => {
        this.#saveScrollTop();
        void this.#write({ [`system.actions.items.${this.#actionId}.img`]: path }).then(() => this.render());
      },
    });
    void fp.browse();
  }

  protected async _onEditDamageTypes(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    const currentTypes = action.damage?.types ?? ["universal"];
    const dialog = new DamageTypeDialog(this.#item, this.#actionId, currentTypes);
    await dialog.render(true);
  }

  protected async _onEditSpecialRules(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    const current: ActionSpecialRules = { ...(action.specialRules ?? {}) };
    const result = await SpecialRulesDialog.prompt(current);
    if (result === null) return;
    await this.#item.update(specialRulesUpdate(`system.actions.items.${this.#actionId}.specialRules`, result));
  }

  protected async _onAddOpposedTest(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const dialog = new OpposedTestDialog(this.#item, this.#actionId, null, null);
    await dialog.render(true);
  }

  protected async _onEditOpposedTest(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const index = Number(target.dataset.index);
    const system = this.#item.system as { actions: Actions };
    const option = (system.actions.items[this.#actionId].opposedTest?.options ?? [])[index];
    if (option === undefined) return;
    const dialog = new OpposedTestDialog(this.#item, this.#actionId, index, option);
    await dialog.render(true);
  }

  protected async _onDeleteOpposedTest(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const index = Number(target.dataset.index);
    const system = this.#item.system as { actions: Actions };
    const updated = deleteOpposedTestOption(
      system.actions.items[this.#actionId].opposedTest?.options ?? [],
      index,
    );
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.options`]: updated });
    await this.render();
  }

  protected async _onCreateOpposedTestEffect(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    if (this.#item.actor === null) return;
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    const [created] = await this.#item.actor.createEmbeddedDocuments("Item", [{
      name: `${action.name} — Target Effect`,
      type: "effect",
      system: { deleteOnExpire: true },
    }]);
    if (created === undefined) return;
    const ref: ItemRef = { uuid: created.uuid, name: created.name, img: created.img };
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.targetFailureEffect`]: ref });
    await this.render();
    created.sheet?.render(true);
  }

  protected async _onEditOpposedTestEffect(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const ref = system.actions.items[this.#actionId].opposedTest?.targetFailureEffect;
    if (ref === null || ref === undefined) return;
    const item = await fromUuid<Item>(ref.uuid);
    if (item === null) return;
    item.sheet?.render(true);
  }

  protected async _onDeleteOpposedTestEffect(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.targetFailureEffect`]: null });
    await this.render();
  }

  protected async _onSubmitForm(
    _event: Event,
    _form: HTMLFormElement,
    formData: { object: Record<string, unknown> },
  ): Promise<void> {
    const typeBefore = this.#action.type;
    await this.#write(
      buildActionUpdates(this.#actionId, formData.object, {
        onWeapon: this.#item.type === "weapon",
        replace: (value) => foundry.data.operators.ForcedReplacement.create(value),
      }),
    );
    // Field edits don't re-render (focus stays where the user is typing),
    // but the Action type decides which sections, range options and
    // inherited range the sheet shows, so a type change must.
    if (this.#action.type !== typeBefore) {
      this.#saveScrollTop();
      await this.render();
    }
  }

  get #action(): ActionData {
    return (this.#item.system as { actions: Actions }).actions.items[this.#actionId]!;
  }

  // ── Firing modes ───────────────────────────────────────────────────────

  async #writeFiringModes(modes: FiringModes): Promise<void> {
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.attack.firingModes`]: modes });
    await this.render();
  }

  #bindFiringModes(): void {
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("tr[data-firing-mode]"))) {
      const id = row.dataset.firingMode;
      const edit = (fn: (mode: FiringMode) => FiringMode) => (event: Event): void => {
        // These rows aren't form fields: keep the form's own submit out.
        event.stopPropagation();
        const modes = (this.#action.attack?.firingModes ?? []).map((mode) => (mode.id === id ? fn(mode) : mode));
        void this.#writeFiringModes(modes);
      };
      const type = row.querySelector<HTMLSelectElement>("select[data-firing-type]");
      type?.addEventListener("change", edit((mode) => (isFiringTypeId(type.value) ? changeFiringType(mode, type.value) : mode)));
      const parameter = row.querySelector<HTMLInputElement>("input[data-firing-parameter]");
      parameter?.addEventListener("change", edit((mode) => ({ ...mode, firing: normalizeFiring(mode.firing.type, parameter.value.trim()) })));
      const charged = row.querySelector<HTMLInputElement>("input[data-firing-charged]");
      charged?.addEventListener("change", edit((mode) => ({ ...mode, charge: charged.checked ? "1" : null })));
      const charge = row.querySelector<HTMLInputElement>("input[data-firing-charge]");
      charge?.addEventListener("change", edit((mode) => ({ ...mode, charge: charge.value.trim() })));
    }
  }

  protected async _onAddFiringMode(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const modes = this.#action.attack?.firingModes ?? [];
    await this.#writeFiringModes([...modes, { id: foundry.utils.randomID(), firing: normalizeFiring("semiAutomatic", "1"), charge: null }]);
  }

  protected async _onDeleteFiringMode(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.identifier;
    await this.#writeFiringModes((this.#action.attack?.firingModes ?? []).filter((mode) => mode.id !== id));
  }

  // ── Probabilistic outcomes ─────────────────────────────────────────────

  async #writeOutcomes(outcomes: ActionOutcome[]): Promise<boolean> {
    // Rejected here with an explanation rather than by schema validation
    // with a stack trace.
    if (ordinaryOutcomeProbability(outcomes) < 0) {
      ui.notifications?.warn(game.i18n.localize("DOS100.action.outcomes.overCommitted"));
      this.#saveScrollTop();
      await this.render();
      return false;
    }
    this.#saveScrollTop();
    await this.#write({ [`system.actions.items.${this.#actionId}.outcomes`]: outcomes });
    await this.render();
    return true;
  }

  #bindOutcomes(): void {
    for (const row of Array.from(this.element.querySelectorAll<HTMLElement>("tr[data-outcome]"))) {
      const id = row.dataset.outcome;
      const edit = (fn: (outcome: ActionOutcome) => ActionOutcome) => (event: Event): void => {
        event.stopPropagation();
        void this.#writeOutcomes((this.#action.outcomes ?? []).map((outcome) => (outcome.id === id ? fn(outcome) : outcome)));
      };
      const label = row.querySelector<HTMLInputElement>("input[data-outcome-label]");
      label?.addEventListener("change", edit((outcome) => ({ ...outcome, label: label.value.trim() || outcome.label })));
      const probability = row.querySelector<HTMLInputElement>("input[data-outcome-probability]");
      // A chance over 100 reaches #writeOutcomes, whose total check
      // explains the refusal; anything not above 0 is refused here.
      probability?.addEventListener("change", (event) => {
        const value = Number(probability.value);
        if (!Number.isFinite(value) || value <= 0) {
          event.stopPropagation();
          ui.notifications?.warn(game.i18n.localize("DOS100.action.outcomes.chanceNotPositive"));
          this.#saveScrollTop();
          void this.render();
          return;
        }
        edit((outcome) => ({ ...outcome, probability: value }))(event);
      });
    }
  }

  protected async _onAddOutcome(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const outcomes = this.#action.outcomes ?? [];
    const remaining = ordinaryOutcomeProbability(outcomes);
    if (remaining <= 0) {
      ui.notifications?.warn(game.i18n.localize("DOS100.action.outcomes.overCommitted"));
      return;
    }
    await this.#writeOutcomes([
      ...outcomes,
      { id: foundry.utils.randomID(), label: game.i18n.localize("DOS100.action.outcomes.new"), probability: Math.min(25, remaining), overrides: {} },
    ]);
  }

  protected async _onEditOutcome(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.identifier;
    const outcome = (this.#action.outcomes ?? []).find((o) => o.id === id);
    if (!outcome) return;
    const result = await OverrideEditorDialog.prompt(outcome.overrides, "damage");
    if (result === null) return;
    await this.#writeOutcomes((this.#action.outcomes ?? []).map((o) => (o.id === id ? { ...o, overrides: result } : o)));
  }

  protected async _onDeleteOutcome(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = target.dataset.identifier;
    await this.#writeOutcomes((this.#action.outcomes ?? []).filter((o) => o.id !== id));
  }

  // Every edit this editor makes is written without Foundry's own render,
  // so the editor keeps the user's focus and scroll; it re-renders itself
  // only where its sections change. The views that project the Action (the
  // owning Item's sheet, and its Actor's sheet: Combat's Attack rows,
  // pinned quick use) refresh here instead, keeping their own view state.
  async #write(update: Record<string, unknown>): Promise<void> {
    await this.#item.update(update, { render: false });
    this.#refreshDependents();
  }

  // Without force, render() leaves a closed sheet closed.
  #refreshDependents(): void {
    void this.#item.sheet?.render();
    void this.#item.actor?.sheet?.render();
  }

  #saveScrollTop(): void {
    this.#tabPanelsScrollTop = this.element?.querySelector<HTMLElement>(".dos100-action-tab-panels")?.scrollTop ?? 0;
  }
}

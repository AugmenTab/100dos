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
import { type IdentitySummary, identitySummary, sameStoredSet } from "../identity-editor.js";
import { IdentitySetDialog } from "../identity-set-dialog.js";

const { HandlebarsApplicationMixin } = foundry.applications.api;

// An attack's own identity sets (ActionAttack.materials / .properties).
const ATTACK_IDENTITY_FIELDS = [
  { field: "materials", label: "DOS100.identity.materials" },
  { field: "properties", label: "DOS100.identity.attackProperties" },
] as const;

export class ActionSheet extends HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  #item: Dos100Item;
  #actionId: string;
  // The document hooks this editor follows while open, by hook name.
  #hooks: [string, number][] = [];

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
      editIdentities: ActionSheet.prototype._onEditAttackIdentities,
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
      identitySummaries: this.#identitySummaries(action),
    };
  }

  // The attack's own Materials and Attack Properties, or what it inherits
  // (attack-identity.ts) until it authors them.
  #identitySummaries(action: ActionData): IdentitySummary[] {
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
      return identitySummary(field, localize(label), own ?? [], {
        inheritable: true,
        own: own != null,
        inheritedText: inheritedText(field === "materials" ? inheritedFrom.materials : inheritedFrom.properties),
      });
    });
  }

  // Edits one of the attack's identity sets in its dialog: its own set
  // (Save writes it once, normalized; an empty one is explicitly none), or
  // Inherit (null). Opening and cancelling write nothing, so an inherited
  // set stays inherited; a set changed meanwhile isn't overwritten.
  protected async _onEditAttackIdentities(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const field = target.dataset.identityField as (typeof ATTACK_IDENTITY_FIELDS)[number]["field"] | undefined;
    const spec = ATTACK_IDENTITY_FIELDS.find((f) => f.field === field);
    if (!field || !spec) return;
    const summary = this.#identitySummaries(this.#action).find((s) => s.field === field);
    if (!summary) return;
    const opened = this.#action.attack?.[field];
    const next = await IdentitySetDialog.prompt(summary);
    if (next === undefined) return;
    // Revalidated against the live Item once the dialog returns: the Item
    // or the Action may have been deleted, or the Action changed to a type
    // with no attack, from another window or client. Then the draft is
    // discarded: nothing is written and nothing is recreated.
    const action = this.#liveAction();
    const name = game.i18n.localize(spec.label);
    if (!action || !ATTACK_ACTION_TYPES.has(action.type)) {
      ui.notifications?.warn(game.i18n.format("DOS100.identity.gone", { name }));
      return;
    }
    if (!sameStoredSet(opened, action.attack?.[field])) {
      ui.notifications?.warn(game.i18n.format("DOS100.identity.changed", { name }));
      return;
    }
    if (sameStoredSet(opened, next)) return;
    const path = `system.actions.items.${this.#actionId}.attack.${field}`;
    // An Action never given an attack gets a whole one, as the sheet shows
    // it, rather than an attack of this one field.
    const update = action.attack
      ? { [path]: next }
      : {
          [`system.actions.items.${this.#actionId}.attack`]: {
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

  // Shows only the fields and sections the current choices use (activation
  // cost, range variant, duration value, uses, the Attack, Firing Modes,
  // Outcomes, healing's labels, Special Rules), reading the choices from
  // the given content.
  #syncFields(root: HTMLElement): void {
    const value = (name: string) => root.querySelector<HTMLSelectElement>(`[name="${name}"]`)?.value;
    const show = (el: HTMLElement | null, visible: boolean, disable = true): void => {
      if (el === null) return;
      el.hidden = !visible;
      if (disable && (el instanceof HTMLInputElement || el instanceof HTMLFieldSetElement)) el.disabled = !visible;
    };

    const activation = value("activation.type");
    if (activation !== undefined) show(root.querySelector<HTMLInputElement>('[name="activation.cost"]'), !COST_HIDDEN_TYPES.has(activation as ActivationType));

    // Each range variant shows only its own fields.
    const range = value("range.type");
    if (range !== undefined) {
      const visible = new Set<string>(
        RANGE_VALUE_TYPES.has(range as ActionRangeType) ? ["value"] : range === "melee" ? ["reach"] : range === "optimal" ? ["optimal"] : range === "weapon" ? ["weapon"] : [],
      );
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-range-field]"))) {
        const shown = visible.has(el.dataset.rangeField ?? "");
        el.hidden = !shown;
        for (const input of [el, ...Array.from(el.querySelectorAll<HTMLElement>("input"))]) {
          if (input instanceof HTMLInputElement) input.disabled = !shown;
        }
      }
    }

    const duration = value("duration.type");
    if (duration !== undefined) show(root.querySelector<HTMLInputElement>('[name="duration.value"]'), DURATION_VALUE_TYPES.has(duration as ActionDurationType));

    const poolUnlimited = (this.#item.system as { actions: Actions }).actions.uses.per === "unlimited";
    for (const name of ["uses.itemCost.formula", "uses.itemCost.perAttack"]) show(root.querySelector<HTMLInputElement>(`[name="${name}"]`), !poolUnlimited);

    const per = value("uses.per");
    if (per !== undefined) {
      show(root.querySelector<HTMLInputElement>('[name="uses.value"]'), per !== "unlimited");
      show(root.querySelector<HTMLElement>(".dos100-uses-max"), per !== "unlimited", false);
    }

    const type = value("type");
    if (type === undefined) return;
    const attack = ATTACK_ACTION_TYPES.has(type as ActionType);
    show(root.querySelector<HTMLFieldSetElement>("fieldset.dos100-attack-section"), attack);
    show(root.querySelector<HTMLElement>("[data-firing-modes]"), FIRING_ACTION_TYPES.has(type as ActionType), false);
    show(root.querySelector<HTMLElement>("[data-outcomes]"), attack, false);
    const healing = type === "healing";
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-damage-label][data-healing-label]"))) {
      el.textContent = healing ? (el.dataset.healingLabel ?? "") : (el.dataset.damageLabel ?? "");
    }
    for (const row of Array.from(root.querySelectorAll<HTMLElement>(".dos100-pierce-row, .dos100-damage-type-row"))) {
      row.hidden = healing;
      for (const input of Array.from(row.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select"))) input.disabled = healing;
    }
    show(root.querySelector<HTMLElement>(".dos100-special-rules-section"), !healing, false);
  }

  // A render's new content takes its final shape before Foundry reads the
  // prior view and restores it into the new one: fields hidden after the
  // restore would shift the content under a restored position.
  override _preSyncPartState(partId: string, newElement: HTMLElement, priorElement: HTMLElement, state: Record<string, unknown>): void {
    this.#syncFields(newElement);
    super._preSyncPartState(partId, newElement, priorElement, state);
  }

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    // The view is kept by Foundry's own part sync: every render, whoever
    // asks for it (an edit here, a dialog's save, another client's update),
    // reads the panels' scroll just before the content is replaced and
    // restores it to the new panels (PARTS.form.scrollable), clamped by the
    // browser when the content got shorter. No position is cached here: a
    // cached one can only be older than the view it would overwrite.
    this.#unhook();
    this.#hooks.push(["updateItem", Hooks.on("updateItem", (doc: unknown, _changes: unknown, options: unknown) => {
      if ((doc as { id: string }).id !== this.#item.id) return;
      if ((options as { render?: boolean }).render === false) return;
      void this.render(true);
    })]);
    // Deleting the Item, or the Actor holding it, renders nothing here, so
    // the editor closes itself rather than stay open on a deleted Action.
    for (const hook of ["deleteItem", "deleteActor"]) {
      this.#hooks.push([hook, Hooks.on(hook, () => {
        if (this.#liveAction() === null) void this.close();
      })]);
    }

    // Already applied to this render's content before its view was
    // restored (_preSyncPartState); here for the first render, which has
    // no prior view, and again whenever a choice changes.
    this.#syncFields(this.element);
    for (const name of ["activation.type", "range.type", "duration.type", "uses.per"]) {
      this.element.querySelector<HTMLSelectElement>(`[name="${name}"]`)?.addEventListener("change", () => this.#syncFields(this.element));
    }
    const actionTypeSelect = this.element.querySelector<HTMLSelectElement>('[name="type"]');
    const characteristicSelect = this.element.querySelector<HTMLSelectElement>('[name="attack.characteristic"]');
    actionTypeSelect?.addEventListener("change", () => {
      // Choosing an Attack type selects its usual characteristic; the
      // form submits after this listener, so the choice is saved with it.
      const defaultCharacteristic = ATTACK_CHARACTERISTIC_DEFAULTS[actionTypeSelect.value as ActionType];
      if (characteristicSelect !== null && defaultCharacteristic !== undefined) characteristicSelect.value = defaultCharacteristic;
      this.#syncFields(this.element);
    });

    this.#bindFiringModes();
    this.#bindOutcomes();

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
    this.#unhook();
    this.#refreshDependents();
    return super.close(options);
  }

  #unhook(): void {
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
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
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.options`]: [...options, newOption] });
    await this.render();
  }

  async #onDropEffect(dropped: Item): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const action = system.actions.items[this.#actionId];
    if ((action.opposedTest?.options ?? []).length === 0) return;
    const ref: ItemRef = { uuid: dropped.uuid, name: dropped.name, img: dropped.img };
    await this.#write({ [`system.actions.items.${this.#actionId}.opposedTest.targetFailureEffect`]: ref });
    await this.render();
  }

  protected async _onAddActionEffectNote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.effectNotes ?? [];
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.effectNotes`]: [...notes, ""] });
    await this.render();
  }

  protected async _onDeleteActionEffectNote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.effectNotes ?? [];
    const index = Number(target.dataset.identifier);
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.effectNotes`]: notes.filter((_: string, i: number) => i !== index) });
    await this.render();
  }

  protected async _onAddActionFootnote(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.footnotes ?? [];
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.footnotes`]: [...notes, ""] });
    await this.render();
  }

  protected async _onDeleteActionFootnote(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const system = this.#item.system as { actions: Actions };
    const notes = system.actions.items[this.#actionId].notes?.footnotes ?? [];
    const index = Number(target.dataset.identifier);
    await this.#write({ [`system.actions.items.${this.#actionId}.notes.footnotes`]: notes.filter((_: string, i: number) => i !== index) });
    await this.render();
  }

  protected _onEditImage(_event: PointerEvent, target: HTMLElement): void {
    const current = (target as HTMLImageElement).src;
    const fp = new FilePicker({
      type: "image",
      current,
      callback: (path: string) => {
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
    if (this.#action.type !== typeBefore) await this.render();
  }

  // The Action this editor edits, read from the live Item, or null once
  // the Item, the Actor holding it or the Action has been deleted (by
  // another window or client).
  #liveAction(): ActionData | null {
    const live = (doc: { id: string; collection?: unknown } | null | undefined) => {
      const collection = doc?.collection as { has?: (id: string) => boolean } | null | undefined;
      return !collection?.has || collection.has(doc!.id);
    };
    if (!live(this.#item) || !live(this.#item.actor as { id: string; collection?: unknown } | null)) return null;
    return (this.#item.system as { actions: Actions }).actions.items[this.#actionId] ?? null;
  }

  // An editor whose Action is gone closes rather than render a missing
  // Action (an update from another client renders it).
  override _canRender(options: Record<string, unknown>): false | void {
    if (this.#liveAction() === null) {
      if (this.rendered) void this.close();
      return false;
    }
    return super._canRender(options);
  }

  get #action(): ActionData {
    return (this.#item.system as { actions: Actions }).actions.items[this.#actionId]!;
  }

  // ── Firing modes ───────────────────────────────────────────────────────

  async #writeFiringModes(modes: FiringModes): Promise<void> {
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
      await this.render();
      return false;
    }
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

  // The tabs share one scrolling panel: choosing another tab starts it at
  // its top rather than at the previous tab's offset.
  override changeTab(tab: string, group: string, options?: Parameters<foundry.applications.api.ApplicationV2["changeTab"]>[2]): void {
    const changed = this.tabGroups[group] !== tab;
    super.changeTab(tab, group, options);
    const panels = this.element?.querySelector<HTMLElement>(".dos100-action-tab-panels");
    if (changed && panels) panels.scrollTop = 0;
  }
}

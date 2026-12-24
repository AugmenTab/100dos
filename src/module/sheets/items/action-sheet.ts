import { type Dos100Item } from "../../documents/item.js";
import { ACTION_TYPES, ATTACK_ACTION_TYPES, ACTIVATION_TYPES, COST_HIDDEN_TYPES, DAMAGE_DICE, DAMAGE_TYPE_TAGS, DURATION_TYPES, DURATION_VALUE_TYPES, HELD_TYPES, RANGE_TYPES, RANGE_VALUE_TYPES, SPECIAL_RULES, STRENGTH_ACTION_TYPES, STRENGTH_SCALES, USAGE_PERIODS, availableRangeTypes, changeFiringType, isFiringTypeId, normalizeFiring, ordinaryOutcomeProbability, type ActionDamage, type ActionData, type ActionDurationType, type ActionOutcome, type ActionRangeType, type ActionSpecialRules, type ActionType, type Actions, type ActivationType, type DamageDie, type FiringMode, type FiringModes, type ItemRef, type SpecialRuleId, type SpecialRuleOverride, type StrengthScale, type WeaponRange } from "../../items/action.js";
import {
  DEFAULT_ATTACK_CHARACTERISTIC,
  EVASION_ALLOWED,
  EVASION_RESPONSE_ID,
  availableTriggers,
  characteristicTest,
  danglingDeliveries,
  dealsPayload,
  deliveryProblems,
  effectiveDeliveries,
  effectiveEvasion,
  effectiveOnFailure,
  effectiveResponses,
  effectiveTemplate,
  effectiveTests,
  linkableResponses,
  moveTest,
  repairDeliveries,
  responseProblems,
  retypedTests,
  setEvasionOverride,
  templateProblems,
  type ActionResponse,
  type AuthoredAction,
  type EffectDelivery,
  type TestOption,
} from "../../items/action-authoring.js";
import { type SkillData } from "../../items/skill.js";
import { authoredSpecialRuleText } from "../../items/special-rules.js";
import { buildActionUpdates, firingModeRows, inheritedRangeLabel, onFailureFromForm, outcomeRows, rangeFormData, templateFromForm } from "./action-updates.js";
import { authoringContext, type EditorText } from "./action-editor-context.js";
import { DeliveryDialog, EvasionDialog, ResponseDialog, TestOptionDialog } from "./action-authoring-dialogs.js";
import { OverrideEditorDialog } from "./override-editor-dialog.js";
import { DamageTypeDialog } from "./damage-type-dialog.js";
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

// The Phase 19.4 fields the editor writes whole.
type AuthoredPatch = Partial<Pick<AuthoredAction, "tests" | "evasion" | "responses" | "deliveries" | "template" | "onFailure" | "dealsDamage">>;

const editorText = (): EditorText => ({
  localize: (key) => game.i18n.localize(key),
  format: (key, data) => game.i18n.format(key, data),
});
const legacyName = (): string => game.i18n.localize("DOS100.action.responses.legacyName");
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
// A new Test's thresholds: the world's.
const worldCritical = (): { success: number; failure: number } => ({
  success: game.settings.get(game.system.id, "criticalSuccessThreshold") as number,
  failure: game.settings.get(game.system.id, "criticalFailureThreshold") as number,
});
const warn = (key: string): void => void ui.notifications?.warn(game.i18n.localize(key));

export class ActionSheet extends HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2) {
  #item: Dos100Item;
  #actionId: string;
  // The document hooks this editor follows while open, by hook name.
  #hooks: [string, number][] = [];

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "sheet", "action-sheet"],
    position: { width: 640, height: 520 },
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
      addTest: ActionSheet.prototype._onAddTest,
      editTest: ActionSheet.prototype._onEditTest,
      removeTest: ActionSheet.prototype._onRemoveTest,
      moveTestUp: ActionSheet.prototype._onMoveTestUp,
      editEvasion: ActionSheet.prototype._onEditEvasion,
      disableEvasion: ActionSheet.prototype._onDisableEvasion,
      restoreEvasion: ActionSheet.prototype._onRestoreEvasion,
      addResponse: ActionSheet.prototype._onAddResponse,
      editResponse: ActionSheet.prototype._onEditResponse,
      removeResponse: ActionSheet.prototype._onRemoveResponse,
      addDelivery: ActionSheet.prototype._onAddDelivery,
      editDelivery: ActionSheet.prototype._onEditDelivery,
      removeDelivery: ActionSheet.prototype._onRemoveDelivery,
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
        // Shown only when the Action has a payload; Healing for Healing.
        { id: "damage", label: "DOS100.item.actionSheet.tabs.damage" },
        { id: "targeting", label: "DOS100.item.actionSheet.tabs.targeting" },
        { id: "effects", label: "DOS100.item.actionSheet.tabs.effects" },
        // TODO: Reintroduce the Action Miscellaneous tab post-MVP for
        // optional Action sound effects; measured-template configuration now lives on Targeting.
      ],
    },
    // The Description tab's views.
    views: {
      initial: "text",
      tabs: [
        { id: "text", label: "DOS100.item.actionSheet.tabs.description" },
        { id: "effectNotes", label: "DOS100.item.effectNotes.label" },
        { id: "footnotes", label: "DOS100.item.footnotes.label" },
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
    const heldTypes = Object.entries(HELD_TYPES).map(([value, label]) => ({
      value,
      label,
      selected: value === (action.attack?.held ?? "default"),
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
    // Only an Attack that takes Strength offers it.
    const strengthChoice = (figure: "base" | "pierce") =>
      (Object.entries(STRENGTH_SCALES) as [StrengthScale, string][]).map(([value, label]) => ({ value, label, selected: value === (action.damage?.strength?.[figure] ?? "none") }));
    const strengthOptions = STRENGTH_ACTION_TYPES.has(action.type) ? { base: strengthChoice("base"), pierce: strengthChoice("pierce") } : null;
    const damageTypeLabel = damageData.types.map(t => DAMAGE_TYPE_TAGS[t]).join(" ");

    const specialRulesMap: ActionSpecialRules = action.specialRules ?? {};
    const specialRulePills = (Object.entries(specialRulesMap) as [SpecialRuleId, SpecialRuleOverride][]).map(([id, override]) => {
      const displayName = game.i18n.localize(SPECIAL_RULES[id]?.name ?? id);
      // The shared reading (special-rules.ts), a long formula shortened
      // with the whole of it in the tooltip.
      const formula = "formula" in override ? override.formula ?? "" : "";
      const label = authoredSpecialRuleText((key, data) => game.i18n.format(key, data), displayName, override, (f) => (f.length > 12 ? `${f.slice(0, 12)}…` : f));
      return { label, variant: override.mode === "disabled" ? "destructive" : "neutral", tooltip: formula.length > 12 ? formula : null };
    });

    const authoring = authoringContext(action, editorText());
    // The Damage tab exists only with a payload; an editor left on it
    // when the payload goes returns to the Action tab.
    if (!authoring.payload && this.tabGroups["primary"] === "damage") this.tabGroups["primary"] = "action";
    const primary = this._prepareTabs("primary");
    if (!authoring.payload) delete primary["damage"];
    else if (authoring.healing && primary["damage"]) primary["damage"].label = "DOS100.item.actionSheet.tabs.healing";

    return {
      ...await super._prepareContext(options),
      sheetId: this.id,
      tabs: { primary, views: this._prepareTabs("views") },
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
      usesScope: this.#item.usesScope,
      heldTypes,
      damageData,
      diceTypes,
      strengthOptions,
      damageTypeLabel,
      specialRulePills,
      authoring,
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
    // An Action never given an attack gets one as the sheet shows it: held
    // by default, its Test read from the type (action-authoring.ts).
    const update = action.attack
      ? { [path]: next }
      : { [`system.actions.items.${this.#actionId}.attack`]: { held: "default", [field]: next } };
    await this.#write(update);
    await this.render();
  }

  // Shows only the fields the current choices use (activation cost, range
  // variant, duration value, uses), reading the choices from the given
  // content. What depends on the Action type, its payload or its template
  // shape is rendered from them instead.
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

    this.#bindFiringModes();
    this.#bindOutcomes();

    const dd = new foundry.applications.ux.DragDrop.implementation({
      dropSelector: null,
      permissions: { drop: () => true },
      callbacks: { drop: (e: DragEvent) => { void this._onDrop(e); } },
    });
    dd.bind(this.element);

    const dropZone = this.element.querySelector<HTMLElement>("[data-drop-zone='delivery']");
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

  // A dropped Skill becomes an initiating Test (on the Action tab); a
  // dropped Effect starts a delivery.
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
        await this.#addDelivery({ uuid: dropped.uuid, name: dropped.name ?? "", img: dropped.img ?? "" });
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
    const seed: TestOption = {
      id: foundry.utils.randomID(),
      basis: { type: "skill", name: dropped.name ?? "", identifier: sys.identifier, characteristics: [...sys.characteristics] },
      bonus: "",
      critical: worldCritical(),
    };
    const test = await TestOptionDialog.prompt(seed, "DOS100.action.tests.addTitle");
    if (!test) return;
    const live = this.#liveAction();
    if (live) await this.#commit({ tests: [...effectiveTests(live), test] });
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

  // ── Authored records (Phase 19.4) ──────────────────────────────────────

  // Writes authored fields whole, unless the result would strand a
  // delivered Effect (its trigger or linked response gone): then nothing
  // is written and `refusal` says why. Every dialog's answer is checked
  // here against the live Action, not the one it opened on.
  async #commit(patch: AuthoredPatch, refusal = "DOS100.delivery.refuse.linked"): Promise<boolean> {
    const live = this.#liveAction();
    if (!live) return false;
    if (danglingDeliveries({ ...live, ...patch }, legacyName()).length > 0) {
      warn(refusal);
      return false;
    }
    await this.#write(this.#patchUpdates(patch));
    await this.render();
    return true;
  }

  // Objects replace what is stored, so a removed key doesn't survive.
  #patchUpdates(patch: AuthoredPatch): Record<string, unknown> {
    const base = `system.actions.items.${this.#actionId}`;
    return Object.fromEntries(Object.entries(patch).map(([key, value]) => [
      `${base}.${key}`,
      value !== null && typeof value === "object" && !Array.isArray(value) ? foundry.data.operators.ForcedReplacement.create(value) : value,
    ]));
  }

  #recordId(target: HTMLElement, key: "testId" | "responseId" | "deliveryId"): string {
    return target.dataset[key] ?? "";
  }

  protected async _onAddTest(): Promise<void> {
    const type = this.#action.type;
    const seed = { ...characteristicTest(DEFAULT_ATTACK_CHARACTERISTIC[type] ?? "int", foundry.utils.randomID()), critical: worldCritical() };
    const test = await TestOptionDialog.prompt(seed, "DOS100.action.tests.addTitle");
    const live = this.#liveAction();
    if (test && live) await this.#commit({ tests: [...effectiveTests(live), test] });
  }

  protected async _onEditTest(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "testId");
    const opened = effectiveTests(this.#action).find((t) => t.id === id);
    if (!opened) return;
    const test = await TestOptionDialog.prompt(opened, "DOS100.action.tests.editTitle");
    const live = this.#liveAction();
    if (!test || !live) return;
    const tests = effectiveTests(live);
    if (!tests.some((t) => t.id === id)) return;
    await this.#commit({ tests: tests.map((t) => (t.id === id ? test : t)) });
  }

  protected async _onRemoveTest(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "testId");
    const tests = effectiveTests(this.#action);
    if (ATTACK_ACTION_TYPES.has(this.#action.type) && tests.length <= 1) return warn("DOS100.action.tests.required");
    await this.#commit({ tests: tests.filter((t) => t.id !== id) });
  }

  protected async _onMoveTestUp(_event: PointerEvent, target: HTMLElement): Promise<void> {
    await this.#commit({ tests: moveTest(effectiveTests(this.#action), this.#recordId(target, "testId"), -1) });
  }

  protected async _onEditEvasion(): Promise<void> {
    const action = this.#action;
    const allowed = EVASION_ALLOWED[action.type];
    const current = effectiveEvasion(action);
    if (!allowed || current.state === "none" || current.state === "disabled") return;
    const result = await EvasionDialog.prompt({ allowed, characteristics: current.characteristics, bonus: current.bonus });
    const live = this.#liveAction();
    if (!result || !live || live.type !== action.type) return;
    await this.#commit({ evasion: setEvasionOverride(live, result) });
  }

  protected async _onDisableEvasion(): Promise<void> {
    await this.#commit({ evasion: setEvasionOverride(this.#action, { disabled: true }) });
  }

  protected async _onRestoreEvasion(): Promise<void> {
    await this.#commit({ evasion: setEvasionOverride(this.#action, null) });
  }

  #responseDialog(response: ActionResponse | null): Promise<ActionResponse | null> {
    const tested = effectiveTests(this.#action).length > 0;
    return ResponseDialog.prompt({
      response,
      resolutions: tested || response?.resolution === "opposed" ? ["resistance", "opposed"] : ["resistance"],
      validate: (candidate) => {
        const live = this.#liveAction() ?? this.#action;
        return responseProblems(candidate, effectiveResponses(live, legacyName()), live, (f) => Roll.validate(f));
      },
    });
  }

  protected async _onAddResponse(): Promise<void> {
    const response = await this.#responseDialog(null);
    const live = this.#liveAction();
    if (response && live) await this.#commit({ responses: [...effectiveResponses(live, legacyName()), response] });
  }

  protected async _onEditResponse(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "responseId");
    const opened = effectiveResponses(this.#action, legacyName()).find((r) => r.id === id);
    if (!opened) return;
    const response = await this.#responseDialog(opened);
    const live = this.#liveAction();
    if (!response || !live) return;
    const responses = effectiveResponses(live, legacyName());
    if (!responses.some((r) => r.id === id)) return;
    await this.#commit({ responses: responses.map((r) => (r.id === id ? response : r)) });
  }

  protected async _onRemoveResponse(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "responseId");
    await this.#commit({ responses: effectiveResponses(this.#action, legacyName()).filter((r) => r.id !== id) });
  }

  // The Effect Items a delivery can name: the owning Actor's and the
  // world's.
  #effectChoices(): ItemRef[] {
    const refs = new Map<string, ItemRef>();
    const add = (item: Item): void => {
      if (item.type === "effect") refs.set(item.uuid, { uuid: item.uuid, name: item.name ?? "", img: item.img ?? "" });
    };
    for (const item of this.#item.actor?.items ?? []) add(item as Item);
    for (const item of game.items ?? []) add(item as Item);
    return [...refs.values()];
  }

  #deliveryDialog(delivery: EffectDelivery | null, effect: ItemRef | null): Promise<EffectDelivery | null> {
    const action = this.#action;
    const evasionName = game.i18n.localize("DOS100.action.evasion.name");
    return DeliveryDialog.prompt({
      delivery,
      effect,
      effects: this.#effectChoices(),
      triggers: availableTriggers(action, legacyName()),
      responses: linkableResponses(action, legacyName()).map((r) => (r.id === EVASION_RESPONSE_ID ? { ...r, name: evasionName } : r)),
      validate: (candidate) => deliveryProblems(candidate, this.#liveAction() ?? action, legacyName()),
    });
  }

  async #addDelivery(effect: ItemRef | null): Promise<void> {
    const delivery = await this.#deliveryDialog(null, effect);
    const live = this.#liveAction();
    if (delivery && live) await this.#commit({ deliveries: [...effectiveDeliveries(live), delivery] });
  }

  protected async _onAddDelivery(): Promise<void> {
    await this.#addDelivery(null);
  }

  protected async _onEditDelivery(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "deliveryId");
    const opened = effectiveDeliveries(this.#action).find((d) => d.id === id);
    if (!opened) return;
    const delivery = await this.#deliveryDialog(opened, null);
    const live = this.#liveAction();
    if (!delivery || !live) return;
    const deliveries = effectiveDeliveries(live);
    if (!deliveries.some((d) => d.id === id)) return;
    await this.#commit({ deliveries: deliveries.map((d) => (d.id === id ? delivery : d)) });
  }

  protected async _onRemoveDelivery(_event: PointerEvent, target: HTMLElement): Promise<void> {
    const id = this.#recordId(target, "deliveryId");
    await this.#commit({ deliveries: effectiveDeliveries(this.#action).filter((d) => d.id !== id) });
  }

  // ── The form ───────────────────────────────────────────────────────────

  protected async _onSubmitForm(
    _event: Event,
    _form: HTMLFormElement,
    formData: { object: Record<string, unknown> },
  ): Promise<void> {
    const current = this.#action;
    const form = { ...formData.object };
    const nextType = (form["type"] as ActionType | undefined) ?? current.type;
    const patch: AuthoredPatch = {};
    let rerender = false;

    // An untouched default Test follows the type.
    if (nextType !== current.type) {
      const tests = retypedTests(effectiveTests(current), current.type, nextType);
      if (current.tests !== undefined || !same(tests, effectiveTests({ ...current, type: nextType }))) patch.tests = tests;
      rerender = true;
    }
    // Deals Damage is stored only once it differs from what is read. A
    // type change submits the old type's checkbox with it: that is
    // ignored, so the new type's default applies.
    if (typeof form["dealsDamage"] === "boolean" && nextType === current.type) {
      if (current.dealsDamage !== undefined || form["dealsDamage"] !== dealsPayload({ ...current, type: nextType })) patch.dealsDamage = form["dealsDamage"];
      if (form["dealsDamage"] !== dealsPayload(current)) rerender = true;
    }
    delete form["dealsDamage"];

    const template = templateFromForm(effectiveTemplate(current), form);
    if (template && !same(template, effectiveTemplate(current))) {
      const problems = templateProblems(template, (f) => Roll.validate(f));
      if (problems.length > 0) {
        for (const problem of problems) warn(`DOS100.action.template.problems.${problem}`);
        rerender = true;
      } else {
        patch.template = template;
        if (template.shape !== effectiveTemplate(current).shape) rerender = true;
      }
    }
    const onFailure = onFailureFromForm(effectiveOnFailure(current), form);
    if (onFailure && !same(onFailure, effectiveOnFailure(current))) patch.onFailure = onFailure;

    // A change that would strand a delivered Effect: a new type may have
    // it moved to On Use, on confirmation; anything else is refused.
    const next = { ...current, ...patch, type: nextType };
    const dangling = danglingDeliveries(next, legacyName());
    if (dangling.length > 0) {
      const repair = nextType !== current.type && await foundry.applications.api.DialogV2.confirm({
        window: { title: game.i18n.localize("DOS100.delivery.repair.title") },
        content: `<p>${foundry.utils.escapeHTML(game.i18n.format("DOS100.delivery.repair.content", { names: dangling.map((d) => d.effect.name).join(", ") }))}</p>`,
      });
      if (!repair) {
        warn(nextType !== current.type ? "DOS100.delivery.refuse.type" : patch.dealsDamage === false ? "DOS100.delivery.refuse.damage" : "DOS100.delivery.refuse.linked");
        await this.render();
        return;
      }
      patch.deliveries = repairDeliveries(next, legacyName());
    }

    await this.#write({
      ...buildActionUpdates(this.#actionId, form, {
        onWeapon: this.#item.type === "weapon",
        replace: (value) => foundry.data.operators.ForcedReplacement.create(value),
      }),
      ...this.#patchUpdates(patch),
    });
    // Field edits don't re-render (focus stays where the user is typing),
    // but the type, the payload and the template shape decide which tabs,
    // sections and fields the editor shows, so changing them does.
    if (rerender) await this.render();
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

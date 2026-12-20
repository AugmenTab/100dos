import { type ActionCardMeta, attackCardView, contributionRows, otherCardView, tooltip } from "../../chat/action-card-view.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import { TEST_MESSAGE_MODES, type TestMessageMode, initialTestMessageMode, isTestMessageMode, speakerIsLive } from "../../chat/test-card.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { derivationLabels } from "../../derivation/labels.js";
import type { DerivationText } from "../../derivation/labels.js";
import { ATTACK_ACTION_TYPES } from "../../items/action.js";
import { effectiveDeliveries, effectiveOnFailure, effectiveTests, type TestOption } from "../../items/action-authoring.js";
import { executeAttacks, type RoundDamage } from "../../execution/attack-execution.js";
import type { RowText } from "../../execution/attack-math.js";
import { damageResult, resolveAttackTest, DIE_FACES } from "../../execution/attack-resolution.js";
import { type AttackUseModel, type AttackUseState, assignRange, attackUseModel, defaultRow, overriddenDamage, plannedAttacks, resizeRows } from "../../execution/attack-use-model.js";
import { type DeliverySource, type TestEvent, immediateDeliveries } from "../../execution/deliveries.js";
import type { ActionLength } from "../../execution/firing-plan.js";
import { otherPlan, otherTest, payloadDamage, payloadFormula } from "../../execution/other-use.js";
import { applyDeliveries, cardMeta, nativeDice, postActionCard, releasable, spendFor, writeSpend } from "../../execution/run-action.js";
import { type Grip, GRIPS, GRIP_TO_HIT, throwDistance } from "../../execution/thrown.js";
import { type AttackInputs, type UseSource, attackInputs, deliverySources, projectedAttack, speakerToken, useSource, userTargets } from "../../execution/use-context.js";
import type { WeaponData } from "../../items/weapon.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";

const P = "DOS100.actionUse";

type Option = { value: string; label: string };

export type ActionUseState = {
  testId: string | null;
  mode: TestMessageMode;
  attack: AttackUseState;
  hands: 1 | 2;
  braced: boolean;
  dual: boolean;
  arms: string[];
  open: Set<number>;
  from: number;
  through: number;
  grip: Grip;
};

const LENGTHS: ActionLength[] = ["full", "half", "custom"];

function rowText(text: DerivationText): RowText {
  const l = (key: string) => text.localize(`${P}.math.${key}`);
  return {
    firingMode: l("firingMode"),
    switches: l("switches"),
    situational: l("situational"),
    attackModifier: l("attackModifier"),
    close: l("close"),
    pointBlank: l("pointBlank"),
    long: l("long"),
    extreme: l("extreme"),
    perceptive: l("perceptive"),
    longBarrel: l("longBarrel"),
    shortRange: l("shortRange"),
    status: l("status"),
    helpless: l("helpless"),
    round: l("round"),
    calledShot: l("calledShot"),
    spread: l("spread"),
  };
}

function testLabel(option: TestOption): string {
  return option.basis.type === "characteristic" ? game.i18n.localize(`DOS100.characteristic.${option.basis.characteristic}.abbr`) : option.basis.name;
}

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${Math.abs(value)}` : "0");

// The Action Use dialog (Phase 19.5): one fresh draft per use of an owned
// Action, from every entry point (Combat, Inventory, Features, Effects,
// the Dashboard). Every edit re-plans from live data; Roll revalidates,
// rolls once, spends what was actually performed, applies the Effects
// known now and posts one card. Cancel changes nothing.
export class ActionUseDialog extends PromptDialog<boolean> {
  protected override readonly cancelResult = false;
  static readonly #open = new Map<string, ActionUseDialog>();

  readonly #speaker: ItemCardSpeaker;
  readonly #itemId: string;
  readonly #actionId: string;
  readonly #key: string;
  #state: ActionUseState;
  #notice: string | null = null;
  #shown: string | null = null;
  #pending = false;
  #cancelled = false;
  #committing = false;
  #hooks: [string, number][] = [];

  static async open(speaker: ItemCardSpeaker, itemId: string, actionId: string): Promise<boolean> {
    if (!speakerIsLive(speaker)) return false;
    if (!speaker.actor.isOwner) {
      ui.notifications?.warn(game.i18n.localize(`${P}.notOwner`));
      return false;
    }
    const key = `${speaker.actor.uuid}:${itemId}:${actionId}`;
    const existing = ActionUseDialog.#open.get(key);
    if (existing) {
      existing.bringToFront();
      return false;
    }
    const source = useSource(speaker.actor, itemId, actionId);
    if (!source) {
      ui.notifications?.warn(game.i18n.localize(`${P}.unavailable`));
      return false;
    }
    return new ActionUseDialog(speaker, source, key).wait();
  }

  constructor(speaker: ItemCardSpeaker, source: UseSource, key: string, options?: Partial<Record<string, unknown>>) {
    super(options);
    this.#speaker = speaker;
    this.#itemId = source.item.id!;
    this.#actionId = source.actionId;
    this.#key = key;
    const targets = userTargets(speakerToken(source.actor));
    const tests = effectiveTests(source.action);
    const attack = projectedAttack(source);
    const modeId = attack?.projection.firingModes[0]?.id ?? null;
    this.#state = {
      testId: tests[0]?.id ?? null,
      mode: initialTestMessageMode(),
      attack: {
        modeId,
        length: source.action.activation.type === "half" ? "half" : "full",
        custom: 1,
        situational: 0,
        braced: false,
        rows: [defaultRow(targets)],
        calledGlobal: null,
        calls: new Map(),
        drawn: null,
        damageOverride: "",
        pierceOverride: "",
      },
      hands: 2,
      braced: false,
      dual: false,
      arms: [],
      open: new Set(),
      from: 0,
      through: 0,
      grip: "solid",
    };
    ActionUseDialog.#open.set(key, this);
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-action-use-window"],
    position: { width: 560 },
  };

  static override PARTS = {
    form: { template: "systems/100dos/templates/actors/dialogs/action-use.hbs" },
  };

  get #source(): UseSource | null {
    return useSource(this.#speaker.actor, this.#itemId, this.#actionId);
  }

  get title(): string {
    const source = this.#source;
    return game.i18n.format(`${P}.title`, { action: source?.action.name ?? "", actor: this.#speaker.actor.name ?? "" });
  }

  // ── Model ─────────────────────────────────────────────────────────────

  #attack(source: UseSource): { inputs: AttackInputs; model: AttackUseModel } | null {
    const attack = projectedAttack(source);
    if (!attack) return null;
    const text = gameText();
    const labels = derivationLabels(text);
    const generic = game.i18n.localize(`${P}.genericLocations`).split(",").map((s) => s.trim()).filter(Boolean);
    const targets = userTargets(speakerToken(source.actor));
    const inputs = attackInputs(
      source,
      attack,
      { testId: this.#state.testId, hands: this.#state.hands, braced: this.#state.braced, dual: this.#state.dual, arms: this.#state.arms, maxRounds: 400 },
      labels,
      {
        wield: (part) => game.i18n.format(`${P}.wieldPart.${part.key}`, { arm: part.arm ?? "" }),
        training: game.i18n.localize(`${P}.math.training`),
        locations: generic,
      },
      targets,
    );
    if (!inputs) return null;
    if (FAMILY_THROWN.has(source.action.type)) {
      const grip = GRIP_TO_HIT[this.#state.grip];
      if (grip !== 0) inputs.input.adjustments.push({ label: game.i18n.localize(`${P}.grips.${this.#state.grip}`), value: grip });
    }
    const model = attackUseModel(inputs.input, { ...this.#state.attack, braced: this.#state.braced }, rowText(text));
    return { inputs, model };
  }

  // A fingerprint of what the player confirms by rolling.
  #signature(model: AttackUseModel | null, other: { value: number | null } | null): string {
    if (other) return `o:${other.value}`;
    if (!model) return "";
    return model.rows.map((r) => `${r.target}|${r.math?.target}|${r.rounds.map((x) => x.position).join(".")}`).join(";");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const source = this.#source;
    const view = source ? (ATTACK_ACTION_TYPES.has(source.action.type) ? this.#attackView(source) : this.#otherView(source)) : null;
    return {
      dialogId: this.id,
      state: { ...this.#state, hands: String(this.#state.hands), from: String(this.#state.from), through: String(this.#state.through) },
      view,
      modeOptions: TEST_MESSAGE_MODES.map((mode) => ({ value: mode, label: game.i18n.localize(`DOS100.test.mode.${mode}`) })),
    };
  }

  #testOptions(source: UseSource, allowNone: boolean): Option[] | null {
    const tests = effectiveTests(source.action);
    const options = tests.map((t) => ({ value: t.id, label: testLabel(t) }));
    if (allowNone) options.unshift({ value: "", label: game.i18n.localize(`${P}.noTest`) });
    return options.length > 1 ? options : null;
  }

  #attackView(source: UseSource): Record<string, unknown> {
    const computed = this.#attack(source);
    if (!computed) return { kind: "attack", ready: false, rows: [], problems: [game.i18n.localize(`${P}.unavailable`)], title: source.action.name, rollLabel: game.i18n.localize(`${P}.roll`) };
    const { inputs, model } = computed;
    const { input } = inputs;
    this.#shown = this.#signature(model, null);
    const text = gameText();
    const fires = input.roundsAvailable !== null;
    const isThrown = source.action.type === "thrownAttack";
    const problems = model.problems.filter((p) => p !== "missingTarget").map((p) => game.i18n.localize(`${P}.problem.${p}`));
    const warnings: string[] = [];
    if (model.problems.includes("missingTarget")) problems.push(game.i18n.localize(`${P}.problem.missingTarget`));
    if (inputs.wield?.blocked) problems.push(game.i18n.localize(`${P}.problem.${inputs.wield.blocked}`));
    if (isThrown && !releasable(source)) problems.push(game.i18n.localize(`${P}.problem.noStock`));
    const plan = model.plan;
    if (plan && plan.limitedBy && plan.tests.length > 0 && plan.tests.length < plan.requested)
      warnings.push(game.i18n.format(`${P}.limited`, { from: String(plan.requested), to: String(plan.tests.length), by: game.i18n.localize(`${P}.limitedBy.${plan.limitedBy}`) }));
    const noToken = model.rows.filter((r) => r.target === null).length;
    if (noToken > 0 && model.rows.length > 0) warnings.push(game.i18n.format(`${P}.noTokenRows`, { count: String(noToken) }));
    if (model.rows.some((r) => r.distance === null && r.target !== null)) warnings.push(game.i18n.localize(`${P}.unknownDistance`));

    const targetName = (id: string | null) => (id ? (input.targets.find((t) => t.id === id)?.name ?? game.i18n.localize(`${P}.missingTarget`)) : game.i18n.localize(`${P}.noToken`));
    const targetOptions = [{ value: "", label: game.i18n.localize(`${P}.noToken`) }, ...input.targets.map((t) => ({ value: t.id, label: t.name }))];
    const split = model.rows.some((r) => r.group > 0);
    const locationsOf = (id: string | null) => (id && input.targets.find((t) => t.id === id)?.locations) || input.genericLocations;
    const allLocations = [...new Set([...input.genericLocations, ...input.targets.flatMap((t) => t.locations ?? [])])];
    const random = game.i18n.localize(`${P}.random`);
    const rows = model.rows.map((row, i) => {
      const previous = model.rows[i - 1];
      const head = i === 0 || row.group !== previous?.group;
      const ids = [...new Set(model.rows.filter((r) => r.group === row.group).map((r) => r.target))];
      const math = row.math;
      const tip = math ? tooltip([game.i18n.localize(`${P}.tn`), String(math.target)], [...contributionRows(math.contributions, text), ...(math.calledPenalty ? [[game.i18n.localize(`${P}.ordinary`), String(math.ordinary)] as [string, string]] : []), ...(row.distance === null ? [[game.i18n.localize(`${P}.unknownDistanceShort`), ""] as [string, string]] : [])]) : "";
      const target = input.targets.find((t) => t.id === row.target);
      const tags: string[] = [];
      if (row.called) tags.push(row.called);
      if (target?.state.helpless) tags.push(game.i18n.localize(`${P}.state.helpless`));
      else if (target?.state.pinned) tags.push(game.i18n.localize(`${P}.state.pinned`));
      else if (target?.state.stunned) tags.push(game.i18n.localize(`${P}.state.stunned`));
      if (math?.blocked) tags.push(game.i18n.localize(`${P}.blocked.${math.blocked}`));
      return {
        index: row.index,
        number: row.index + 1,
        group: row.group,
        groupHead: head && model.rows.length > 1
          ? {
              label: game.i18n.localize(`${P}.${!split ? "group" : row.group === 0 ? "firstHalf" : "secondHalf"}`),
              calls: ids.map((id) => {
                const key = `${row.group}:${id ?? ""}`;
                const stored = this.#state.attack.calls.get(key);
                const global = this.#state.attack.calledGlobal;
                const available = locationsOf(id);
                const missing = stored === undefined && global !== null && !available.includes(global);
                return {
                  name: targetName(id),
                  group: row.group,
                  target: id ?? "",
                  value: stored === undefined ? "@global" : (stored ?? ""),
                  options: [{ value: "@global", label: game.i18n.format(`${P}.globalCall`, { location: global && available.includes(global) ? global : random }) }, { value: "", label: random }, ...available.map((l) => ({ value: l, label: l }))],
                  warning: missing ? game.i18n.format(`${P}.calledUnavailable`, { location: global! }) : null,
                };
              }),
            }
          : null,
        target: row.target ?? "",
        targetOptions: row.missingTarget ? [...targetOptions, { value: row.target!, label: game.i18n.localize(`${P}.missingTarget`) }] : targetOptions,
        targetLabel: game.i18n.format(`${P}.targetOf`, { n: String(row.index + 1) }),
        rangeLabel: game.i18n.format(`${P}.rangeOf`, { n: String(row.index + 1) }),
        tags,
        distance: row.distanceText,
        manual: row.manual,
        measured: row.manual && target?.measured != null ? game.i18n.format(`${P}.restore`, { value: String(target.measured) }) : null,
        rounds: row.rounds.map((r) => (r.position !== null ? `#${r.position} ${r.name ?? ""}` : "")).join(" · "),
        tn: math && !math.blocked ? { text: String(math.target), tip, label: game.i18n.format(`${P}.tnOf`, { n: String(row.index + 1), tn: String(math.target) }) } : { text: "—", tip: "", label: "—" },
        open: this.#state.open.has(row.index),
        detailsLabel: game.i18n.format(`${P}.detailsOf`, { n: String(row.index + 1) }),
        modifier: row.modifier,
        breakdown: math ? math.contributions.filter((c) => c.value !== 0).map((c) => `${c.label} ${signed(c.value)}`).join(" · ") : "",
      };
    });
    const assigned = new Set(model.rows.map((r) => r.target).filter(Boolean)).size;

    // Wielding.
    let wield: Record<string, unknown> | null = null;
    if (inputs.wield) {
      const w = inputs.wield;
      const held = source.action.attack?.held ?? "default";
      const usable = w.using;
      const allArms = (source.actor.derivation ? (inputs.wield.using) : []);
      const armOptions = (allArms.length ? usable : []).map((a) => ({ value: a.id, label: a.label }));
      const short = (t: string) => game.i18n.localize(`${P}.tags.${t}`);
      const tag = w.original === w.effective ? `[${short(w.original)}]` : `[${short(w.original)}] → [${short(w.effective)}]`;
      const notes: string[] = [];
      if (w.drop) notes.push(game.i18n.format(`${P}.dropNote`, { penalty: String(w.drop.penalty), mitigated: String(w.drop.mitigated) }));
      if (input.longBarrel) notes.push(game.i18n.localize(`${P}.${this.#state.braced ? "longBarrelBraced" : "longBarrelUnbraced"}`));
      wield = {
        open: !!w.blocked || w.toHit !== 0,
        summary: game.i18n.format(`${P}.wieldSummary`, {
          held: game.i18n.localize(`${P}.${this.#state.hands === 1 || held === "oneHanded" ? "oneHanded" : "twoHanded"}`),
          braced: game.i18n.localize(`${P}.${this.#state.braced ? "braced" : "unbraced"}`),
          total: w.toHit ? signed(w.toHit) : "",
        }),
        tag: `${tag} · ${game.i18n.format(`${P}.strength`, { mod: String(inputs.strength.modifier), mythic: String(inputs.strength.mythic) })}`,
        handOptions: [{ value: "1", label: game.i18n.localize(`${P}.oneHanded`) }, { value: "2", label: game.i18n.localize(`${P}.twoHanded`) }],
        handsLocked: held !== "default",
        armSelects: usable.map((arm, i) => ({ label: game.i18n.localize(`${P}.${i === 0 ? "primaryArm" : "supportArm"}`), value: arm.id, options: armOptions, locked: armOptions.length < 2 })),
        dualAllowed: this.#state.hands === 1,
        parts: w.parts.filter((p) => p.value).map((p) => `${game.i18n.format(`${P}.wieldPart.${p.key}`, { arm: p.arm ?? "" })} ${signed(p.value)}`).join(" · ") || game.i18n.localize(`${P}.noWieldPenalty`),
        notes,
      };
    }

    // Thrown distance at 0 DoF.
    let thrown: string | null = null;
    if (isThrown) {
      const weapon = source.item.system as Partial<WeaponData> & { weight?: { actual?: number } };
      const kg = (weapon.weight as { assembled?: number; actual?: number } | undefined)?.assembled ?? (weapon.weight as { actual?: number } | undefined)?.actual ?? 0;
      const carry = (source.actor.derivation?.load.thresholds?.base.carry as { value?: number | null } | undefined)?.value ?? null;
      const result = throwDistance({ strengthModifier: inputs.strength.modifier, mythicStrength: inputs.strength.mythic, kilograms: kg, grip: this.#state.grip, oneHandHeavy: this.#state.hands === 1 && !!inputs.wield && !["dualWield", "oneHanded"].includes(inputs.wield.effective), degreesOfFailure: 0, carryWeight: carry });
      thrown = result.ok ? game.i18n.format(`${P}.throwRange`, { metres: String(Math.floor(result.metres)), kg: String(kg) }) : game.i18n.localize(`${P}.throwRefused.${result.reason}`);
      if (result.ok && model.rows.some((r) => r.distance !== null && r.distance > result.metres)) warnings.push(game.i18n.localize(`${P}.beyondThrow`));
    }

    const damage = input.attackRound.damage ?? input.rounds[0]?.damage ?? null;
    const overrideResult = overriddenDamage(damage, this.#state.attack.damageOverride, this.#state.attack.pierceOverride);
    const tests = model.rows.length;
    const rounds = model.roundsFired;
    const supply = fires ? game.i18n.format(`${P}.supply`, { before: String(input.roundsAvailable), after: String(Math.max(0, (input.roundsAvailable ?? 0) - rounds)) }) : null;
    const mode = model.mode;
    const custom = this.#state.attack.length === "custom";
    const ready = model.ready && !inputs.wield?.blocked && overrideResult !== "invalid" && !(isThrown && !releasable(source));
    const base = input.base.value;
    return {
      kind: "attack",
      eyebrow: `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}`,
      title: source.action.name,
      supply,
      notice: this.#notice,
      base: { text: base === null ? "—" : String(base), tip: tooltip([testLabel(inputs.option), base === null ? "—" : String(base)], contributionRows([...input.base.contributions, ...input.adjustments], text)), label: testLabel(inputs.option) },
      testOptions: this.#testOptions(source, false),
      modes: input.family === "ranged" && input.firing.length > 0 ? input.firing.map((m) => ({ value: m.id, label: m.label })) : null,
      lengths: input.family !== "thrown" && (input.family === "melee" || mode) ? LENGTHS.map((l) => ({ value: l, label: game.i18n.localize(`${P}.lengths.${l}`) })) : null,
      countLabel: game.i18n.localize(`${P}.${model.plan?.type === "burst" ? "bursts" : "attacks"}`),
      count: custom ? this.#state.attack.custom : tests,
      custom,
      drawback: model.plan?.draw ? { required: model.plan.draw.required, drawn: this.#state.attack.drawn ?? "" } : null,
      grips: isThrown ? GRIPS.map((g) => ({ value: g, label: game.i18n.localize(`${P}.grips.${g}`) })) : null,
      wield,
      thrown,
      problems,
      warnings,
      fires,
      columns: fires ? 6 : 5,
      rows,
      assigned: game.i18n.format(`${P}.assigned`, { assigned: String(assigned), targeted: String(input.targets.length) }),
      globalCalls: [{ value: "", label: random }, ...allLocations.map((l) => ({ value: l, label: l }))],
      calledGlobal: this.#state.attack.calledGlobal ?? "",
      testNumbers: model.rows.map((r) => ({ value: String(r.index), label: String(r.index + 1) })),
      targetButtons: input.targets.length ? [{ id: "", label: game.i18n.localize(`${P}.clear`) }, ...input.targets.map((t) => ({ id: t.id, label: t.name }))] : [],
      payload: damage
        ? { summary: game.i18n.format(`${P}.damageSummary`, { formula: payloadFormula(damage), pierce: String(damage.pierce) }), formulaLabel: game.i18n.localize(`${P}.damageOverride`), formula: payloadFormula(damage), pierce: String(damage.pierce), invalid: overrideResult === "invalid" }
        : null,
      summary: game.i18n.format(`${P}.${fires ? "summaryRounds" : "summary"}`, { tests: String(tests), rounds: String(rounds) }),
      ready,
      rollLabel: game.i18n.localize(`${P}.roll`),
    };
  }

  #otherSelection(source: UseSource): { option: TestOption | null; test: { value: number | null; contributions: { label: string; value: number }[] } | null } {
    const tests = effectiveTests(source.action);
    const option = this.#state.testId === "" ? null : (tests.find((t) => t.id === this.#state.testId) ?? tests[0] ?? null);
    const derivation = source.actor.derivation!;
    const test = option
      ? otherTest(option, derivation.characteristics, derivation.tests, this.#state.attack.situational, { bonus: game.i18n.localize(`${P}.math.bonus`), situational: game.i18n.localize(`${P}.math.situational`) })
      : null;
    return { option, test };
  }

  #otherView(source: UseSource): Record<string, unknown> {
    const text = gameText();
    const { option, test } = this.#otherSelection(source);
    this.#shown = this.#signature(null, test ?? { value: null });
    const derivation = source.actor.derivation!;
    const authored = source.action.damage ? payloadDamage(source.action.damage, derivation.characteristics.scope) : null;
    const plan = otherPlan(authored, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride }, effectiveOnFailure(source.action));
    const healing = source.action.type === "healing";
    const targets = userTargets(speakerToken(source.actor));
    const problems: string[] = [];
    if (option && test?.value === null) problems.push(game.i18n.localize(`${P}.problem.unresolved`));
    if (plan.payload === "invalid") problems.push(game.i18n.localize(`${P}.problem.invalidFormula`));
    const base = test?.value ?? null;
    return {
      kind: "other",
      eyebrow: `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}`,
      title: source.action.name,
      supply: null,
      notice: this.#notice,
      base: option
        ? { text: base === null ? "—" : String(base), tip: tooltip([testLabel(option), base === null ? "—" : String(base)], contributionRows(test?.contributions ?? [], text)), label: testLabel(option) }
        : { text: "—", tip: "", label: game.i18n.localize(`${P}.noTest`) },
      testOptions: effectiveTests(source.action).length ? [{ value: "", label: game.i18n.localize(`${P}.noTest`) }, ...effectiveTests(source.action).map((t) => ({ value: t.id, label: testLabel(t) }))] : null,
      problems,
      warnings: [],
      rows: [],
      recipients: targets.length ? targets.map((t) => t.name).join(" · ") : game.i18n.localize(`${P}.noRecipients`),
      payload: authored || source.action.damage
        ? {
            summary: authored ? game.i18n.format(`${P}.${healing ? "healingSummary" : "damageSummary"}`, { formula: payloadFormula(authored), pierce: String(authored.pierce) }) : game.i18n.localize(`${P}.payloadUnresolved`),
            formulaLabel: game.i18n.localize(`${P}.${healing ? "healingOverride" : "damageOverride"}`),
            formula: authored ? payloadFormula(authored) : "",
            pierce: !healing && authored ? String(authored.pierce) : null,
            invalid: plan.payload === "invalid",
          }
        : null,
      summary: "",
      ready: problems.length === 0,
      rollLabel: game.i18n.localize(`${P}.${option ? "roll" : "use"}`),
    };
  }

  // ── Events ────────────────────────────────────────────────────────────

  override _onRender(context: Record<string, unknown>, options: Record<string, unknown>): void {
    super._onRender(context, options);
    const form = this.#form;
    if (!form) return;
    form.addEventListener("change", (event) => this.#onChange(event));
    form.addEventListener("click", (event) => this.#onClick(event));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      void this.#submit();
    });
    form.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      void this.close();
    });
    bindFocusTooltips(form);
    if (this.#hooks.length === 0) {
      const refresh = () => {
        if (!this.#pending && this.rendered) void this.render();
      };
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem", "targetToken", "refreshToken"])
        this.#hooks.push([hook, Hooks.on(hook, (document: unknown) => {
          if (hook === "refreshToken" || hook === "targetToken") return refresh();
          const actor = this.#speaker.actor;
          const parent = (document as { parent?: unknown } | null)?.parent;
          if (document === actor || parent === actor) refresh();
        })]);
      const identity = () => {
        if (this.#committing || speakerIsLive(this.#speaker)) return;
        void this.close();
      };
      for (const hook of ["deleteActor", "deleteToken", "deleteScene"]) this.#hooks.push([hook, Hooks.on(hook, identity)]);
    }
    if (this.#focus) {
      form.querySelector<HTMLElement>(this.#focus)?.focus({ preventScroll: true });
      this.#focus = null;
    }
  }

  #focus: string | null = null;

  override async close(options?: Record<string, unknown>): Promise<this> {
    if (this.#committing) return this;
    if (this.#pending) this.#cancelled = true;
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ActionUseDialog.#open.get(this.#key) === this) ActionUseDialog.#open.delete(this.#key);
    return super.close(options);
  }

  get #form(): HTMLFormElement | null {
    return this.element?.querySelector<HTMLFormElement>("form[data-action-use]") ?? null;
  }

  #rerender(focus: string | null): void {
    this.#notice = null;
    this.#focus = focus;
    void this.render();
  }

  #onChange(event: Event): void {
    const el = event.target as HTMLInputElement | HTMLSelectElement | null;
    if (!el?.name) return;
    const state = this.#state;
    const a = state.attack;
    const row = Number(el.dataset.row);
    const number = (fallback: number) => {
      const value = Number(el.value);
      return el.value.trim() === "" || !Number.isFinite(value) ? fallback : Math.trunc(value);
    };
    const targets = () => userTargets(this.#source ? speakerToken(this.#source.actor) : null);
    switch (el.name) {
      case "mode":
        if (isTestMessageMode(el.value)) state.mode = el.value;
        return;
      case "testId":
        state.testId = el.value;
        break;
      case "modeId":
        a.modeId = el.value;
        break;
      case "length":
        if ((LENGTHS as string[]).includes(el.value)) a.length = el.value as ActionLength;
        break;
      case "custom":
        a.custom = Math.max(1, number(1));
        break;
      case "drawn":
        a.drawn = el.value.trim() === "" ? null : Math.max(1, number(1));
        break;
      case "grip":
        if ((GRIPS as readonly string[]).includes(el.value)) state.grip = el.value as Grip;
        break;
      case "situational":
        a.situational = number(0);
        break;
      case "hands":
        state.hands = el.value === "1" ? 1 : 2;
        if (state.hands === 2) state.dual = false;
        state.arms = [];
        break;
      case "arm": {
        const slot = Number(el.dataset.arm);
        const selects = this.#form ? Array.from(this.#form.querySelectorAll<HTMLSelectElement>("select[name='arm']")) : [];
        const chosen = state.arms.length ? [...state.arms] : selects.map((s) => s.value);
        const other = chosen.indexOf(el.value);
        if (other >= 0 && other !== slot) chosen[other] = chosen[slot]!;
        chosen[slot] = el.value;
        state.arms = chosen;
        break;
      }
      case "braced":
        state.braced = (el as HTMLInputElement).checked;
        break;
      case "dual":
        state.dual = (el as HTMLInputElement).checked;
        break;
      case "calledGlobal":
        a.calledGlobal = el.value === "" ? null : el.value;
        break;
      case "call": {
        const key = `${el.dataset.group}:${el.dataset.target ?? ""}`;
        if (el.value === "@global") a.calls.delete(key);
        else a.calls.set(key, el.value === "" ? null : el.value);
        break;
      }
      case "from":
        state.from = number(0);
        break;
      case "through":
        state.through = number(0);
        break;
      case "target":
        a.rows = resizeRows(a.rows, Math.max(a.rows.length, row + 1), targets());
        a.rows[row] = { ...a.rows[row]!, target: el.value === "" ? null : el.value, distance: "" };
        break;
      case "distance":
        a.rows = resizeRows(a.rows, Math.max(a.rows.length, row + 1), targets());
        this.#setDistance(row, el.value);
        break;
      case "modifier":
        a.rows = resizeRows(a.rows, Math.max(a.rows.length, row + 1), targets());
        a.rows[row] = { ...a.rows[row]!, modifier: number(0) };
        break;
      case "damageOverride":
        a.damageOverride = el.value;
        break;
      case "pierceOverride":
        a.pierceOverride = el.value;
        break;
      default:
        return;
    }
    this.#rerender(el.id ? `#${CSS.escape(el.id)}` : el.dataset.row !== undefined ? `[name='${el.name}'][data-row='${el.dataset.row}']` : `[name='${el.name}']`);
  }

  // A distance typed for a target is that target's distance in every row.
  #setDistance(row: number, value: string): void {
    const rows = this.#state.attack.rows;
    const target = rows[row]?.target ?? null;
    this.#state.attack.rows = rows.map((r, i) => (i === row || (target !== null && r.target === target) ? { ...r, distance: value } : r));
  }

  #onClick(event: Event): void {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-assign], button[data-toggle-row], button[data-restore]");
    if (!button) return;
    const a = this.#state.attack;
    if (button.dataset.assign !== undefined) {
      const source = this.#source;
      const count = source ? (this.#attack(source)?.model.rows.length ?? 0) : 0;
      a.rows = assignRange(resizeRows(a.rows, count, userTargets(source ? speakerToken(source.actor) : null)), this.#state.from, this.#state.through, button.dataset.assign || null);
    } else if (button.dataset.toggleRow !== undefined) {
      const i = Number(button.dataset.toggleRow);
      if (this.#state.open.has(i)) this.#state.open.delete(i);
      else this.#state.open.add(i);
    } else if (button.dataset.restore !== undefined) {
      this.#setDistance(Number(button.dataset.restore), "");
    }
    this.#rerender(null);
  }

  // ── Roll ──────────────────────────────────────────────────────────────

  async #submit(): Promise<void> {
    if (this.#pending) return;
    const shown = this.#shown;
    this.#pending = true;
    try {
      const source = this.#source;
      if (!speakerIsLive(this.#speaker) || !source) {
        ui.notifications?.warn(game.i18n.localize(`${P}.unavailable`));
        await this.close();
        return;
      }
      const posted = ATTACK_ACTION_TYPES.has(source.action.type) ? await this.#runAttack(source, shown) : await this.#runOther(source, shown);
      if (posted === "changed") {
        this.#notice = game.i18n.localize(`${P}.changed`);
        this.#pending = false;
        await this.render();
        return;
      }
      if (posted === "stopped") return;
      this.#committing = false;
      this.#pending = false;
      await this.settle(true);
    } catch (error) {
      console.error("100DOS | Action use failed", error);
      ui.notifications?.error(game.i18n.localize(`${P}.failed`));
    } finally {
      this.#committing = false;
      this.#pending = false;
    }
  }

  async #runAttack(source: UseSource, shown: string | null): Promise<"posted" | "changed" | "stopped"> {
    const computed = this.#attack(source);
    if (!computed || !computed.model.ready || computed.inputs.wield?.blocked) return "changed";
    const { inputs, model } = computed;
    if (this.#signature(model, null) !== shown) return "changed";
    const isThrown = source.action.type === "thrownAttack";
    if (isThrown && !releasable(source)) return "changed";
    const damageOverride = this.#state.attack.damageOverride;
    const pierceOverride = this.#state.attack.pierceOverride;
    const override = (damage: RoundDamage | null): RoundDamage | null => {
      const next = overriddenDamage(damage, damageOverride, pierceOverride);
      return next === "invalid" ? damage : next;
    };
    const planned = plannedAttacks(model, inputs.input, override);
    const dice = nativeDice();
    const w = inputs.wield;
    const heavyCheck = w && (w.drop || (w.effective === "heavy" && !this.#state.braced));
    const strength = inputs.strength.value ?? 0;
    const drop = heavyCheck ? { target: strength - (w.drop?.mitigated ?? 0), penalty: w.drop?.penalty ?? 0, mitigation: (w.drop?.penalty ?? 0) - (w.drop?.mitigated ?? 0) } : null;
    const execution = await executeAttacks(
      planned,
      { critical: inputs.option.critical, characteristicModifier: inputs.characteristicModifier, rollOnMiss: effectiveOnFailure(source.action).roll, earlyHalves: model.plan?.draw?.early ?? 0, drop },
      dice,
    );
    if (this.#cancelled) return "stopped";
    this.#committing = true;

    // What was actually performed: Tests, hits, rounds, release.
    const performed = { tests: execution.rows.length, succeeded: execution.rows.filter((r) => r.result.hit).length };
    const spend = spendFor(source, performed, execution.roundsFired, isThrown && execution.rows.length > 0);
    const fired = model.rows.slice(0, execution.rows.length).flatMap((r) => r.rounds).filter((r) => r.position !== null);
    const attack = projectedAttack(source)!;
    const sources: DeliverySource[] = deliverySources(attack, fired);
    const events: TestEvent[] = execution.rows.map((row, i) => ({
      test: row.index + 1,
      outcome: row.result.outcome,
      critical: row.result.critical,
      targets: [row.target?.id ?? null],
      rounds: (model.rows[i]?.rounds ?? []).map((r) => r.position).filter((p): p is number => p !== null),
    }));
    const distinct = [...new Set(execution.rows.map((r) => r.target?.id ?? null))];
    const { apply, pending } = immediateDeliveries(sources, events, distinct);
    await writeSpend(source, spend);
    const deliveries = await applyDeliveries(source, apply, pending, this.#speaker.token);

    const damage = inputs.input.rounds.find((r) => r.standard)?.damage ?? inputs.input.attackRound.damage;
    const details: string[] = [];
    if (w && w.toHit) details.push(`${game.i18n.localize(`${P}.wielding`)} ${signed(w.toHit)}`);
    if (damageOverride.trim() || pierceOverride.trim()) details.push(game.i18n.format(`${P}.overrideDetail`, { formula: damageOverride || "—", pierce: pierceOverride || "—" }));
    const meta: ActionCardMeta = cardMeta(source, {
      testLabel: testLabel(inputs.option),
      modeLabel: model.mode?.label ?? null,
      timeLabel: game.i18n.localize(`${P}.lengths.${this.#state.attack.length}`),
      standard: damage ? { formula: payloadFormula(damage), pierce: damage.pierce } : null,
      resources: spend.lines,
      deliveries,
      details,
    });
    const view = attackCardView(meta, execution, planned.length, gameText());
    await postActionCard(view, dice.rolls, this.#speaker, this.#state.mode, source);
    return "posted";
  }

  async #runOther(source: UseSource, shown: string | null): Promise<"posted" | "changed" | "stopped"> {
    const { option, test } = this.#otherSelection(source);
    if (this.#signature(null, test ?? { value: null }) !== shown) return "changed";
    if (option && test?.value == null) return "changed";
    const derivation = source.actor.derivation!;
    const authored = source.action.damage ? payloadDamage(source.action.damage, derivation.characteristics.scope) : null;
    const failure = effectiveOnFailure(source.action);
    const plan = otherPlan(authored, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride }, failure);
    if (plan.payload === "invalid") return "changed";
    const dice = nativeDice();
    const result = option && test?.value != null
      ? resolveAttackTest(await dice.d100("test"), { ordinary: test.value, target: test.value, called: false }, option.critical, option.basis.type === "characteristic" ? (derivation.characteristics.characteristics[option.basis.characteristic].mod.value ?? null) : null)
      : null;
    const success = !result || result.outcome === "success";
    const rolls = plan.payload && (success || failure.roll);
    let payloadResult = null;
    if (rolls && plan.payload) {
      const values = plan.payload.count > 0 ? await dice.damage(plan.payload.count, DIE_FACES[plan.payload.die]) : [];
      payloadResult = damageResult({ dice: values, die: plan.payload.die, base: plan.payload.base, pierce: plan.payload.pierce, specialDamage: 0, diceMinimum: null, critical: false, earlyHalves: 0, band: "full", pierceOverride: null });
    }
    if (this.#cancelled) return "stopped";
    this.#committing = true;
    const targets = userTargets(speakerToken(source.actor));
    const spend = spendFor(source, { tests: result ? 1 : 0, succeeded: success ? 1 : 0 }, 0, false);
    const sources: DeliverySource[] = effectiveDeliveries(source.action).map((d) => ({ ...d, origin: "action", source: source.action.name, round: null }));
    const events: TestEvent[] = result ? [{ test: 1, outcome: result.outcome, critical: result.critical, targets: targets.length ? targets.map((t) => t.id) : [null], rounds: [] }] : [];
    const { apply, pending } = immediateDeliveries(sources, events, targets.map((t) => t.id));
    await writeSpend(source, spend);
    const deliveries = await applyDeliveries(source, apply, pending, this.#speaker.token);
    const healing = source.action.type === "healing";
    const meta = cardMeta(source, { testLabel: option ? testLabel(option) : null, resources: spend.lines, deliveries });
    const overridden = this.#state.attack.damageOverride.trim() !== "";
    const view = otherCardView(
      meta,
      {
        test: result && option ? { name: testLabel(option), roll: result.roll, target: result.target, outcome: result.outcome, critical: result.critical, degrees: result.degrees, margin: result.margin, contributions: test?.contributions ?? [] } : null,
        payload: plan.payload
          ? payloadResult
            ? { rolled: true, healing, formula: payloadFormula(plan.payload), original: overridden && authored ? payloadFormula(authored) : null, damage: payloadResult, shared: targets.length > 1 }
            : { rolled: false, healing }
          : null,
        recipients: targets.map((t) => ({ name: t.name, img: t.img, distance: t.measured, state: null })),
        self: /^\s*self\s*$/i.test(source.action.target),
      },
      gameText(),
    );
    await postActionCard(view, dice.rolls, this.#speaker, this.#state.mode, source);
    return "posted";
  }
}

const FAMILY_THROWN = new Set(["thrownAttack"]);

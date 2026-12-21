import { type ActionCardMeta, areaShapeText, attackCardView, audienceSplit, cardAreas, contributionRows, otherCardView, tooltip, withheldCardView } from "../../chat/action-card-view.js";
import { evaluateFormula } from "../../derivation/formula.js";
import { effectiveTemplate } from "../../items/action-authoring.js";
import { type Area, type Candidate, type Point, coverage, distance, offset } from "../../execution/area.js";
import { type Aim, type AreaPlan, type AreaSlot, type FinalArea, type Landing, type PlannedChild, type Projectile, areaSlots, finalAreas, landing, moveLanding, needsLanding, placementFor, plannedArea, projectileArea, restoreLanding, slotKey, templateCount } from "../../execution/area-use.js";
import { scatterDice } from "../../execution/scatter.js";
import { type SceneFrame, canCreateRegions, canPreview, candidates as sceneCandidates, createRegions, pickAim, sceneFrame, shooterPoint, shooterToken } from "./area-placement.js";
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
import { type DeliverySource, type TestEvent, attackEvent, immediateDeliveries } from "../../execution/deliveries.js";
import { type ActionLength, affordTests } from "../../execution/firing-plan.js";
import { otherPlan, otherTest, payloadDamage, payloadFormula } from "../../execution/other-use.js";
import { applyDeliveries, cardMeta, nativeDice, postActionCard, postWithheldCard, releasable, resolutionInput, spendFor, writeSpend } from "../../execution/run-action.js";
import { type RecipientRef, attackResolution, audienceResolution, otherResolution } from "../../execution/resolution.js";
import { scatterDirections } from "../../execution/scatter-direction.js";
import { type Grip, GRIPS, GRIP_TO_HIT, type ThrowResult, throwDistance } from "../../execution/thrown.js";
import { type AttackInputs, type UseSource, attackInputs, capacityPools, deliverySources, projectedAttack, speakerToken, useSource, userTargets } from "../../execution/use-context.js";
import type { WeaponData } from "../../items/weapon.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { type CharacteristicId, isCharacteristicId } from "../../characteristic.js";
import { type ActionTest, actionTest, choiceStands } from "../../execution/test-choice.js";
import { testActorView } from "./test-flow.js";

const P = "DOS100.actionUse";

type Option = { value: string; label: string };

export type ActionUseState = {
  testId: string | null;
  // The chosen Characteristic of a Skill option and any Education (null:
  // the option's default), kept only while they stand.
  characteristic: CharacteristicId | null;
  education: string | null;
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

const tenth = (value: number) => Math.round(value * 10) / 10;

// What an Attack's area needs now (19.6): the Scene's frame (null when it
// doesn't measure in metres), the shooter's centre, every token an area
// could catch, and the geometry of the first projectile to be fired.
type AreaCandidate = Candidate & { name: string; friendly: boolean; hidden: boolean; tokenUuid: string; actorUuid: string | null };
type AreaContext = {
  frame: SceneFrame | null;
  shooter: Point | null;
  // The shooter's token, to re-read the candidates live.
  shooterToken: string | null;
  candidates: AreaCandidate[];
  plan: AreaPlan;
  origin: "user" | "selectedPoint";
  scatter: "automatic" | "onMiss" | "never";
  // The preview's shape: the first area any planned child places.
  area: Area | null | "invalid";
  // The template's count of areas per applicable payload, and every area
  // the plan may place, each aimable on its own.
  count: number;
  slots: AreaSlot[];
};

// A rolled use waiting on its scattered landings (19.6). Its dice, spend
// and Effects are done; only the card and the Scene's areas remain.
// `direct` lands a scatter that waited on the GM's direction; `directed`
// records that a direction was given by hand.
type Review = {
  landings: Landing[];
  finish: (landings: Landing[], directed: boolean) => Promise<void>;
  direct: (index: number, face: number) => Landing;
  directed: boolean;
};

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
  // The intended point, in the Scene's metres (one aim per use, shared by
  // every projectile), and the facing of a directional shape.
  #aim: Aim | null = null;
  // Range and facing typed by hand (no canvas, or a correction).
  #aimRange = "";
  #aimFacing = "";
  // Areas given their own aim, by slot key; the rest reuse the shared one.
  #slotAims = new Map<string, Aim>();
  #review: Review | null = null;
  #finishing: Promise<void> | null = null;
  #moves = new Map<number, { metres: string; bearing: string }>();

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
      characteristic: null,
      education: null,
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

  // The selected option and its base through the 19.2 resolver.
  #test(source: UseSource): { option: TestOption; test: ActionTest } | null {
    const tests = effectiveTests(source.action);
    const option = tests.find((t) => t.id === this.#state.testId) ?? tests[0];
    if (!option) return null;
    const view = testActorView(source.actor);
    // Without a prepared view the option exists but doesn't resolve.
    if (!view) return { option, test: { characteristics: [], characteristic: null, educations: [], education: null, base: null } };
    return { option, test: actionTest(view, option, { characteristic: this.#state.characteristic, education: this.#state.education }) };
  }

  // The Test's label: a Skill names the Characteristic it's tested with.
  #testLabel(option: TestOption, test: ActionTest | null): string {
    const label = testLabel(option);
    if (option.basis.type !== "skill" || !test?.characteristic) return label;
    return `${label} (${game.i18n.localize(`DOS100.characteristic.${test.characteristic}.abbr`)})`;
  }

  // The Characteristic and Education selects, and the Test's notes.
  #testControls(test: ActionTest | null): Record<string, unknown> {
    if (!test) return { characteristicOptions: null, educationOptions: null, testNotes: [] };
    return {
      characteristicOptions: test.characteristics.length > 1 ? test.characteristics.map((id) => ({ value: id, label: game.i18n.localize(`DOS100.characteristic.${id}.abbr`) })) : null,
      characteristic: test.characteristic ?? "",
      educationOptions: test.educations.length ? test.educations.map((e) => ({ value: e.identifier, label: `${e.name} ${signed(e.bonus)}` })) : null,
      education: test.education ?? "",
      testNotes: (test.base?.notes ?? []).map((n) => `${n.source}: ${n.text}`),
    };
  }

  #attack(source: UseSource): { inputs: AttackInputs; model: AttackUseModel } | null {
    const attack = projectedAttack(source);
    if (!attack) return null;
    const chosen = this.#test(source);
    const text = gameText();
    const labels = derivationLabels(text);
    const generic = game.i18n.localize(`${P}.genericLocations`).split(",").map((s) => s.trim()).filter(Boolean);
    const targets = userTargets(speakerToken(source.actor));
    const inputs = attackInputs(
      source,
      attack,
      { testId: this.#state.testId, hands: this.#state.hands, braced: this.#state.braced, dual: this.#state.dual, arms: this.#state.arms, maxRounds: 400, base: chosen?.test.base ?? null },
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

  // ── Areas (19.6) ──────────────────────────────────────────────────────

  #areaContext(source: UseSource, computed: { inputs: AttackInputs; model: AttackUseModel }): AreaContext | null {
    const { inputs, model } = computed;
    if (inputs.input.family === "melee") return null;
    const template = effectiveTemplate(source.action);
    const scope = source.actor.derivation!.characteristics.scope;
    const evaluate = (formula: string) => {
      if (formula.trim() === "") return null;
      const result = evaluateFormula(formula, scope);
      return result.ok ? result.value : null;
    };
    const thrown = source.action.type === "thrownAttack";
    const plan: AreaPlan = { template, evaluate, spread: !!inputs.input.spread, thrown };
    // Every planned child's own area, so a volley whose explosive round
    // comes later still places it.
    const fallback = inputs.input.rounds[0]?.radii ?? inputs.input.attackRound.radii ?? { blast: null, kill: null };
    const children: PlannedChild[] = model.rows.length
      ? model.rows.flatMap((row, i) => (row.rounds.length ? row.rounds : [null]).map((round, j) => ({ test: i + 1, hit: j + 1, area: projectileArea(plan, round?.radii ?? inputs.input.attackRound.radii ?? fallback) })))
      : [{ test: 1, hit: 1, area: projectileArea(plan, fallback) }];
    const area = plannedArea(children);
    const count = templateCount(plan);
    const scatters = template.scatter === "onMiss" || (template.scatter === "automatic" && (thrown || area !== null));
    if (area === null && !scatters) return null;
    const frame = sceneFrame();
    const onScene = frame ? shooterToken(frame, source.actor, this.#speaker.token?.id ?? speakerToken(source.actor)?.id ?? null) : null;
    return {
      frame,
      shooter: frame ? shooterPoint(frame, onScene) : null,
      shooterToken: onScene,
      candidates: frame ? sceneCandidates(frame, onScene) : [],
      plan,
      origin: template.origin,
      scatter: template.scatter,
      area: count === null ? "invalid" : area,
      count: count ?? 1,
      slots: areaSlots(children, count ?? 1),
    };
  }

  // A throw's distance at the given Degrees of Failure (null when the
  // Action isn't a throw), with the mass it was computed from.
  #throw(source: UseSource, inputs: AttackInputs, degreesOfFailure: number): { result: ThrowResult; kg: number } | null {
    if (source.action.type !== "thrownAttack") return null;
    const weapon = source.item.system as Partial<WeaponData> & { weight?: { actual?: number; assembled?: number } };
    const kg = weapon.weight?.assembled ?? weapon.weight?.actual ?? 0;
    const carry = (source.actor.derivation?.load.thresholds?.base.carry as { value?: number | null } | undefined)?.value ?? null;
    const result = throwDistance({ strengthModifier: inputs.strength.modifier, mythicStrength: inputs.strength.mythic, kilograms: kg, grip: this.#state.grip, oneHandHeavy: this.#state.hands === 1 && !!inputs.wield && !["dualWield", "oneHanded"].includes(inputs.wield.effective), degreesOfFailure, carryWeight: carry });
    return { result, kg };
  }

  // A released throw's revised reach: refused at these Degrees of Failure
  // (it can't carry that far), it falls at the thrower's feet; it never
  // becomes unlimited. Null only for something that isn't a throw.
  #throwRange(source: UseSource, inputs: AttackInputs, degreesOfFailure: number): number | null {
    const thrown = this.#throw(source, inputs, degreesOfFailure);
    if (!thrown) return null;
    return thrown.result.ok ? thrown.result.metres : 0;
  }

  // Who used it, by token when there is one.
  #shooterRef(source: UseSource): RecipientRef {
    const token = (this.#speaker.token ?? speakerToken(source.actor)) as unknown as { uuid?: string; name?: string | null } | null;
    return { tokenUuid: token?.uuid ?? "", actorUuid: source.actor.uuid, name: token?.name ?? source.actor.name ?? "" };
  }

  // An area's own aim, or the shared one.
  #aimFor(context: AreaContext, key: string): Aim | null {
    return this.#slotAims.get(key) ?? this.#currentAim(context);
  }

  // The shared aim, from the picker or from the typed range and facing.
  #currentAim(context: AreaContext): Aim | null {
    if (this.#aim) return this.#aim;
    const range = Number(this.#aimRange);
    const facing = Number(this.#aimFacing || "0");
    if (this.#aimRange.trim() === "" || !Number.isFinite(range) || range < 0 || !Number.isFinite(facing) || !context.shooter) return null;
    return { point: offset(context.shooter, facing, range), direction: ((facing % 360) + 360) % 360 };
  }

  #recipientRows(context: AreaContext, area: Area, aim: Aim, final = false): Record<string, unknown> {
    const placement = placementFor(context.origin, context.shooter, aim.point, aim.direction);
    if (!placement) return { count: "", rows: [], warnings: [] };
    const includeSelf = area.kind === "radii" || context.origin !== "user";
    const caught = coverage(area, placement, context.candidates, { includeSelf }).sort((a, b) => a.distance - b.distance);
    const byId = new Map(context.candidates.map((c) => [c.id, c]));
    const warnings: string[] = [];
    if (caught.some((c) => byId.get(c.id)?.self)) warnings.push(game.i18n.localize(`${P}.area.self`));
    if (caught.some((c) => byId.get(c.id)?.friendly)) warnings.push(game.i18n.localize(`${P}.area.friendly`));
    return {
      count: game.i18n.format(`${P}.area.${final ? "final" : "projected"}`, { count: String(caught.length) }),
      rows: caught.map((c) => ({ id: c.id, name: byId.get(c.id)?.name ?? c.id, zone: c.zone, zoneLabel: game.i18n.localize(`DOS100.actionCard.area.zone.${c.zone}`), distance: String(tenth(c.distance)) })),
      warnings,
    };
  }

  #areaView(source: UseSource, context: AreaContext): Record<string, unknown> {
    const notices: string[] = [];
    if (!context.frame) notices.push(game.i18n.localize(`${P}.area.noScene`));
    else if (!context.shooter) notices.push(game.i18n.localize(`${P}.area.noShooter`));
    else if (!canPreview()) notices.push(game.i18n.localize(`${P}.area.noCanvas`));
    if (context.frame && context.area && !canCreateRegions()) notices.push(game.i18n.localize(`${P}.area.noRegions`));
    const area = context.area === "invalid" ? null : context.area;
    const aim = this.#currentAim(context);
    const range = aim && context.shooter ? String(tenth(distance(context.shooter, aim.point))) : this.#aimRange;
    const facing = aim ? String(Math.round(aim.direction ?? 0)) : this.#aimFacing;
    const shape = area ? areaShapeText(area, gameText()) : "";
    return {
      shape,
      notices,
      range,
      facing,
      facingShown: !!context.shooter,
      canPlace: !!context.frame && !!context.shooter && canPreview(),
      placeLabel: game.i18n.localize(`${P}.area.${aim ? "reposition" : "place"}`),
      status: aim ? null : game.i18n.localize(`${P}.area.notSet`),
      recipients: area && aim && context.frame ? this.#recipientRows(context, area, aim) : null,
      // Several areas: each reuses the shared aim unless aimed on its own.
      slots: context.slots.length > 1 && context.frame && context.shooter && canPreview() ? context.slots.map((slot) => this.#slotView(context, slot)) : [],
      // Spread at Point Blank normally stops in its first target.
      pointBlank: context.plan.spread && source.action.type !== "thrownAttack" ? game.i18n.localize(`${P}.area.pointBlank`) : null,
    };
  }

  #slotView(context: AreaContext, slot: AreaSlot): Record<string, unknown> {
    const own = this.#slotAims.get(slot.key);
    const name = game.i18n.format(`${P}.area.landing`, { test: String(slot.test), hit: String(slot.hit) }) + (context.count > 1 ? ` · ${game.i18n.format(`${P}.area.part`, { part: String(slot.part) })}` : "");
    return {
      key: slot.key,
      name,
      own: !!own,
      summary: own && context.shooter
        ? game.i18n.format(`${P}.area.ownAim`, { range: String(tenth(distance(context.shooter, own.point))), facing: String(Math.round(own.direction ?? 0)) })
        : game.i18n.localize(`${P}.area.sharedAim`),
      placeLabel: game.i18n.format(`${P}.area.${own ? "reaimSlot" : "aimSlot"}`, { name }),
      clearLabel: game.i18n.format(`${P}.area.shareSlot`, { name }),
    };
  }

  #aimKey(): string {
    const a = this.#aim;
    const own = [...this.#slotAims].map(([k, s]) => `${k}@${s.point.x},${s.point.y},${s.direction}`).join(",");
    return `|aim:${a ? `${a.point.x},${a.point.y},${a.direction}` : ""}|${this.#aimRange}|${this.#aimFacing}|${own}`;
  }

  // A fingerprint of what the player confirms by rolling.
  #signature(model: AttackUseModel | null, other: { value: number | null } | null): string {
    if (other) return `o:${other.value}`;
    if (!model) return "";
    return model.rows.map((r) => `${r.target}|${r.math?.target}|${r.rounds.map((x) => x.position).join(".")}`).join(";");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    const source = this.#source;
    const view = this.#review ? this.#reviewView(this.#review) : source ? (ATTACK_ACTION_TYPES.has(source.action.type) ? this.#attackView(source) : this.#otherView(source)) : null;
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
    this.#shown = this.#signature(model, null) + this.#aimKey();
    const text = gameText();
    const areaContext = this.#areaContext(source, computed);
    const fires = input.roundsAvailable !== null;
    const isThrown = source.action.type === "thrownAttack";
    // An empty plan with a known limit is named below, not as "reload".
    const exhausted = model.limitedBy !== null && model.rows.length === 0;
    const problems = model.problems.filter((p) => p !== "missingTarget" && !(exhausted && p === "noCapacity")).map((p) => game.i18n.localize(`${P}.problem.${p}`));
    const warnings: string[] = [];
    if (model.problems.includes("missingTarget")) problems.push(game.i18n.localize(`${P}.problem.missingTarget`));
    if (inputs.wield?.blocked) problems.push(game.i18n.localize(`${P}.problem.${inputs.wield.blocked}`));
    if (isThrown && !releasable(source)) problems.push(game.i18n.localize(`${P}.problem.noStock`));
    if (areaContext?.area === "invalid") problems.push(game.i18n.localize(`${P}.area.invalid`));
    // A plan cut short (or emptied) by a pool or the rounds says which.
    if (model.limitedBy && model.rows.length < model.requested) {
      const by = game.i18n.localize(`${P}.limitedBy.${model.limitedBy}`);
      if (model.rows.length > 0) warnings.push(game.i18n.format(`${P}.limited`, { from: String(model.requested), to: String(model.rows.length), by }));
      else problems.push(game.i18n.format(`${P}.exhausted`, { by }));
    }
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

    // Thrown distance at 0 DoF. An object that can't be thrown at all
    // can't be released: the refusal blocks Roll.
    let thrown: string | null = null;
    const throwCheck = this.#throw(source, inputs, 0);
    if (throwCheck) {
      const { result, kg } = throwCheck;
      thrown = result.ok ? game.i18n.format(`${P}.throwRange`, { metres: String(Math.floor(result.metres)), kg: String(kg) }) : game.i18n.localize(`${P}.throwRefused.${result.reason}`);
      if (!result.ok) problems.push(thrown);
      else if (model.rows.some((r) => r.distance !== null && r.distance > result.metres)) warnings.push(game.i18n.localize(`${P}.beyondThrow`));
    }

    const damage = input.attackRound.damage ?? input.rounds[0]?.damage ?? null;
    const overrideResult = overriddenDamage(damage, this.#state.attack.damageOverride, this.#state.attack.pierceOverride);
    const tests = model.rows.length;
    const rounds = model.roundsFired;
    const supply = fires ? game.i18n.format(`${P}.supply`, { before: String(input.roundsAvailable), after: String(Math.max(0, (input.roundsAvailable ?? 0) - rounds)) }) : null;
    const mode = model.mode;
    const custom = this.#state.attack.length === "custom";
    const ready = model.ready && !inputs.wield?.blocked && overrideResult !== "invalid" && !(isThrown && !releasable(source)) && throwCheck?.result.ok !== false && areaContext?.area !== "invalid";
    const base = input.base.value;
    const chosen = this.#test(source);
    const label = this.#testLabel(inputs.option, chosen?.test ?? null);
    return {
      ...this.#testControls(chosen?.test ?? null),
      kind: "attack",
      eyebrow: `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}`,
      title: source.action.name,
      supply,
      notice: this.#notice,
      base: { text: base === null ? "—" : String(base), tip: tooltip([label, base === null ? "—" : String(base)], contributionRows([...input.base.contributions, ...input.adjustments], text)), label },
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
      area: areaContext ? this.#areaView(source, areaContext) : null,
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

  // The landing review (19.6): each scattered projectile's aim, roll and
  // proposed landing, its correction, and who the final areas catch.
  #reviewContext: AreaContext | null = null;

  // The Scene's tokens as they are now: whoever moved, appeared or left
  // since the roll. The landings themselves never move.
  static #live(context: AreaContext): AreaContext {
    return context.frame ? { ...context, candidates: sceneCandidates(context.frame, context.shooterToken) } : context;
  }

  #reviewView(review: Review): Record<string, unknown> {
    const context = this.#reviewContext ? ActionUseDialog.#live(this.#reviewContext) : null;
    const text = gameText();
    const areas = context ? finalAreas(review.landings, { origin: context.origin }, context.shooter, context.candidates) : [];
    const names = new Map((context?.candidates ?? []).map((c) => [c.id, c.name]));
    const cards = cardAreas(areas, names, this.#wfm, text);
    const source = this.#source;
    return {
      kind: "review",
      review: true,
      eyebrow: source ? `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}` : "",
      title: game.i18n.localize(`${P}.area.review`),
      base: { text: "", tip: "", label: "" },
      notice: this.#notice,
      hint: game.i18n.localize(`${P}.area.reviewHint`),
      directionHint: review.landings.some((l) => l.awaiting) ? game.i18n.localize(`${P}.area.noGmDirection`) : null,
      landings: review.landings.map((l, i) => {
        const draft = this.#moves.get(i) ?? { metres: "", bearing: "" };
        return {
          index: i,
          title: cards[i]?.title ?? "",
          lines: cards[i]?.lines ?? [],
          recipients: cards[i]?.recipients ?? [],
          empty: cards[i]?.empty ?? null,
          scattered: !!l.scatter,
          awaiting: !!l.awaiting,
          directionLabel: game.i18n.localize(`${P}.area.gmDirectionDie`),
          directionOptions: Array.from({ length: 10 }, (_, f) => ({ value: String(f + 1), label: String(f + 1) })),
          moved: l.moved,
          canPick: !!context?.frame && canPreview(),
          metres: draft.metres,
          bearing: draft.bearing,
          offsetLabel: game.i18n.format(`${P}.area.offset`, { name: game.i18n.format(`${P}.area.landing`, { test: String(l.test), hit: String(l.hit) }) }),
        };
      }),
      problems: [],
      warnings: [],
      rows: [],
      ready: true,
      rollLabel: game.i18n.localize(`${P}.area.confirm`),
    };
  }

  #wfm = false;

  // The pool a Healing or Other use can't afford even once (per use or
  // per Test, from what it holds now), or null.
  #otherShortfall(source: UseSource): "item" | "action" | "charge" | "rounds" | null {
    const allowed = affordTests(1, capacityPools(source));
    return allowed.units < 1 ? (allowed.limitedBy ?? "action") : null;
  }

  #otherSelection(source: UseSource): { option: TestOption | null; resolved: ActionTest | null; test: { value: number | null; contributions: { label: string; value: number }[] } | null } {
    // An Action with Tests is always used through one of them; only an
    // untested Action has no Test.
    const chosen = this.#test(source);
    if (!chosen) return { option: null, resolved: null, test: null };
    const derivation = source.actor.derivation!;
    const test = otherTest(chosen.option, chosen.test.base, derivation.characteristics, this.#state.attack.situational, { bonus: game.i18n.localize(`${P}.math.bonus`), situational: game.i18n.localize(`${P}.math.situational`) });
    return { option: chosen.option, resolved: chosen.test, test };
  }

  #otherView(source: UseSource): Record<string, unknown> {
    const text = gameText();
    const { option, resolved, test } = this.#otherSelection(source);
    this.#shown = this.#signature(null, test ?? { value: null });
    const label = option ? this.#testLabel(option, resolved) : "";
    const derivation = source.actor.derivation!;
    const authored = source.action.damage ? payloadDamage(source.action.damage, derivation.characteristics.scope) : null;
    const plan = otherPlan(authored, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride }, effectiveOnFailure(source.action));
    const healing = source.action.type === "healing";
    const targets = userTargets(speakerToken(source.actor));
    const problems: string[] = [];
    if (option && test?.value === null) problems.push(game.i18n.localize(`${P}.problem.unresolved`));
    if (plan.payload === "invalid") problems.push(game.i18n.localize(`${P}.problem.invalidFormula`));
    const short = this.#otherShortfall(source);
    if (short) problems.push(game.i18n.format(`${P}.exhausted`, { by: game.i18n.localize(`${P}.limitedBy.${short}`) }));
    const base = test?.value ?? null;
    return {
      ...this.#testControls(resolved),
      kind: "other",
      eyebrow: `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}`,
      title: source.action.name,
      supply: null,
      notice: this.#notice,
      base: option
        ? { text: base === null ? "—" : String(base), tip: tooltip([label, base === null ? "—" : String(base)], contributionRows(test?.contributions ?? [], text)), label }
        : { text: "—", tip: "", label: game.i18n.localize(`${P}.noTest`) },
      testOptions: this.#testOptions(source, false),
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
      // Token hooks re-read who an area catches: a preview or a pending
      // review never shows a stale recipient.
      const tokens = new Set(["targetToken", "refreshToken", "createToken", "updateToken", "deleteToken"]);
      for (const hook of ["updateActor", "createItem", "updateItem", "deleteItem", ...tokens])
        this.#hooks.push([hook, Hooks.on(hook, (document: unknown) => {
          if (tokens.has(hook)) return refresh();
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
    // Closing a pending review confirms the landings as they stand: the
    // dice are rolled and spent, so there is no free reroll.
    if (this.#review) {
      await this.#confirmReview();
      return this;
    }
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
        state.characteristic = null;
        state.education = null;
        break;
      case "characteristic":
        state.characteristic = isCharacteristicId(el.value) ? el.value : null;
        state.education = null;
        break;
      case "education":
        state.education = el.value === "" ? null : el.value;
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
      case "aimRange":
      case "aimFacing": {
        // Typing replaces a picked aim with the typed range and facing.
        if (this.#aim) {
          const context = this.#context();
          if (context?.shooter) {
            this.#aimRange = String(tenth(distance(context.shooter, this.#aim.point)));
            this.#aimFacing = String(Math.round(this.#aim.direction ?? 0));
          }
          this.#aim = null;
        }
        if (el.name === "aimRange") this.#aimRange = el.value;
        else this.#aimFacing = el.value;
        this.#rangeToAim(this.#context());
        break;
      }
      case "direction": {
        // The GM's direction, given at the table with no GM connected.
        const i = Number(el.dataset.landing);
        const face = Number(el.value);
        const review = this.#review;
        if (!review || !review.landings[i]?.awaiting || !Number.isInteger(face) || face < 1 || face > 10) return;
        review.landings[i] = review.direct(i, face);
        review.directed = true;
        this.#notice = null;
        break;
      }
      case "moveMetres":
      case "moveBearing": {
        const i = Number(el.dataset.landing);
        const draft = this.#moves.get(i) ?? { metres: "", bearing: "" };
        if (el.name === "moveMetres") draft.metres = el.value;
        else draft.bearing = el.value;
        this.#moves.set(i, draft);
        return;
      }
      default:
        return;
    }
    this.#rerender(el.id ? `#${CSS.escape(el.id)}` : el.dataset.row !== undefined ? `[name='${el.name}'][data-row='${el.dataset.row}']` : `[name='${el.name}']`);
  }

  #context(): AreaContext | null {
    const source = this.#source;
    const computed = source ? this.#attack(source) : null;
    return source && computed ? this.#areaContext(source, computed) : null;
  }

  // An aim at a point gives every Test its range to that point; a shape
  // anchored on the user keeps each target's own range.
  #rangeToAim(context: AreaContext | null): void {
    if (!context || context.origin === "user") return;
    const aim = this.#currentAim(context);
    const range = aim && context.shooter ? String(tenth(distance(context.shooter, aim.point))) : this.#aimRange.trim();
    if (range === "") return;
    this.#state.attack.rows = this.#state.attack.rows.map((r) => ({ ...r, distance: range }));
  }

  // Aims the shared point, or one area's own (`slot`).
  async #place(slot: string | null = null): Promise<void> {
    const context = this.#context();
    if (!context?.frame || !context.shooter || !canPreview()) return;
    const area = context.area === "invalid" ? null : context.area;
    const start = slot ? this.#aimFor(context, slot) : this.#currentAim(context);
    const focus = slot ? `[data-place-slot='${slot}']` : "[data-place]";
    const result = await this.#pick(context, area, start ? { point: start.point, direction: start.direction ?? 0 } : null);
    if (!result) return this.#rerender(focus);
    if (slot) {
      this.#slotAims.set(slot, { point: result.point, direction: result.direction });
      return this.#rerender(focus);
    }
    this.#aim = { point: result.point, direction: result.direction };
    this.#aimRange = "";
    this.#aimFacing = "";
    this.#rangeToAim(context);
    this.#rerender("[data-place]");
  }

  // The local preview, with this window out of the way and its draft
  // kept. Nothing is written or broadcast.
  async #pick(context: AreaContext, area: Area | null, start: { point: Point; direction: number } | null): Promise<{ point: Point; direction: number } | null> {
    const app = this as unknown as { minimize(): Promise<void>; maximize(): Promise<void> };
    await app.minimize();
    try {
      const l = (key: string) => game.i18n.localize(`${P}.area.${key}`);
      return await pickAim({
        frame: context.frame!,
        area,
        shooter: context.shooter,
        origin: context.origin,
        candidates: context.candidates,
        start,
        labels: { accept: l("accept"), cancel: l("cancel"), left: l("left"), right: l("right"), hint: l("hint"), toolbar: l("toolbar") },
      });
    } finally {
      if (this.rendered) await app.maximize();
    }
  }

  async #moveLanding(index: number): Promise<void> {
    const review = this.#review;
    const context = this.#reviewContext;
    const current = review?.landings[index];
    if (!review || !current) return;
    let to: Point | null = null;
    if (context?.frame && canPreview()) {
      const picked = await this.#pick(context, current.area, { point: current.final, direction: current.scatter?.ok ? current.scatter.heading : 0 });
      to = picked?.point ?? null;
    } else {
      // By hand: metres toward a bearing from the rolled landing.
      const draft = this.#moves.get(index);
      const metres = Number(draft?.metres);
      const bearing = Number(draft?.bearing || "0");
      const from = current.scatter?.ok ? current.scatter.landing : current.aim;
      if (draft && draft.metres.trim() !== "" && Number.isFinite(metres) && Number.isFinite(bearing)) to = offset(from, bearing, metres);
    }
    if (to && this.#review === review) review.landings[index] = moveLanding(current, to);
    this.#rerender(`[data-move='${index}']`);
  }

  // A distance typed for a target is that target's distance in every row.
  #setDistance(row: number, value: string): void {
    const rows = this.#state.attack.rows;
    const target = rows[row]?.target ?? null;
    this.#state.attack.rows = rows.map((r, i) => (i === row || (target !== null && r.target === target) ? { ...r, distance: value } : r));
  }

  #onClick(event: Event): void {
    const area = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-place], button[data-place-slot], button[data-share-slot], button[data-move], button[data-restore-landing]");
    if (area) {
      if (area.dataset.place !== undefined) void this.#place();
      else if (area.dataset.placeSlot !== undefined) void this.#place(area.dataset.placeSlot);
      else if (area.dataset.shareSlot !== undefined) {
        this.#slotAims.delete(area.dataset.shareSlot);
        this.#rerender(`[data-place-slot='${area.dataset.shareSlot}']`);
      }
      else if (area.dataset.move !== undefined) void this.#moveLanding(Number(area.dataset.move));
      else if (this.#review) {
        const i = Number(area.dataset.restoreLanding);
        const l = this.#review.landings[i];
        if (l) this.#review.landings[i] = restoreLanding(l);
        this.#rerender(`[data-move='${i}']`);
      }
      return;
    }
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

  async #confirmReview(): Promise<void> {
    const review = this.#review;
    if (!review) return;
    // Nothing lands until the GM has given every direction.
    if (review.landings.some((l) => l.awaiting)) {
      this.#notice = game.i18n.localize(`${P}.area.awaitingDirection`);
      if (this.rendered) await this.render();
      return;
    }
    this.#finishing ??= (async () => {
      this.#committing = true;
      try {
        await review.finish(review.landings, review.directed);
      } catch (error) {
        console.error("100DOS | Action use failed", error);
        ui.notifications?.error(game.i18n.localize(`${P}.failed`));
      } finally {
        this.#review = null;
        this.#committing = false;
      }
    })();
    await this.#finishing;
    await this.settle(true);
  }

  async #submit(): Promise<void> {
    if (this.#review) return this.#confirmReview();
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
      if (posted === "review") {
        this.#committing = false;
        this.#pending = false;
        this.#notice = null;
        await this.render();
        return;
      }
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

  async #runAttack(source: UseSource, shown: string | null): Promise<"posted" | "changed" | "stopped" | "review"> {
    const computed = this.#attack(source);
    if (!computed || !computed.model.ready || computed.inputs.wield?.blocked) return "changed";
    const { inputs, model } = computed;
    if (this.#signature(model, null) + this.#aimKey() !== shown) return "changed";
    const chosen = this.#test(source);
    if (!chosen || !choiceStands(chosen.test, { characteristic: this.#state.characteristic, education: this.#state.education })) return "changed";
    const areaContext = this.#areaContext(source, computed);
    if (areaContext?.area === "invalid") return "changed";
    const isThrown = source.action.type === "thrownAttack";
    if (isThrown && !releasable(source)) return "changed";
    if (this.#throw(source, inputs, 0)?.result.ok === false) return "changed";
    const damageOverride = this.#state.attack.damageOverride;
    const pierceOverride = this.#state.attack.pierceOverride;
    const override = (damage: RoundDamage | null): RoundDamage | null => {
      const next = overriddenDamage(damage, damageOverride, pierceOverride);
      return next === "invalid" ? damage : next;
    };
    const planned = plannedAttacks(model, inputs.input, override, { dice: damageOverride.trim() !== "", pierce: pierceOverride.trim() !== "" });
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
    // Who each hit reached: its Test's target, or, for a hit with an area,
    // that area's final coverage (after Scatter and corrections). An area
    // whose coverage isn't known is left for manual resolution (null).
    const deliver = async (areas: FinalArea[] | null, areaHits: ReadonlySet<string>) => {
      // A hit's areas (the template's count of them), placed or not.
      const covered = new Map<string, FinalArea[]>();
      for (const a of areas ?? []) {
        const key = `${a.landing.test}.${a.landing.hit}`;
        covered.set(key, [...(covered.get(key) ?? []), a]);
      }
      const events: TestEvent[] = execution.rows.map((row, i) =>
        attackEvent(row.index + 1, row.result.outcome, row.result.critical, row.hits.map((hit, j) => {
          const key = `${row.index + 1}.${j + 1}`;
          const placed = (covered.get(key) ?? []).filter((a) => a.placement);
          const recipients = placed.length ? [...new Set(placed.flatMap((a) => a.recipients.map((r) => r.id)))] : areaHits.has(key) ? [null] : [row.target?.id ?? null];
          return { round: model.rows[i]?.rounds[j]?.position ?? hit.round.position, recipients };
        })),
      );
      const { apply, pending } = immediateDeliveries(sources, events, [...new Set(events.flatMap((e) => e.targets))]);
      return { lines: await applyDeliveries(source, apply, pending, this.#speaker.token), pending };
    };
    await writeSpend(source, spend);

    const damage = inputs.input.rounds.find((r) => r.standard)?.damage ?? inputs.input.attackRound.damage;
    const details: string[] = [];
    if (w && w.toHit) details.push(`${game.i18n.localize(`${P}.wielding`)} ${signed(w.toHit)}`);
    if (damageOverride.trim() || pierceOverride.trim()) details.push(game.i18n.format(`${P}.overrideDetail`, { formula: damageOverride || "—", pierce: pierceOverride || "—" }));
    details.push(...(chosen.test.base?.notes ?? []).map((n) => `${n.source}: ${n.text}`));
    const metaFor = (deliveries: Awaited<ReturnType<typeof applyDeliveries>>): ActionCardMeta => cardMeta(source, {
      testLabel: this.#testLabel(inputs.option, chosen.test),
      modeLabel: model.mode?.label ?? null,
      timeLabel: game.i18n.localize(`${P}.lengths.${this.#state.attack.length}`),
      standard: damage ? { formula: payloadFormula(damage), pierce: damage.pierce } : null,
      resources: spend.lines,
      deliveries,
      details,
    });
    const mode = this.#state.mode;
    const execution_ = foundry.utils.randomID();
    // Deliveries apply once every hit's recipients are final, then the card.
    // Every token this use touched, by its token: targets and area
    // candidates alike, so same-named tokens stay apart on the card.
    const targets = inputs.input.targets;
    const refsFor = (named: readonly AreaCandidate[]) => {
      const refs = new Map<string, RecipientRef>();
      for (const t of targets) if (t.tokenUuid) refs.set(t.id, { tokenUuid: t.tokenUuid, actorUuid: t.actorUuid ?? null, name: t.name });
      for (const c of named) refs.set(c.id, { tokenUuid: c.tokenUuid, actorUuid: c.actorUuid, name: c.name });
      return refs;
    };
    const shooterRef = this.#shooterRef(source);
    const roundOf = (test: number, hit: number) => {
      const r = model.rows[test]?.rounds[hit];
      return { key: r?.key ?? null, embedding: r?.embedding ?? null };
    };
    const anatomyOf = (id: string | null) => targets.find((t) => t.id === id)?.anatomySource ?? null;
    const post = async (areas: FinalArea[] | null, notes: string[], areaHits: ReadonlySet<string> = new Set(), named: readonly AreaCandidate[] = areaContext?.candidates ?? [], regions: ReadonlyMap<string, string[]> = new Map()) => {
      const { lines, pending } = await deliver(areas, areaHits);
      const names = new Map(named.map((c) => [c.id, c.name]));
      const refs = refsFor(named);
      // A public card never names a hidden token; the GMs get the rest.
      const hidden = mode === "public" ? named.filter((c) => c.hidden) : [];
      const secret = new Set(hidden.map((c) => c.id));
      const split = audienceSplit(areas, lines, secret);
      const resolution = attackResolution(resolutionInput(source, execution_, "attack", refs, shooterRef, pending), execution, roundOf, areas, anatomyOf, (t, h, p) => regions.get(`${t}.${h}.${p}`) ?? []);
      const meta = metaFor(split.deliveries);
      const withAreas = { ...meta, notes: [...meta.notes, ...notes], areas: areas ? cardAreas(split.areas, names, this.#wfm, gameText()) : [] };
      const view = attackCardView(withAreas, execution, planned.length, gameText());
      await postActionCard(view, dice.rolls, this.#speaker, mode, source, audienceResolution(resolution, new Set(hidden.map((c) => c.tokenUuid))));
      if (split.withheld) await postWithheldCard(withheldCardView(meta, cardAreas(split.withheld.areas, names, this.#wfm, gameText()), split.withheld.deliveries, gameText()), this.#speaker, source, resolution);
    };
    if (!areaContext) {
      await post(null, []);
      return "posted";
    }

    // Areas (19.6): every projectile actually released, in firing order.
    // A hit lands on the aim; a miss that scatters rolls its own direction
    // and distance with native dice, attached to the same card.
    this.#wfm = inputs.option.basis.type === "characteristic" && inputs.option.basis.characteristic === "wfm";
    const notes: string[] = [];
    const projectiles: Projectile[] = [];
    // Each released child with an area places the template's count of
    // areas, every one landing (and scattering) on its own.
    execution.rows.forEach((row, i) =>
      row.hits.forEach((hit, j) => {
        const radii = model.rows[i]?.rounds[j]?.radii ?? inputs.input.attackRound.radii ?? { blast: null, kill: null };
        const resolved = projectileArea(areaContext.plan, radii);
        const area = resolved === "invalid" ? null : resolved;
        for (let part = 1; part <= (area ? areaContext.count : 1); part++)
          projectiles.push({ test: row.index + 1, hit: j + 1, ...(part > 1 ? { part } : {}), succeeded: row.result.hit, degreesOfFailure: row.result.hit ? 0 : row.result.degrees, damage: hit.damage?.total ?? null, area });
      }),
    );
    const placed = projectiles.map((p) => ({ p, need: needsLanding(p, areaContext.scatter, isThrown) })).filter((x) => x.need.landing);
    const areaHits = new Set(projectiles.filter((p) => p.area).map((p) => `${p.test}.${p.hit}`));
    // Each area's own aim, or the shared one.
    const aimOf = (p: Projectile) => this.#aimFor(areaContext, slotKey(p.test, p.hit, p.part ?? 1));
    if (!areaContext.frame || placed.some(({ p }) => !aimOf(p))) {
      if (placed.length) notes.push(game.i18n.localize(`DOS100.actionCard.area.${areaContext.frame ? "unplaced" : "manual"}`));
      await post(null, notes, areaHits);
      return "posted";
    }
    const maximum = inputs.input.bands.type === "optimal" ? inputs.input.bands.max : null;
    // The direction die is the GM's: a GM rolls it here, in order; a
    // player's use asks the connected GM for every direction at once.
    // With no GM, each scattered landing waits for the GM's direction.
    const gmHere = !!game.user?.isGM;
    const scattering = areaContext.shooter ? placed.filter((x) => x.need.scatters).length : 0;
    const remote = !gmHere && scattering > 0 ? await scatterDirections(source.actor, scattering) : null;
    if (remote) dice.rolls.push(...remote.rolls);
    if (this.#cancelled) return "stopped";
    let next = 0;
    const landings: Landing[] = [];
    const redo: ((face: number) => Landing)[] = [];
    for (const { p, need } of placed) {
      let roll = null;
      if (need.scatters && areaContext.shooter) {
        const face = gmHere ? ((await dice.damage(1, 10))[0] ?? 1) : (remote?.faces[next++] ?? null);
        const distanceDice = await dice.damage(scatterDice(p.degreesOfFailure), 10);
        roll = { face, dice: distanceDice };
      }
      const reach = isThrown ? this.#throwRange(source, inputs, p.degreesOfFailure) : null;
      const options = { maximum, wfm: this.#wfm, reach };
      const aim = aimOf(p)!;
      const made = landing(p, aim, areaContext.shooter, roll, options);
      landings.push(made);
      redo.push((face) => landing(p, aim, areaContext.shooter, { face, dice: made.awaiting ?? [] }, options));
    }
    if (remote && scattering > 0) notes.push(game.i18n.localize("DOS100.actionCard.area.gmDirection"));
    const finish = async (final: Landing[], directed: boolean) => {
      // Who is caught is read at confirmation, from the Scene as it is.
      const live = ActionUseDialog.#live(areaContext);
      const areas = finalAreas(final, { origin: areaContext.origin }, areaContext.shooter, live.candidates);
      const frame = areaContext.frame!;
      const extra = [...notes];
      if (directed) extra.push(game.i18n.localize("DOS100.actionCard.area.gmDirectionManual"));
      let regions = new Map<string, string[]>();
      if (areas.some((a) => a.placement)) {
        if (canCreateRegions()) regions = await createRegions(frame, areas, { name: source.action.name, mode, link: { execution: execution_, actorUuid: source.actor.uuid, itemUuid: source.item.uuid, actionId: source.actionId } });
        else extra.push(game.i18n.localize("DOS100.actionCard.area.noRegions"));
      }
      await post(areas, extra, areaHits, live.candidates, regions);
    };
    if (!landings.some((l) => l.scatter || l.awaiting)) {
      await finish(landings, false);
      return "posted";
    }
    // A scattered landing waits for the player's confirmation, and one
    // without a direction for the GM's.
    this.#reviewContext = areaContext;
    this.#review = { landings, finish, direct: (i, face) => redo[i]!(face), directed: false };
    return "review";
  }

  async #runOther(source: UseSource, shown: string | null): Promise<"posted" | "changed" | "stopped"> {
    const { option, resolved, test } = this.#otherSelection(source);
    if (this.#signature(null, test ?? { value: null }) !== shown) return "changed";
    if (resolved && !choiceStands(resolved, { characteristic: this.#state.characteristic, education: this.#state.education })) return "changed";
    const label = option ? this.#testLabel(option, resolved) : null;
    if (option && test?.value == null) return "changed";
    if (!option && effectiveTests(source.action).length > 0) return "changed";
    if (this.#otherShortfall(source)) return "changed";
    const derivation = source.actor.derivation!;
    const authored = source.action.damage ? payloadDamage(source.action.damage, derivation.characteristics.scope) : null;
    const failure = effectiveOnFailure(source.action);
    const plan = otherPlan(authored, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride }, failure);
    if (plan.payload === "invalid") return "changed";
    const dice = nativeDice();
    const result = option && test?.value != null
      ? resolveAttackTest(await dice.d100("test"), { ordinary: test.value, target: test.value, called: false }, option.critical, resolved?.base?.characteristicModifier ?? null)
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
    // One use happened, tested or not: an untested use is one performed,
    // successful use, so a fixed cost is spent once.
    const spend = spendFor(source, { tests: 1, succeeded: success ? 1 : 0 }, 0, false);
    const sources: DeliverySource[] = effectiveDeliveries(source.action).map((d) => ({ ...d, origin: "action", source: source.action.name, round: null }));
    const events: TestEvent[] = result ? [{ test: 1, outcome: result.outcome, critical: result.critical, targets: targets.length ? targets.map((t) => t.id) : [null], rounds: [] }] : [];
    const { apply, pending } = immediateDeliveries(sources, events, targets.length ? targets.map((t) => t.id) : [null]);
    await writeSpend(source, spend);
    const deliveries = await applyDeliveries(source, apply, pending, this.#speaker.token);
    const healing = source.action.type === "healing";
    const meta = cardMeta(source, { testLabel: label, resources: spend.lines, deliveries, details: resolved?.base?.notes.map((n) => `${n.source}: ${n.text}`) ?? [] });
    const overridden = this.#state.attack.damageOverride.trim() !== "";
    const view = otherCardView(
      meta,
      {
        test: result && option ? { name: label ?? testLabel(option), roll: result.roll, target: result.target, outcome: result.outcome, critical: result.critical, degrees: result.degrees, margin: result.margin, contributions: test?.contributions ?? [] } : null,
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
    const refs = new Map(targets.flatMap((t): [string, RecipientRef][] => (t.tokenUuid ? [[t.id, { tokenUuid: t.tokenUuid, actorUuid: t.actorUuid ?? null, name: t.name }]] : [])));
    const resolution = otherResolution(
      resolutionInput(source, foundry.utils.randomID(), "other", refs, this.#shooterRef(source), pending),
      result && test?.value != null ? { outcome: result.outcome, critical: result.critical, degrees: result.degrees, roll: result.roll, tn: test.value } : null,
      targets.map((t) => t.id),
    );
    await postActionCard(view, dice.rolls, this.#speaker, this.#state.mode, source, resolution);
    return "posted";
  }
}

const FAMILY_THROWN = new Set(["thrownAttack"]);

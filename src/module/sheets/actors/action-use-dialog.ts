import { type ActionCardMeta, areaShapeText, cardAreas, contributionRows, tooltip } from "../../chat/action-card-view.js";
import { evaluateFormula } from "../../derivation/formula.js";
import { effectiveTemplate } from "../../items/action-authoring.js";
import { type Area, type Point, coverage, distance, offset } from "../../execution/area.js";
import { type Aim, type AreaPlan, type AreaSlot, type Landing, type PlannedChild, type Projectile, aimedDistances, areaSlots, finalAreas, landing, moveLanding, needsLanding, placementFor, plannedArea, projectileArea, restoreLanding, slotKey, templateCount, testRanges, wfmScatter } from "../../execution/area-use.js";
import { scatterDice } from "../../execution/scatter.js";
import { type SceneCandidate, type SceneFrame, canCreateRegions, canPreview, centreBeside, isViewed, candidates as sceneCandidates, clearBoard, pickAim, sceneFrame, showLandings, shooterPoint, shooterToken } from "./area-placement.js";
import type { ItemCardSpeaker } from "../../chat/item-card.js";
import { TEST_MESSAGE_MODES, type TestMessageMode, initialTestMessageMode, isTestMessageMode, speakerIsLive } from "../../chat/test-card.js";
import { gameText } from "../../derivation/foundry-adapter.js";
import { derivationLabels } from "../../derivation/labels.js";
import type { DerivationText } from "../../derivation/labels.js";
import { effectiveSpecialRules } from "../../derivation/special-rule-evaluation.js";
import { ATTACK_ACTION_TYPES, type Actions, type QuantityActionsPoolUses } from "../../items/action.js";
import { ACTION_USE_REFUSALS, planActionUse } from "../../items/action-use.js";
import type { GearStacking } from "../../items/gear-stacking.js";
import { displayName } from "../../display-name.js";
import { dealsPayload, effectiveDeliveries, effectiveOnFailure, effectiveTests, type TestOption } from "../../items/action-authoring.js";
import { executeAttacks, type RoundDamage } from "../../execution/attack-execution.js";
import type { RowText } from "../../execution/attack-math.js";
import { damageResult, resolveAttackTest, DIE_FACES } from "../../execution/attack-resolution.js";
import { type AttackUseModel, type AttackUseState, LENGTHS, assignRange, attackUseModel, defaultRow, overriddenDamage, plannedAttacks, resizeRows, useLock } from "../../execution/attack-use-model.js";
import { type DeliverySource, type TestEvent, selfDeliveries, targetsSelf } from "../../execution/deliveries.js";
import { type ActionLength, affordTests } from "../../execution/firing-plan.js";
import { type OtherTest, otherPlan, otherTest, payloadFormula, resolvedPayload, usePayload } from "../../execution/other-use.js";
import { type Spend, cardMeta, nativeDice, objectsToThrow, releasable, resolutionBase, spendBasis, spendFor } from "../../execution/run-action.js";
import { type RecipientRef, appliedConditionals } from "../../execution/resolution.js";
import { type HitPlan, type LandingPlan, type PendingUse, type RecordedArea, type RecordedOther, completeUse, directedLanding, pendingUseFor, reserveUse, savePendingUse, spendProblem } from "./use-record.js";
import { scatterDirections } from "../../execution/scatter-direction.js";
import { type Grip, GRIPS, GRIP_TO_HIT, type ThrowResult, throwDistance } from "../../execution/thrown.js";
import { type AttackInputs, type UseSource, attackForUse, attackInputs, capacityPools, deliverySources, projectedAttack, speakerToken, useSource, userTargets } from "../../execution/use-context.js";
import { DAMAGE_TYPES } from "../../items/damage.js";
import { NO_CHOICES, type UseChoices } from "../../execution/resolution.js";
import { type AttackOverrides, type OverrideTakes, TAKES_ALL, isEmptyOverrides, summarizeOverrides, takenOverrides } from "../../items/overrides.js";
import { type BrokenOverride, type ProjectedAttack, overrideTakes } from "../../derivation/attack-projection.js";
import { OverrideEditorDialog } from "../items/override-editor-dialog.js";
import type { WeaponData } from "../../items/weapon.js";
import { bindFocusTooltips } from "../../tooltip-focus.js";
import { PromptDialog } from "../prompt-dialog.js";
import { type CharacteristicId, isCharacteristicId } from "../../characteristic.js";
import type { Contribution } from "../../contribution.js";
import { type ActionTest, actionTest, choiceStands } from "../../execution/test-choice.js";
import { type TestNote, conditionalContributions, contributionTotal, noteRows, postedNoteLines, standingConditionals } from "../../test-resolution/conditionals.js";
import { toggledConditional } from "../test-notes.js";
import { testActorView } from "./test-flow.js";

const P = "DOS100.actionUse";

type Option = { value: string; label: string };

export type ActionUseState = {
  testId: string | null;
  // The chosen Characteristic of a Skill option and any Education (null:
  // the option's default), kept only while they stand.
  characteristic: CharacteristicId | null;
  education: string | null;
  // The Conditionals chosen for this use, by key; dropped for good once the
  // Test no longer takes them.
  conditionals: string[];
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
type AreaCandidate = SceneCandidate;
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

// A rolled use not yet published (19.6 review), kept on the Actor: waiting
// on its scattered landings ("review"), or confirmed with steps left
// after a failure ("commit"). `landings` are the review's corrections in
// progress; `directed` records a GM direction given by hand.
type Review = {
  record: PendingUse;
  landings: Landing[];
  directed: boolean;
};

// The Scene a review's landings are on, as it is now.
type ReviewScene = Pick<AreaContext, "frame" | "shooter" | "shooterToken" | "origin" | "candidates">;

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
  // The range an aim gave each Test's row (by index), to take it back.
  #aimed = new Map<number, string>();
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
      conditionals: [],
      mode: initialTestMessageMode(),
      attack: {
        modeId,
        length: "half",
        custom: 1,
        situational: 0,
        braced: false,
        rows: [defaultRow(targets)],
        calledGlobal: null,
        calls: new Map(),
        drawn: null,
        damageOverride: "",
        pierceOverride: "",
        // Every use starts from the authored type and nothing overridden.
        damageType: null,
        overrides: {},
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
    // A use already rolled resumes where it stopped: never a fresh roll.
    const kept = pendingUseFor(source.actor, this.#itemId, this.#actionId);
    if (kept) this.#resume(kept);
    ActionUseDialog.#open.set(key, this);
  }

  #resume(record: PendingUse): void {
    const area = record.attack?.area ?? null;
    this.#review = { record, landings: [...(area?.landings ?? [])], directed: area?.directed ?? false };
    this.#wfm = !!area?.wfm;
    this.#state.mode = record.mode;
  }

  // The kept use's Scene, re-read now.
  #reviewScene(): ReviewScene | null {
    const area = this.#review?.record.attack?.area;
    if (!area) return null;
    const frame = sceneFrame(area.sceneId);
    return { frame, shooter: area.shooter, shooterToken: area.shooterToken, origin: area.origin, candidates: frame ? sceneCandidates(frame, area.shooterToken) : [] };
  }

  static override DEFAULT_OPTIONS = {
    classes: ["dos100", "foundation-dialog", "dos100-action-use-window"],
    position: { width: 560 },
    actions: {
      editAttackOverrides: ActionUseDialog.prototype._onEditOverrides,
      clearUseOverrides: ActionUseDialog.prototype._onClearOverrides,
    },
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
  #testControls(test: ActionTest | null, notes: readonly TestNote[]): Record<string, unknown> {
    if (!test) return { characteristicOptions: null, educationOptions: null, testNotes: [] };
    return {
      characteristicOptions: test.characteristics.length > 1 ? test.characteristics.map((id) => ({ value: id, label: game.i18n.localize(`DOS100.characteristic.${id}.abbr`) })) : null,
      characteristic: test.characteristic ?? "",
      educationOptions: test.educations.length ? test.educations.map((e) => ({ value: e.identifier, label: `${e.name} ${signed(e.bonus)}` })) : null,
      education: test.education ?? "",
      testNotes: noteRows(notes, this.#state.conditionals),
    };
  }

  // Drops each chosen Conditional the use as it now stands doesn't take, so
  // changing the Test back never restores one.
  #pruneConditionals(): void {
    if (this.#state.conditionals.length === 0) return;
    const source = this.#source;
    const notes = !source ? [] : ATTACK_ACTION_TYPES.has(source.action.type) ? (this.#attack(source)?.inputs.notes ?? []) : (this.#test(source)?.test.base?.notes ?? []);
    this.#state.conditionals = standingConditionals(notes, this.#state.conditionals);
  }

  // The hands holding it: the Action's own, or the one chosen here.
  #hands(source: UseSource | null): 1 | 2 {
    const held = source?.action.attack?.held;
    return held === "oneHanded" ? 1 : held === "twoHanded" ? 2 : this.#state.hands;
  }

  // What this use's own overrides can change on the Attack as it is now.
  get #takes(): OverrideTakes {
    const source = this.#source;
    const attack = source && projectedAttack(source);
    return attack ? overrideTakes(attack.projection) : TAKES_ALL;
  }

  // This use's own overrides: only those the Attack can consume, so none
  // is listed, posted or rolled as if it did something.
  get #overrides(): AttackOverrides {
    return takenOverrides(this.#state.attack.overrides, this.#takes);
  }

  // `broken`: what this use's overrides leave without a value on the
  // Attack or on a round the plan would fire.
  #attack(source: UseSource): { inputs: AttackInputs; model: AttackUseModel; attack: ProjectedAttack; broken: BrokenOverride[] } | null {
    const chosen = this.#test(source);
    const text = gameText();
    const labels = derivationLabels(text);
    const overrides = this.#overrides;
    const base = chosen?.test.base ?? null;
    const projected = attackForUse(source, { testId: this.#state.testId, base }, isEmptyOverrides(overrides) ? null : { label: game.i18n.localize(`${P}.forThisUse`), overrides }, labels);
    if (!projected) return null;
    const { attack } = projected;
    const generic = game.i18n.localize(`${P}.genericLocations`).split(",").map((s) => s.trim()).filter(Boolean);
    const targets = userTargets(speakerToken(source.actor));
    const inputs = attackInputs(
      source,
      attack,
      {
        testId: this.#state.testId,
        hands: this.#state.hands,
        braced: this.#state.braced,
        dual: this.#state.dual,
        arms: this.#state.arms,
        maxRounds: 400,
        base,
        conditionals: this.#state.conditionals,
      },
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
    const planned = new Set(model.rows.flatMap((row) => row.rounds.map((round) => round.key)));
    return { inputs, model, attack, broken: projected.broken.filter(({ round }) => !round || planned.has(round.key)) };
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
    const result = throwDistance({ strengthModifier: inputs.strength.modifier, mythicStrength: inputs.strength.mythic, kilograms: kg, grip: this.#state.grip, oneHandHeavy: this.#hands(source) === 1 && !!inputs.wield && !["dualWield", "oneHanded"].includes(inputs.wield.effective), degreesOfFailure, carryWeight: carry });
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
    const l = (key: string) => game.i18n.localize(`${P}.area.${key}`);
    return {
      // With no area to place, only the point a miss scatters from is aimed.
      label: l(context.area ? "label" : "aim"),
      shape,
      notices,
      range,
      facing,
      facingShown: !!context.shooter,
      canPlace: !!context.frame && !!context.shooter && canPreview(),
      placeLabel: l(aim ? "reposition" : context.area ? "place" : "placeAim"),
      status: aim ? null : l("notSet"),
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
  #signature(model: AttackUseModel | null, other: { value: number | null } | null, contributions: readonly Contribution[] = []): string {
    const conditionals = appliedConditionals(contributions).map((c) => `|${c.key}=${c.value}`).join("");
    if (other) return `o:${other.value}${conditionals}`;
    if (!model) return "";
    return conditionals + model.rows.map((r) => `${r.target}|${r.math?.target}|${r.rounds.map((x) => x.position).join(".")}`).join(";");
  }

  override async _prepareContext(_options: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.#pruneConditionals();
    const source = this.#source;
    const view = this.#review ? this.#reviewView(this.#review) : source ? (ATTACK_ACTION_TYPES.has(source.action.type) ? this.#attackView(source) : this.#otherView(source)) : null;
    return {
      dialogId: this.id,
      state: { ...this.#state, hands: String(this.#hands(source)), from: String(this.#state.from), through: String(this.#state.through) },
      view,
      // The payload's section stays as the user left it across renders.
      payloadOpen: this.#payloadOpen,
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
    if (!computed) return { kind: "attack", ready: false, rows: [], problems: [this.#stackProblem(source) ?? game.i18n.localize(`${P}.unavailable`)], title: source.action.name, rollLabel: game.i18n.localize(`${P}.roll`) };
    const { inputs, model } = computed;
    const { input } = inputs;
    this.#shown = this.#signature(model, null, input.conditionals) + this.#aimKey();
    const text = gameText();
    const areaContext = this.#areaContext(source, computed);
    const fires = input.roundsAvailable !== null;
    const isThrown = source.action.type === "thrownAttack";
    // An empty plan with a known limit is named below, not as "reload".
    const exhausted = model.limitedBy !== null && model.rows.length === 0;
    const problems = model.problems.filter((p) => p !== "missingTarget" && !(exhausted && p === "noCapacity")).map((p) => game.i18n.localize(`${P}.problem.${p}`));
    const warnings: string[] = [];
    if (model.problems.includes("missingTarget")) problems.push(game.i18n.localize(`${P}.problem.missingTarget`));
    for (const { round } of computed.broken) problems.push(round ? game.i18n.format(`${P}.problem.invalidOverrideRound`, { round: round.name }) : game.i18n.localize(`${P}.problem.invalidOverride`));
    if (inputs.wield?.blocked) problems.push(game.i18n.localize(`${P}.problem.${inputs.wield.blocked}`));
    const stackProblem = this.#stackProblem(source);
    if (stackProblem) problems.push(stackProblem);
    else if (isThrown && !releasable(source)) problems.push(game.i18n.localize(`${P}.problem.noStock`));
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
    // Only a Custom count can be a group of neither half.
    const split = model.length !== "custom" || model.rows.some((r) => r.group > 0);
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
      if (math?.damage && math.damage !== "full") tags.push(game.i18n.localize(`${P}.band.${math.damage}`));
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
        manualTip: row.manual ? game.i18n.localize(`${P}.${this.#aimed.get(row.index) === row.distanceText ? "aimedDistance" : "manualDistance"}`) : null,
        measured: row.manual && target?.measured != null ? game.i18n.format(`${P}.restore`, { value: String(target.measured) }) : null,
        rounds: row.rounds.map((r) => (r.position !== null ? `#${r.position} ${r.name ?? ""}` : "")).join(" · "),
        tn: math && !math.blocked ? { text: String(math.target), tip, label: game.i18n.format(`${P}.tnOf`, { n: String(row.index + 1), tn: String(math.target) }) } : { text: "—", tip: "", label: "—" },
        open: this.#state.open.has(row.index),
        detailsLabel: game.i18n.format(`${P}.detailsOf`, { n: String(row.index + 1) }),
        modifier: row.modifier,
        breakdown: math ? math.contributions.filter((c) => c.value !== 0 || c.key).map((c) => `${c.label} ${signed(c.value)}`).join(" · ") : "",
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
          held: game.i18n.localize(`${P}.${this.#hands(source) === 1 ? "oneHanded" : "twoHanded"}`),
          braced: game.i18n.localize(`${P}.${this.#state.braced ? "braced" : "unbraced"}`),
          total: w.toHit ? signed(w.toHit) : "",
        }),
        tag: `${tag} · ${game.i18n.format(`${P}.strength`, { mod: String(inputs.strength.modifier), mythic: String(inputs.strength.mythic) })}`,
        handOptions: [{ value: "1", label: game.i18n.localize(`${P}.oneHanded`) }, { value: "2", label: game.i18n.localize(`${P}.twoHanded`) }],
        handsLocked: held !== "default",
        armSelects: usable.map((arm, i) => ({ label: game.i18n.localize(`${P}.${i === 0 ? "primaryArm" : "supportArm"}`), value: arm.id, options: armOptions, locked: armOptions.length < 2 })),
        dualAllowed: this.#hands(source) === 1,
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
      else if (model.rows.some((r) => r.distance !== null && r.distance > result.metres)) warnings.push(game.i18n.format(`${P}.beyondThrow`, { metres: String(Math.floor(result.metres)) }));
    }

    const damage = input.attackRound.damage ?? input.rounds[0]?.damage ?? null;
    const overrideResult = overriddenDamage(damage, this.#state.attack.damageOverride, this.#state.attack.pierceOverride);
    const tests = model.rows.length;
    const rounds = model.roundsFired;
    const stacking = (source.item.system as { stacking?: GearStacking }).stacking;
    const supply = fires
      ? game.i18n.format(`${P}.supply`, { before: String(input.roundsAvailable), after: String(Math.max(0, (input.roundsAvailable ?? 0) - rounds)) })
      : isThrown && stacking?.type === "stack"
        ? game.i18n.format(`${P}.stock`, { before: String(stacking.quantity), after: String(Math.max(0, stacking.quantity - objectsToThrow(source, tests))) })
        : null;
    const mode = model.mode;
    const custom = model.length === "custom";
    const ready = model.ready && computed.broken.length === 0 && !inputs.wield?.blocked && overrideResult !== "invalid" && !stackProblem && !(isThrown && !releasable(source)) && throwCheck?.result.ok !== false && areaContext?.area !== "invalid";
    const conditionals = input.conditionals ?? [];
    const base = input.base.value === null ? null : input.base.value + contributionTotal(conditionals);
    const chosen = this.#test(source);
    const label = this.#testLabel(inputs.option, chosen?.test ?? null);
    return {
      ...this.#testControls(chosen?.test ?? null, inputs.notes),
      kind: "attack",
      eyebrow: `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}`,
      title: source.action.name,
      supply,
      notice: this.#notice,
      base: { text: base === null ? "—" : String(base), tip: tooltip([label, base === null ? "—" : String(base)], contributionRows([...input.base.contributions, ...input.adjustments, ...conditionals], text)), label },
      testOptions: this.#testOptions(source, false),
      modes: input.family === "ranged" && input.firing.length > 0 ? input.firing.map((m) => ({ value: m.id, label: m.label })) : null,
      lengths: input.family !== "thrown" && (input.family === "melee" || mode) ? model.lengths.map((l) => ({ value: l, label: game.i18n.localize(`${P}.lengths.${l}`) })) : null,
      length: model.length,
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
        ? { summary: game.i18n.format(`${P}.damageSummary`, shownDamage(damage, overrideResult)), formulaLabel: game.i18n.localize(`${P}.damageOverride`), formula: payloadFormula(damage), pierce: String(damage.pierce), invalid: overrideResult === "invalid", ...this.#choiceView(damage) }
        : null,
      overrides: { summary: summarizeOverrides(this.#overrides, (key) => game.i18n.localize(key)) },
      summary: game.i18n.format(`${P}.${fires ? "summaryRounds" : "summary"}`, { tests: String(tests), rounds: String(rounds) }),
      ready,
      rollLabel: game.i18n.localize(`${P}.roll`),
    };
  }

  // The landing review (19.6): each scattered projectile's aim, roll and
  // proposed landing, its correction, and who the final areas catch, read
  // from the Scene's tokens as they are now. A confirmed use whose
  // publication stopped shows only what finishing it means.
  #reviewView(review: Review): Record<string, unknown> {
    const resuming = review.record.stage === "commit";
    const context = resuming ? null : this.#reviewScene();
    const text = gameText();
    const areas = context ? finalAreas(review.landings, { origin: context.origin }, context.shooter, context.candidates) : [];
    const names = new Map((context?.candidates ?? []).map((c) => [c.id, { name: c.name, img: c.img }]));
    const cards = cardAreas(areas, names, this.#wfm, text);
    const source = this.#source;
    return {
      kind: "review",
      review: true,
      eyebrow: source ? `${(source.item.system as { nickname?: string }).nickname || source.item.name} · ${game.i18n.localize(`DOS100.action.type.${source.action.type}`)}` : "",
      title: game.i18n.localize(resuming ? `${P}.resume.title` : `${P}.area.review`),
      base: { text: "", tip: "", label: "" },
      notice: this.#notice,
      hint: game.i18n.localize(resuming ? `${P}.resume.hint` : `${P}.area.reviewHint`),
      directionHint: !resuming && review.landings.some((l) => l.awaiting) ? game.i18n.localize(`${P}.area.noGmDirection`) : null,
      landings: (resuming ? [] : review.landings).map((l, i) => {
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
      spendHand: this.#spendConflict ? game.i18n.localize(`${P}.spendByHand`) : null,
      rollLabel: game.i18n.localize(resuming ? `${P}.resume.finish` : `${P}.area.confirm`),
    };
  }

  #wfm = false;

  // ── Per-use type and overrides ────────────────────────────────────────

  #payloadOpen = false;

  // What this use chose: the type its damage deals (only when several are
  // allowed) and its own overrides, with the card's lines for them.
  #useChoices(damage: RoundDamage | null): { use: UseChoices; details: string[] } {
    const types = damage?.types ?? [];
    const { damageType: wanted } = this.#state.attack;
    const overrides = this.#overrides;
    const damageType = types.length > 1 ? (types.find((t) => t === wanted) ?? types[0]!) : null;
    const rules = Object.entries(overrides.specialRules ?? {}).map(([id, rule]) => ({ id, change: rule?.mode === "disabled" ? ("disable" as const) : ("enable" as const) }));
    const changed = summarizeOverrides(overrides, (key) => game.i18n.localize(key));
    const details = [
      ...(damageType ? [game.i18n.format(`${P}.damageTypeDetail`, { type: typeLabel(damageType) })] : []),
      ...(changed.length ? [game.i18n.format(`${P}.overridesDetail`, { overrides: changed.join(" · ") })] : []),
    ];
    return { use: damageType || rules.length ? { damageType, rules } : NO_CHOICES, details };
  }

  // The payload's damage type choice, when several are allowed.
  #choiceView(damage: RoundDamage | null): Record<string, unknown> {
    const types = damage?.types ?? [];
    return {
      types: types.length > 1 ? types.map((t) => ({ value: t, label: typeLabel(t) })) : null,
      type: this.#useChoices(damage).use.damageType ?? "",
    };
  }

  // The same editor Ammunition and Magazines use, on this use alone and
  // with only what its Attack takes. Its Delivered Effects are checked
  // against the Action itself, as it is by then.
  protected async _onEditOverrides(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    const opened = this.#source?.action;
    if (!opened) return;
    const overrides = await OverrideEditorDialog.prompt(this.#overrides, "attack", this.#takes, () => this.#source?.action ?? opened);
    if (overrides && this.rendered) this.#setOverrides(overrides);
  }

  protected async _onClearOverrides(_event: PointerEvent, _target: HTMLElement): Promise<void> {
    this.#setOverrides({});
  }

  #setOverrides(overrides: AttackOverrides): void {
    this.#state.attack.overrides = overrides;
    this.#rerender("[data-action='editAttackOverrides']");
  }

  // Why the stack this comes from can't be used as it is now, or null: it
  // has no objects left, or the use would spend charges that every one of
  // them shares (planActionUse). Read again here because the stack can
  // change while the dialog is open.
  #stackProblem(source: UseSource): string | null {
    const system = source.item.system as { actions: Actions<QuantityActionsPoolUses>; stacking?: GearStacking };
    if (!system.stacking) return null;
    const plan = planActionUse(system.actions, source.actionId, system.stacking, true, source.actor.derivation?.characteristics.scope);
    if (plan.type !== "refused" || (plan.reason !== "depleted" && plan.reason !== "separateFirst")) return null;
    return game.i18n.format(ACTION_USE_REFUSALS[plan.reason], { name: displayName(source.item) });
  }

  // The pool a Healing or Other use can't afford even once (per use or
  // per Test, from what it holds now), or null.
  #otherShortfall(source: UseSource): "item" | "action" | "charge" | "rounds" | null {
    const allowed = affordTests(1, capacityPools(source));
    return allowed.units < 1 ? (allowed.limitedBy ?? "action") : null;
  }

  #otherSelection(source: UseSource): { option: TestOption | null; resolved: ActionTest | null; test: OtherTest | null } {
    // An Action with Tests is always used through one of them; only an
    // untested Action has no Test.
    const chosen = this.#test(source);
    if (!chosen) return { option: null, resolved: null, test: null };
    const derivation = source.actor.derivation!;
    const test = otherTest(chosen.option, chosen.test.base, derivation.characteristics, this.#state.attack.situational, { bonus: game.i18n.localize(`${P}.math.bonus`), situational: game.i18n.localize(`${P}.math.situational`) }, conditionalContributions(chosen.test.base?.notes ?? [], this.#state.conditionals));
    return { option: chosen.option, resolved: chosen.test, test };
  }

  #otherView(source: UseSource): Record<string, unknown> {
    const text = gameText();
    const { option, resolved, test } = this.#otherSelection(source);
    this.#shown = this.#signature(null, test ?? { value: null }, test?.contributions);
    const label = option ? this.#testLabel(option, resolved) : "";
    const derivation = source.actor.derivation!;
    const { authored, entered } = usePayload(source.action, derivation.characteristics.scope, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride });
    const plan = otherPlan(authored, entered, effectiveOnFailure(source.action));
    const healing = source.action.type === "healing";
    // Explicit Self names who uses it, whoever is targeted.
    const recipients = targetsSelf(source.action) ? [this.#shooterRef(source).name] : userTargets(speakerToken(source.actor)).map((t) => t.name);
    const problems: string[] = [];
    if (option && test?.value === null) problems.push(game.i18n.localize(`${P}.problem.unresolved`));
    if (plan.payload === "invalid") problems.push(game.i18n.localize(`${P}.problem.invalidFormula`));
    const stackProblem = this.#stackProblem(source);
    const short = this.#otherShortfall(source);
    if (stackProblem) problems.push(stackProblem);
    else if (short) problems.push(game.i18n.format(`${P}.exhausted`, { by: game.i18n.localize(`${P}.limitedBy.${short}`) }));
    const base = test?.value ?? null;
    return {
      ...this.#testControls(resolved, resolved?.base?.notes ?? []),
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
      recipients: recipients.length ? recipients.join(" · ") : game.i18n.localize(`${P}.noRecipients`),
      payload: dealsPayload(source.action) && (authored || source.action.damage)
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
    // `toggle` doesn't bubble: caught on its way down.
    form.addEventListener("toggle", (event) => {
      const el = event.target as HTMLDetailsElement;
      if (el.matches?.("details[data-use-payload]")) this.#payloadOpen = el.open;
    }, true);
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
    void this.#previewLandings();
    if (this.#hooks.length === 0) {
      const refresh = () => {
        // Never mid-publication: its own writes would show it unfinished.
        if (this.#pending || this.#committing || !this.rendered) return;
        this.#pruneConditionals();
        void this.render();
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

  // ── The impact on the board ───────────────────────────────────────────

  #shownLandings: (() => void) | null = null;
  #restoreBoard: (() => Promise<void>) | null = null;

  // While a review waits, its landings are drawn where they are now: the
  // aim, the displacement, the final area and who it catches, redrawn with
  // every correction. Other windows wait minimized and this one moves
  // aside once, so the impact is in view. Only this user sees it.
  async #previewLandings(): Promise<void> {
    this.#shownLandings?.();
    this.#shownLandings = null;
    const review = this.#review;
    const context = review?.record.stage === "review" ? this.#reviewScene() : null;
    if (!review || !context?.frame || !isViewed(context.frame) || !canPreview()) return;
    const areas = finalAreas(review.landings, { origin: context.origin }, context.shooter, context.candidates);
    this.#shownLandings = showLandings(context.frame, areas, context.candidates);
    if (this.#restoreBoard) return;
    this.#restoreBoard = async () => {};
    const restore = await clearBoard(this);
    if (this.#review !== review || !this.rendered) return restore();
    this.#restoreBoard = restore;
    const left = document.querySelector("#scene-controls")?.getBoundingClientRect().right ?? 0;
    this.setPosition({ left });
    centreBeside(context.frame, (review.landings.find((l) => l.scatter) ?? review.landings[0])!.final, this.element);
  }

  async #endPreview(): Promise<void> {
    this.#shownLandings?.();
    this.#shownLandings = null;
    const restore = this.#restoreBoard;
    this.#restoreBoard = null;
    await restore?.();
  }

  override async close(options?: Record<string, unknown>): Promise<this> {
    if (this.#committing) return this;
    // A rolled use stays on the Actor when this closes: never confirmed by
    // closing, never rerolled. Opening the Action again resumes it.
    if (this.#pending) this.#cancelled = true;
    for (const [hook, id] of this.#hooks) Hooks.off(hook, id);
    this.#hooks = [];
    if (ActionUseDialog.#open.get(this.#key) === this) ActionUseDialog.#open.delete(this.#key);
    await this.#endPreview();
    return super.close(options);
  }

  get #form(): HTMLFormElement | null {
    return this.element?.querySelector<HTMLFormElement>("form[data-action-use]") ?? null;
  }

  #rerender(focus: string | null): void {
    this.#pruneConditionals();
    // Every draft edit reconciles the ranges aims give before the preview.
    if (!this.#review) this.#rangeToAim(this.#context());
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
      case "conditional":
        state.conditionals = toggledConditional(state.conditionals, el as HTMLInputElement);
        return this.#rerender(`[name='conditional'][value='${CSS.escape(el.value)}']`);
      case "modeId":
        a.modeId = el.value;
        break;
      case "length":
        if ((LENGTHS as readonly string[]).includes(el.value)) a.length = el.value as ActionLength;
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
        // An aimed row's range is the aim's (or its correction), never the
        // target's: only an unaimed row measures to its new target.
        a.rows[row] = { ...a.rows[row]!, target: el.value === "" ? null : el.value, distance: this.#aimed.has(row) ? a.rows[row]!.distance : "" };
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
      case "damageType":
        a.damageType = el.value || null;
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
        const area = review?.record.attack?.area;
        const current = review?.landings[i];
        if (!review || !area || !current?.awaiting || !Number.isInteger(face) || face < 1 || face > 10) return;
        const directed = directedLanding(area, i, current, face);
        if (!directed) return;
        review.landings[i] = directed;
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

  // An aim at a point gives each Test with an area its range to its own
  // aim, or else to the shared one; a Test without an area keeps its
  // target's range, and a shape anchored on the user keeps every target's.
  // A range an aim gave a row is taken back when the aim no longer applies.
  // Run after every draft edit (a target, mode or count change clears or
  // adds rows), so a Test's TN and Pierce always follow where its
  // projectile goes. A distance typed over an aim's range is a correction,
  // kept until that row's own aimed range changes: moving another Test's
  // aim, or the shared one a separately aimed Test doesn't use, leaves it.
  #rangeToAim(context: AreaContext | null): void {
    if (!context || context.origin === "user") return;
    const source = this.#source;
    const count = source ? (this.#attack(source)?.model.rows.length ?? 0) : 0;
    const aim = this.#currentAim(context);
    const shared = aim && context.shooter ? String(tenth(distance(context.shooter, aim.point))) : this.#aimRange.trim();
    const plan = testRanges(Math.max(count, this.#state.attack.rows.length), context.slots, this.#slotAims, context.shooter);
    const rows = this.#state.attack.rows;
    const last = rows[rows.length - 1] ?? defaultRow(userTargets(source ? speakerToken(source.actor) : null));
    const drafted = plan.map((_, i) => rows[i] ?? { ...last, modifier: 0, distance: "" });
    const ranges = plan.map((from) => (from === null ? "" : from === "shared" ? shared : String(tenth(from))));
    this.#state.attack.rows = aimedDistances(drafted, ranges, this.#aimed);
  }

  // Aims the shared point, or one area's own (`slot`).
  async #place(slot: string | null = null): Promise<void> {
    const context = this.#context();
    if (!context?.frame || !context.shooter || !canPreview()) return;
    // An area's own aim previews that area's own shape.
    const own = slot ? context.slots.find((s) => s.key === slot) : undefined;
    const area = own ? own.area : context.area === "invalid" ? null : context.area;
    const start = slot ? this.#aimFor(context, slot) : this.#currentAim(context);
    const focus = slot ? `[data-place-slot='${slot}']` : "[data-place]";
    const result = await this.#pick(context, area, start ? { point: start.point, direction: start.direction ?? 0 } : null);
    if (!result) return this.#rerender(focus);
    if (slot) {
      this.#slotAims.set(slot, { point: result.point, direction: result.direction });
      this.#rangeToAim(context);
      return this.#rerender(focus);
    }
    this.#aim = { point: result.point, direction: result.direction };
    this.#aimRange = "";
    this.#aimFacing = "";
    this.#rangeToAim(context);
    this.#rerender("[data-place]");
  }

  // The local preview, with every window out of the way until it ends and
  // this one's draft kept. Nothing is written or broadcast.
  async #pick(context: ReviewScene, area: Area | null, start: { point: Point; direction: number } | null): Promise<{ point: Point; direction: number } | null> {
    const restore = await clearBoard();
    try {
      const l = (key: string) => game.i18n.localize(`${P}.area.${key}`);
      return await pickAim({
        frame: context.frame!,
        area,
        shooter: context.shooter,
        origin: context.origin,
        candidates: context.candidates,
        start,
        labels: { accept: l("accept"), cancel: l("cancel"), left: l("left"), right: l("right"), hint: l("hint"), toolbar: l(area ? "toolbar" : "toolbarAim") },
      });
    } finally {
      await restore();
      if (this.rendered) this.bringToFront();
    }
  }

  async #moveLanding(index: number): Promise<void> {
    const review = this.#review;
    const context = this.#reviewScene();
    const current = review?.landings[index];
    if (!review || !current) return;
    let to: Point | null = null;
    if (context?.frame && canPreview()) {
      // The shape keeps its aimed facing; only the point moves.
      const picked = await this.#pick(context, current.area, { point: current.final, direction: current.facing ?? 0 });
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
    if ((event.target as HTMLElement).closest("button[data-spend-by-hand]")) {
      void this.#spendByHand();
      return;
    }
    const area = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-place], button[data-place-slot], button[data-share-slot], button[data-move], button[data-restore-landing]");
    if (area) {
      if (area.dataset.place !== undefined) void this.#place();
      else if (area.dataset.placeSlot !== undefined) void this.#place(area.dataset.placeSlot);
      else if (area.dataset.shareSlot !== undefined) {
        this.#slotAims.delete(area.dataset.shareSlot);
        this.#rangeToAim(this.#context());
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
      const prior = resizeRows(a.rows, count, userTargets(source ? speakerToken(source.actor) : null));
      // Aimed rows keep their aim's range (or its correction).
      a.rows = assignRange(prior, this.#state.from, this.#state.through, button.dataset.assign || null).map((r, i) => (this.#aimed.has(i) ? { ...r, distance: prior[i]?.distance ?? r.distance } : r));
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
    const area = review.record.attack?.area;
    if (review.record.stage === "review" && area) {
      // The confirmed landings are kept before anything is written.
      const confirmed: PendingUse = { ...review.record, stage: "commit", attack: { ...review.record.attack!, area: { ...area, landings: review.landings, directed: review.directed } } };
      this.#committing = true;
      try {
        await savePendingUse(this.#speaker.actor, confirmed);
      } catch (error) {
        console.error("100DOS | Couldn't keep the confirmed landings", error);
        ui.notifications?.error(game.i18n.localize(`${P}.unfinished`));
        return;
      } finally {
        this.#committing = false;
      }
      review.record = confirmed;
    }
    this.#finishing ??= this.#complete().finally(() => {
      this.#finishing = null;
    });
    await this.#finishing;
  }

  // Publishes the kept use, step by step. A failure keeps what was done
  // and offers to finish the rest; nothing is rolled or written twice.
  async #complete(): Promise<void> {
    const review = this.#review;
    const source = this.#source;
    if (!review) return;
    if (!source || !speakerIsLive(this.#speaker)) {
      ui.notifications?.warn(game.i18n.localize(`${P}.unavailable`));
      return;
    }
    this.#committing = true;
    let done = false;
    let conflict = false;
    try {
      const outcome = await completeUse(review.record, source, this.#speaker);
      done = outcome.done;
      // A spend that conflicts waits for the user, not an error.
      if (!outcome.done && outcome.failed === "spend") conflict = true;
      else if (!outcome.done) console.error(`100DOS | Action use stopped at ${outcome.failed}`, outcome.error);
    } catch (error) {
      console.error("100DOS | Action use failed", error);
    } finally {
      this.#committing = false;
    }
    if (done) {
      this.#review = null;
      await this.settle(true);
      return;
    }
    this.#spendConflict = conflict;
    const notice = game.i18n.localize(`${P}.${conflict ? (spendProblem(review.record) ?? "spendConflict") : "unfinished"}`);
    if (conflict) ui.notifications?.warn(notice);
    else ui.notifications?.error(notice);
    this.#notice = notice;
    if (this.rendered) await this.render();
  }

  // Publication waits on a spend that conflicts: Finish tries it again,
  // and this says it was adjusted by hand, so the use goes on without it.
  #spendConflict = false;

  async #spendByHand(): Promise<void> {
    const review = this.#review;
    if (!review || this.#committing) return;
    review.record = { ...review.record, spendResolved: true };
    this.#spendConflict = false;
    await this.#confirmReview();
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
      const rolled = ATTACK_ACTION_TYPES.has(source.action.type) ? await this.#runAttack(source, shown) : await this.#runOther(source, shown);
      if (rolled === "changed") {
        this.#notice = game.i18n.localize(`${P}.changed`);
        this.#pending = false;
        await this.render();
        return;
      }
      if (rolled === "stopped") return;
      // Rolled: held here first, so no failure below ever offers fresh
      // dice; then kept before anything is written, and its spend reserved
      // at once. A record that couldn't be kept is kept again, with the same
      // execution and dice, when it is finished; a reservation that fails
      // is retried then.
      this.#resume(rolled);
      this.#committing = true;
      let reserved;
      try {
        reserved = await reserveUse(rolled, source, this.#speaker);
      } finally {
        this.#committing = false;
      }
      this.#pending = false;
      if (!reserved.done) console.error(`100DOS | Couldn't keep or reserve the use at ${reserved.failed}`, reserved.error);
      if (!reserved.done && reserved.failed === "keep") {
        ui.notifications?.error(game.i18n.localize(`${P}.unfinished`));
        this.#notice = game.i18n.localize(`${P}.unfinished`);
        await this.render();
        return;
      }
      this.#notice = null;
      if (rolled.stage === "review") await this.render();
      else await this.#confirmReview();
    } catch (error) {
      console.error("100DOS | Action use failed", error);
      ui.notifications?.error(game.i18n.localize(`${P}.failed`));
    } finally {
      this.#committing = false;
      this.#pending = false;
    }
  }

  async #runAttack(source: UseSource, shown: string | null): Promise<PendingUse | "changed" | "stopped"> {
    const computed = this.#attack(source);
    if (!computed || !computed.model.ready || computed.broken.length > 0 || computed.inputs.wield?.blocked) return "changed";
    const { inputs, model } = computed;
    if (this.#signature(model, null, inputs.input.conditionals) + this.#aimKey() !== shown) return "changed";
    const chosen = this.#test(source);
    if (!chosen || !choiceStands(chosen.test, { characteristic: this.#state.characteristic, education: this.#state.education })) return "changed";
    const areaContext = this.#areaContext(source, computed);
    if (areaContext?.area === "invalid") return "changed";
    const isThrown = source.action.type === "thrownAttack";
    if (this.#stackProblem(source) || (isThrown && !releasable(source))) return "changed";
    if (this.#throw(source, inputs, 0)?.result.ok === false) return "changed";
    const damageOverride = this.#state.attack.damageOverride;
    const pierceOverride = this.#state.attack.pierceOverride;
    const override = (damage: RoundDamage | null): RoundDamage | null => {
      const next = overriddenDamage(damage, damageOverride, pierceOverride, this.#state.attack.damageType);
      return next === "invalid" ? damage : next;
    };
    const planned = plannedAttacks(model, inputs.input, override, useLock(this.#overrides, damageOverride, pierceOverride));
    const dice = nativeDice();
    const w = inputs.wield;
    const heavyCheck = w && (w.drop || (w.effective === "heavy" && !this.#state.braced));
    const strength = inputs.strength.value ?? 0;
    const drop = heavyCheck ? { target: strength - (w.drop?.mitigated ?? 0), penalty: w.drop?.penalty ?? 0, mitigation: (w.drop?.penalty ?? 0) - (w.drop?.mitigated ?? 0) } : null;
    // The resources as validated, before the first die: what is spent is
    // written over this, never over what changed while the dice rolled.
    const basis = spendBasis(source);
    const execution = await executeAttacks(
      planned,
      { critical: inputs.option.critical, characteristicModifier: inputs.characteristicModifier, rollOnMiss: effectiveOnFailure(source.action).roll, earlyHalves: model.plan?.draw?.early ?? 0, drop },
      dice,
    );
    if (this.#cancelled) return "stopped";

    // What was actually performed: Tests, hits, rounds, release.
    const performed = { tests: execution.rows.length, succeeded: execution.rows.filter((r) => r.result.hit).length };
    const spend = spendFor(basis, performed, execution.roundsFired, isThrown && execution.rows.length > 0);
    const fired = model.rows.slice(0, execution.rows.length).flatMap((r) => r.rounds).filter((r) => r.position !== null);
    const sources: DeliverySource[] = deliverySources(computed.attack, fired);
    // Who each hit reaches without an area: its Test's target.
    const reach: HitPlan[] = execution.rows.map((row, i) => ({
      test: row.index + 1,
      outcome: row.result.outcome,
      critical: row.result.critical,
      hits: row.hits.map((hit, j) => ({ round: model.rows[i]?.rounds[j]?.position ?? hit.round.position, target: row.target?.id ?? null })),
    }));

    const damage = inputs.input.rounds.find((r) => r.standard)?.damage ?? inputs.input.attackRound.damage;
    const details: string[] = [];
    if (w && w.toHit) details.push(`${game.i18n.localize(`${P}.wielding`)} ${signed(w.toHit)}`);
    if (damageOverride.trim() || pierceOverride.trim()) details.push(game.i18n.format(`${P}.overrideDetail`, { formula: damageOverride || "—", pierce: pierceOverride || "—" }));
    // The type and rules this use chose, on the card and in its snapshot.
    const choices = this.#useChoices(damage);
    details.push(...choices.details);
    details.push(...postedNoteLines(inputs.notes, this.#state.conditionals));
    const meta = cardMeta(source, {
      testLabel: this.#testLabel(inputs.option, chosen.test),
      modeLabel: model.mode?.label ?? null,
      timeLabel: game.i18n.localize(`${P}.lengths.${model.length}`),
      standard: damage ? { formula: payloadFormula(damage), pierce: damage.pierce } : null,
      resources: spend.lines,
      details,
    });
    // Everything publication needs, frozen now as plain data: the record
    // is kept on the Actor before the first write.
    const id = foundry.utils.randomID();
    const targets = inputs.input.targets;
    // The attacker's side of any opposition (19.7), frozen with the use.
    const opposition = { critical: { ...inputs.option.critical }, characteristicModifier: inputs.characteristicModifier };
    const conditionals = appliedConditionals(inputs.input.conditionals ?? []);
    // Built when the use is complete: Scatter adds its dice to `dice.rolls`.
    const record = (area: RecordedArea | null, notes: string[], areaHits: ReadonlySet<string>): PendingUse => {
      const base = this.#recordBase(source, id, "attack", dice.rolls, spend, meta, notes, sources, targets, choices.use);
      return {
        ...base,
        resolution: { ...base.resolution, opposition, conditionals },
        stage: area?.landings?.some((l) => l.scatter || l.awaiting) ? "review" : "commit",
        attack: {
          execution,
          planned: planned.length,
          reach,
          areaHits: [...areaHits],
          rounds: model.rows.map((r) => r.rounds.map((round) => ({ key: round.key ?? null, ...(round.abbreviation ? { abbreviation: round.abbreviation } : {}), embedding: round.embedding ?? null, rules: round.rules ?? [] }))),
          anatomy: Object.fromEntries(targets.flatMap((t) => (t.anatomySource ? [[t.id, t.anatomySource]] : []))),
          area,
        },
        other: null,
      };
    };
    if (!areaContext) return record(null, [], new Set());
    const recordedArea = (landings: Landing[] | null, plans: LandingPlan[]): RecordedArea => ({
      sceneId: areaContext.frame?.scene.id ?? null,
      shooterToken: areaContext.shooterToken,
      shooter: areaContext.shooter,
      origin: areaContext.origin,
      wfm: this.#wfm,
      landings,
      plans,
      directed: false,
    });

    // Areas (19.6): every projectile actually released, in firing order.
    // A hit lands on the aim; a miss that scatters rolls its own direction
    // and distance with native dice, attached to the same card.
    this.#wfm = wfmScatter(inputs.option, chosen.test);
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
    // Only an area without an aim is left to the table; the rest land.
    const aimed = areaContext.frame ? placed.filter(({ p }) => aimOf(p)) : [];
    if (aimed.length === 0) {
      if (placed.length) notes.push(game.i18n.localize(`DOS100.actionCard.area.${areaContext.frame ? "unplaced" : "manual"}`));
      return record(recordedArea(null, []), notes, areaHits);
    }
    const unaimed = placed.filter(({ p }) => !aimOf(p)).map(({ p }) => `#${p.test}.${p.hit}${p.part ? `.${p.part}` : ""}`);
    if (unaimed.length) notes.push(game.i18n.format("DOS100.actionCard.area.someUnplaced", { areas: unaimed.join(", ") }));
    const maximum = inputs.input.bands.type === "optimal" ? inputs.input.bands.max : null;
    // The direction die is the GM's: a GM rolls it here, in order; a
    // player's use asks the connected GM for every direction at once.
    // With no GM, each scattered landing waits for the GM's direction.
    const gmHere = !!game.user?.isGM;
    const scattering = areaContext.shooter ? aimed.filter((x) => x.need.scatters).length : 0;
    const remote = !gmHere && scattering > 0 ? await scatterDirections(source.actor, scattering) : null;
    if (remote) dice.rolls.push(...remote.rolls);
    if (this.#cancelled) return "stopped";
    let next = 0;
    const landings: Landing[] = [];
    const plans: LandingPlan[] = [];
    for (const { p, need } of aimed) {
      let roll = null;
      if (need.scatters && areaContext.shooter) {
        const face = gmHere ? ((await dice.damage(1, 10))[0] ?? 1) : (remote?.faces[next++] ?? null);
        const distanceDice = await dice.damage(scatterDice(p.degreesOfFailure), 10);
        roll = { face, dice: distanceDice };
      }
      const reach = isThrown ? this.#throwRange(source, inputs, p.degreesOfFailure) : null;
      const options = { maximum, wfm: this.#wfm, reach };
      const aim = aimOf(p)!;
      landings.push(landing(p, aim, areaContext.shooter, roll, options));
      plans.push({ projectile: p, aim, options });
    }
    if (remote && scattering > 0) notes.push(game.i18n.localize("DOS100.actionCard.area.gmDirection"));
    // A scattered landing waits for the player's confirmation, and one
    // without a direction for the GM's: the record's stage says which.
    return record(recordedArea(landings, plans), notes, areaHits);
  }

  // What every kept use holds, Attack or not.
  #recordBase(source: UseSource, id: string, kind: "attack" | "other", rolls: Roll[], spend: Spend, meta: ActionCardMeta, notes: string[], sources: DeliverySource[], targets: readonly { id: string; name: string; tokenUuid?: string | null; actorUuid?: string | null }[], use: UseChoices = NO_CHOICES) {
    const refs = targets.flatMap((t) => (t.tokenUuid ? [{ id: t.id, tokenUuid: t.tokenUuid, actorUuid: t.actorUuid ?? null, name: t.name }] : []));
    const resolution = { ...resolutionBase(source, id, kind, this.#shooterRef(source)), use };
    return {
      version: 1 as const,
      id,
      user: game.user?.id ?? "",
      actorUuid: source.actor.uuid,
      itemId: this.#itemId,
      actionId: this.#actionId,
      mode: this.#state.mode,
      rolls: rolls.map((r) => r.toJSON()),
      spend,
      meta,
      notes,
      sources,
      targets: refs,
      resolution,
      steps: {},
    };
  }

  async #runOther(source: UseSource, shown: string | null): Promise<PendingUse | "changed" | "stopped"> {
    const { option, resolved, test } = this.#otherSelection(source);
    if (this.#signature(null, test ?? { value: null }, test?.contributions) !== shown) return "changed";
    if (resolved && !choiceStands(resolved, { characteristic: this.#state.characteristic, education: this.#state.education })) return "changed";
    const label = option ? this.#testLabel(option, resolved) : null;
    if (option && test?.value == null) return "changed";
    if (!option && effectiveTests(source.action).length > 0) return "changed";
    if (this.#stackProblem(source) || this.#otherShortfall(source)) return "changed";
    const derivation = source.actor.derivation!;
    const { authored, entered } = usePayload(source.action, derivation.characteristics.scope, { formula: this.#state.attack.damageOverride, pierce: this.#state.attack.pierceOverride });
    const failure = effectiveOnFailure(source.action);
    const plan = otherPlan(authored, entered, failure);
    if (plan.payload === "invalid") return "changed";
    const dice = nativeDice();
    const basis = spendBasis(source);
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
    // Explicit Self never reads the targeted tokens: its recipient is the
    // user, in its Test, its Effects and what the card keeps.
    const self = targetsSelf(source.action);
    const targets = self ? [] : userTargets(speakerToken(source.actor));
    // One use happened, tested or not: an untested use is one performed,
    // successful use, so a fixed cost is spent once.
    const spend = spendFor(basis, { tests: 1, succeeded: success ? 1 : 0 }, 0, false);
    const authoredSources: DeliverySource[] = effectiveDeliveries(source.action).map((d) => ({ ...d, origin: "action", source: source.action.name, round: null }));
    const sources = self ? selfDeliveries(authoredSources) : authoredSources;
    const ids = targets.map((t) => t.id);
    const events: TestEvent[] = result ? [{ test: 1, outcome: result.outcome, critical: result.critical, targets: ids.length ? ids : [null], rounds: [] }] : [];
    const healing = source.action.type === "healing";
    const meta = cardMeta(source, { testLabel: label, resources: spend.lines, details: postedNoteLines(resolved?.base?.notes ?? [], this.#state.conditionals) });
    const overridden = entered.formula.trim() !== "";
    const card: RecordedOther["card"] = {
      test: result && option ? { name: label ?? testLabel(option), roll: result.roll, target: result.target, outcome: result.outcome, critical: result.critical, degrees: result.degrees, margin: result.margin, contributions: test?.contributions ?? [] } : null,
      payload: plan.payload
        ? payloadResult
          ? { rolled: true, healing, formula: payloadFormula(plan.payload), original: overridden && authored ? payloadFormula(authored) : null, damage: payloadResult, shared: targets.length > 1 }
          : { rolled: false, healing }
        : null,
      recipients: targets.map((t) => ({ id: t.id, name: t.name, img: t.img, distance: t.measured, state: null })),
      self,
    };
    const base = this.#recordBase(source, foundry.utils.randomID(), "other", dice.rolls, spend, meta, [], sources, targets);
    const rules = healing
      ? []
      : effectiveSpecialRules([{ source: source.action.name, rules: source.action.specialRules }], derivation.characteristics.scope)
          .filter((r) => !r.unresolved)
          .map((r) => ({ id: r.id, value: r.value }));
    return {
      ...base,
      // What the card's controls apply and oppose (19.9), frozen with the
      // use: its payload as rolled, explicit Self, and the Test's bands.
      resolution: {
        ...base.resolution,
        payload: resolvedPayload(plan.payload, payloadResult, healing ? "healing" : "damage", overridden && authored ? payloadFormula(authored) : null, rules),
        self: card.self,
        conditionals: appliedConditionals(test?.contributions ?? []),
        ...(option ? { opposition: { critical: { ...option.critical }, characteristicModifier: resolved?.base?.characteristicModifier ?? null }, ...(label ? { testLabel: label } : {}) } : {}),
      },
      stage: "commit",
      attack: null,
      other: {
        card,
        test: result && test?.value != null ? { outcome: result.outcome, critical: result.critical, degrees: result.degrees, roll: result.roll, tn: test.value } : null,
        events,
        targets: ids,
      },
    };
  }
}

const typeLabel = (type: string) => game.i18n.localize(DAMAGE_TYPES[type as keyof typeof DAMAGE_TYPES] ?? type);

// The damage as this use rolls it: an override's figures, not the authored.
function shownDamage(damage: RoundDamage, overridden: RoundDamage | null | "invalid"): { formula: string; pierce: string } {
  const shown = overridden && overridden !== "invalid" ? overridden : damage;
  return { formula: payloadFormula(shown), pierce: String(shown.pierce) };
}

const FAMILY_THROWN = new Set(["thrownAttack"]);

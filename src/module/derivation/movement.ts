import type { ChangeTarget } from "../change.js";
import type { Contribution } from "../contribution.js";
import type { MovementMode } from "../movement.js";
import type { ChangeIndex } from "./collect.js";
import { type Statistic, applyChanges, changesFor } from "./changes.js";
import type { CharacteristicStage } from "./characteristics.js";
import type { Diagnostics } from "./diagnostics.js";
import { evaluateFormula } from "./formula.js";
import type { DerivationLabels } from "./labels.js";
import type { LoadStage } from "./load.js";

// ── Movement (Mythic pp.7, 16, 50–51, 87) ───────────────────────────────
//
// Land, from b = AGI mod + Mythic AGI:
//   b > 0       Half b, Full 2b, Charge 3b, Run 6b
//   b ≤ 0       Half 0.5, Full 1, Charge 2, Run 3
//   AGI 0       no natural movement: every land speed 0
// Sprint has no baseline; it exists only where authored.
// Jump STR mod ÷ 4 m; leap the greater of AGI mod ÷ 2 and STR mod ÷ 2 m;
// fractions kept. Climbing (land) is the land Half Move. Swimming (land)
// Full is STR mod, without Mythic STR; Half is Full ÷ 2, rounded down.
//
// An alternate mode (climb, swim, fly, burrow) exists only where authored.
// A speed's authored formula, when given, replaces its rule baseline.
// Without one: flight is twice the land baseline (p.87); climb and burrow
// are the land baseline; a swim mode is unresolved, never guessed. Sprint
// never has a baseline.
//
// Order for every speed: baseline → Changes (allSpeeds, then the mode's
// all-speeds key, then the speed's own key, applied together) → load
// restrictions. Restrictions apply last, so no Change escapes them; a set
// Change that a restriction then overrides is diagnosed for future design.
//   land, land climb, climb and burrow modes: halved when heavily
//     encumbered, 0 when immobile
//   swimming (land swim and swim mode): the swim band's speed penalty on
//     Full before Half is derived; 0 when over capacity
//   flight: halved when reduced, 0 when it can't fly

export type SpeedSource = { formula: string };

export type MovementSource = {
  mode: MovementMode;
  base: {
    half: SpeedSource;
    full: SpeedSource;
    charge: SpeedSource;
    run: SpeedSource;
    sprint: SpeedSource | null;
    jump: SpeedSource;
    leap: SpeedSource;
    climb: SpeedSource;
    swim: { half: SpeedSource; full: SpeedSource };
  };
  climb: ModeSource | null;
  swim: ModeSource | null;
  fly: ModeSource | null;
  burrow: { half: SpeedSource; full: SpeedSource } | null;
};

type ModeSource = { half: SpeedSource; full: SpeedSource; charge: SpeedSource; run: SpeedSource; sprint: SpeedSource | null };

export type Speed = { value: number | null; contributions: Contribution[] };

export type PreparedMovement = {
  // The mode shown: the stored preference when it's available, else land.
  effectiveMode: MovementMode;
  base: {
    half: Speed;
    full: Speed;
    charge: Speed;
    run: Speed;
    sprint: Speed | null;
    jump: Speed;
    leap: Speed;
    climb: Speed;
    swim: { half: Speed; full: Speed };
  };
  climb: ModeSpeeds | null;
  swim: ModeSpeeds | null;
  fly: ModeSpeeds | null;
  burrow: { half: Speed; full: Speed } | null;
};

type ModeSpeeds = { half: Speed; full: Speed; charge: Speed; run: Speed; sprint: Speed | null };

type Restriction = "land" | "swim" | "flight";

const SPEED_KEYS = ["half", "full", "charge", "run", "sprint"] as const;
type SpeedKey = (typeof SPEED_KEYS)[number];
const LAND_MULTIPLIERS: Record<Exclude<SpeedKey, "sprint">, number> = { half: 1, full: 2, charge: 3, run: 6 };
const MINIMUM_SPEEDS: Record<Exclude<SpeedKey, "sprint">, number> = { half: 0.5, full: 1, charge: 2, run: 3 };

const capitalize = (key: string) => key[0]!.toUpperCase() + key.slice(1);

const MODE_PREFIX = { land: "land", climb: "climb", swim: "swim", fly: "flight", burrow: "burrow" } as const;
const MODE_ALL = { land: "allLandSpeeds", climb: "allClimbSpeeds", swim: "allSwimSpeeds", fly: "allFlightSpeeds", burrow: "allBurrowSpeeds" } as const;

export const MOVEMENT_STAGE_TARGETS: readonly string[] = [
  "allSpeeds",
  "jump",
  "leap",
  "climb",
  "swim",
  ...Object.values(MODE_ALL),
  ...Object.values(MODE_PREFIX).flatMap((prefix) => SPEED_KEYS.map((key) => `${prefix}${capitalize(key)}`)),
];

function tidy(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

type Context = {
  stage: CharacteristicStage;
  load: LoadStage;
  changes: ChangeIndex;
  labels: DerivationLabels;
  diagnostics: Diagnostics;
};

// The baseline for one speed: the authored formula when there is one,
// else the rule's value; null when neither resolves.
function baseline(source: SpeedSource | null, rule: Statistic | null, target: string, context: Context): Statistic | null {
  if (source && source.formula.trim() !== "") {
    const result = evaluateFormula(source.formula, context.stage.scope);
    if (result.ok) return { value: result.value, contributions: [{ label: context.labels.term("authoredFormula"), value: result.value }] };
    context.diagnostics.push({ code: "unavailableInput", target, detail: source.formula });
    return null;
  }
  return rule;
}

function restrict(statistic: Statistic & { replaced: boolean }, restriction: Restriction, target: string, context: Context, swimPenalty = true): Speed {
  const { load, labels, diagnostics } = context;
  const contributions = [...statistic.contributions];
  let value = statistic.value;
  const add = (label: string, next: number) => {
    contributions.push({ label, value: tidy(next - value) });
    value = tidy(next);
  };
  const before = value;
  if (restriction === "land") {
    if (load.state === "heavilyEncumbered") add(labels.term("load.heavilyEncumbered"), value / 2);
    if (load.state === "immobile") add(labels.term("load.immobile"), 0);
  } else if (restriction === "swim" && load.swim) {
    if (swimPenalty && load.swim.speedPenalty !== 0) add(labels.term(`swimLoad.${load.swim.state}`), value + load.swim.speedPenalty);
    if (load.swim.state === "cannotSwim") add(labels.term("swimLoad.cannotSwim"), 0);
  } else if (restriction === "flight" && load.flight) {
    if (load.flight === "reduced") add(labels.term("flightLoad.reduced"), value / 2);
    if (load.flight === "cannotFly") add(labels.term("flightLoad.cannotFly"), 0);
  }
  if (value < 0) add(labels.changes.minimum, 0);
  if (statistic.replaced && value !== before) diagnostics.push({ code: "movementOverride", target });
  return { value, contributions };
}

function speed(rule: Statistic | null, source: SpeedSource | null, targets: string[], restriction: Restriction, context: Context, swimPenalty = true): Speed {
  const target = targets.at(-1)!;
  const start = baseline(source, rule, target, context);
  if (!start) return { value: null, contributions: [] };
  const applied = applyChanges(start, changesFor(context.changes, targets as ChangeTarget[]), {
    scope: context.stage.scope,
    labels: context.labels.changes,
    diagnostics: context.diagnostics,
    minimum: 0,
  });
  return restrict(applied, restriction, target, context, swimPenalty);
}

export function prepareMovement(source: MovementSource, stage: CharacteristicStage, load: LoadStage, changes: ChangeIndex, labels: DerivationLabels, diagnostics: Diagnostics): PreparedMovement {
  const context: Context = { stage, load, changes, labels, diagnostics };
  const term = labels.term;
  const { characteristics, mythic } = stage;
  const agiValue = characteristics.agi.value;
  const agiMod = characteristics.agi.mod.value;
  const strMod = characteristics.str.mod.value;
  const mythicAgi = mythic.agi?.value ?? 0;

  // Land rule baselines, before any Change or restriction; climb, burrow
  // and flight build on these, so a land Change or load halving is never
  // applied twice.
  const landRule = (key: Exclude<SpeedKey, "sprint">): Statistic | null => {
    if (agiValue === null || agiMod === null) return null;
    if (agiValue === 0) return { value: 0, contributions: [{ label: term("noAgility"), value: 0 }] };
    const b = agiMod + mythicAgi;
    if (b <= 0) return { value: MINIMUM_SPEEDS[key], contributions: [{ label: term("minimumMovement"), value: MINIMUM_SPEEDS[key] }] };
    const factor = String(LAND_MULTIPLIERS[key]);
    const contributions: Contribution[] = [{ label: term("scaledAgilityModifier", { factor }), value: LAND_MULTIPLIERS[key] * agiMod }];
    if (mythicAgi !== 0) contributions.push({ label: term("scaledMythicAgility", { factor }), value: LAND_MULTIPLIERS[key] * mythicAgi });
    return { value: LAND_MULTIPLIERS[key] * b, contributions };
  };
  const landTargets = (key: SpeedKey) => ["allSpeeds", MODE_ALL.land, `land${capitalize(key)}`];

  const half = speed(landRule("half"), source.base.half, landTargets("half"), "land", context);
  const base: PreparedMovement["base"] = {
    half,
    full: speed(landRule("full"), source.base.full, landTargets("full"), "land", context),
    charge: speed(landRule("charge"), source.base.charge, landTargets("charge"), "land", context),
    run: speed(landRule("run"), source.base.run, landTargets("run"), "land", context),
    sprint: source.base.sprint ? speed(null, source.base.sprint, landTargets("sprint"), "land", context) : null,
    jump: speed(strMod === null ? null : { value: strMod / 4, contributions: [{ label: term("quarterStrengthModifier"), value: strMod / 4 }] }, source.base.jump, ["allSpeeds", "jump"], "land", context),
    leap: speed(
      strMod === null || agiMod === null
        ? null
        : agiMod >= strMod
          ? { value: agiMod / 2, contributions: [{ label: term("halfAgilityModifier"), value: agiMod / 2 }] }
          : { value: strMod / 2, contributions: [{ label: term("halfStrengthModifier"), value: strMod / 2 }] },
      source.base.leap,
      ["allSpeeds", "leap"],
      "land",
      context,
    ),
    // Climbing is the land Half Move as a Full Action: built from the
    // land rule, not the restricted Half, so load applies once.
    climb: speed(landRule("half"), source.base.climb, ["allSpeeds", "climb"], "land", context),
    swim: { half: { value: null, contributions: [] }, full: { value: null, contributions: [] } },
  };

  const swimFull = speed(strMod === null ? null : { value: strMod, contributions: [{ label: term("strengthModifier"), value: strMod }] }, source.base.swim.full, ["allSpeeds", "swim"], "swim", context);
  base.swim = {
    full: swimFull,
    half: swimFull.value === null
      ? { value: null, contributions: [] }
      : { value: Math.floor(swimFull.value / 2), contributions: [{ label: term("halfOfFull"), value: Math.floor(swimFull.value / 2) }] },
  };

  const mode = (key: "climb" | "swim" | "fly", modeSource: ModeSource | null, restriction: Restriction): ModeSpeeds | null => {
    if (!modeSource) return null;
    const targets = (speedKey: SpeedKey) => ["allSpeeds", MODE_ALL[key], `${MODE_PREFIX[key]}${capitalize(speedKey)}`];
    const rule = (speedKey: Exclude<SpeedKey, "sprint">): Statistic | null => {
      if (key === "swim") return null;
      const land = landRule(speedKey);
      if (key === "climb" || !land) return land;
      return { value: 2 * land.value, contributions: land.contributions.map((entry) => ({ label: term("flightDoubled", { source: entry.label }), value: 2 * entry.value })) };
    };
    const one = (speedKey: Exclude<SpeedKey, "sprint">) => {
      const result = speed(rule(speedKey), modeSource[speedKey], targets(speedKey), restriction, context);
      if (result.value === null && key === "swim") diagnostics.push({ code: "unavailableInput", target: targets(speedKey).at(-1)!, detail: "formula" });
      return result;
    };
    return {
      half: one("half"),
      full: one("full"),
      charge: one("charge"),
      run: one("run"),
      sprint: modeSource.sprint ? speed(null, modeSource.sprint, targets("sprint"), restriction, context) : null,
    };
  };

  const burrow = source.burrow
    ? {
        half: speed(landRule("half"), source.burrow.half, ["allSpeeds", MODE_ALL.burrow, "burrowHalf"], "land", context),
        full: speed(landRule("full"), source.burrow.full, ["allSpeeds", MODE_ALL.burrow, "burrowFull"], "land", context),
      }
    : null;

  const prepared: PreparedMovement = {
    effectiveMode: "land",
    base,
    climb: mode("climb", source.climb, "land"),
    swim: mode("swim", source.swim, "swim"),
    fly: mode("fly", source.fly, "flight"),
    burrow,
  };
  if (source.mode === "land" || prepared[source.mode] !== null) {
    prepared.effectiveMode = source.mode;
  } else {
    diagnostics.push({ code: "movementModeUnavailable", detail: source.mode });
  }
  return prepared;
}

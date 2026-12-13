import type { Contribution } from "../../contribution.js";
import { ALTERNATE_MOVEMENT_MODES, type ActorMovement, type AlternateMovementMode } from "../../movement.js";

// ── Movement configuration ──────────────────────────────────────────────
//
// What the Settings page's Movement dialog edits: the Actor's authored
// per-speed formulas (MovementSource) for one movement group, and whether
// an alternate mode exists at all. It authors only; speeds are derived by
// the existing Movement stage (derivation/movement.ts), which replaces a
// speed's rule baseline with its formula and then applies Changes and load
// restrictions as ever. A blank formula inherits the standard calculation;
// where there is none (a Swim mode's speeds, any Sprint) the speed stays
// unavailable until a formula is given.
//
// Sprint is shown only where the Actor already has it: granting Sprint is
// separate design work, so the dialog never adds or removes one.

export const MOVEMENT_GROUPS = ["land", ...ALTERNATE_MOVEMENT_MODES] as const;
export type MovementGroup = (typeof MOVEMENT_GROUPS)[number];

type PreparedSpeed = { formula: string; value: number | null; contributions: Contribution[] } | null | undefined;

export type SpeedRow = {
  // The speed's path under system.movement ("base.half", "fly.run").
  path: string;
  labelKey: string;
  formula: string;
  // The standard calculation, or null when there is none.
  ruleKey: string | null;
  value: number | null;
  contributions: Contribution[];
};

export type MovementSection = { labelKey: string; rows: SpeedRow[] };

export type MovementGroupContext = {
  group: MovementGroup;
  // Land always exists; an alternate mode exists while its group does.
  alternate: boolean;
  available: boolean;
  sections: MovementSection[];
};

const MODE_SPEEDS = ["half", "full", "charge", "run"] as const;

const P = "DOS100.pc.settings.movement";

function row(path: string, labelKey: string, speed: PreparedSpeed, ruleKey: string | null): SpeedRow {
  return {
    path,
    labelKey,
    formula: speed?.formula ?? "",
    ruleKey,
    value: speed?.value ?? null,
    contributions: speed?.contributions ?? [],
  };
}

// The standard calculation of one speed of a mode, by the Movement stage's
// rules: climb and burrow are the land rule, flight twice it, and a swim
// mode has none.
function modeRule(mode: AlternateMovementMode, key: (typeof MODE_SPEEDS)[number]): string | null {
  if (mode === "swim") return null;
  if (mode === "fly") return `${P}.rule.flight.${key}`;
  return `${P}.rule.land.${key}`;
}

export function movementGroupContext(movement: ActorMovement, group: MovementGroup): MovementGroupContext {
  if (group === "land") {
    const base = movement.base;
    const speeds = MODE_SPEEDS.map((key) => row(`base.${key}`, `DOS100.movement.${key}`, base[key], `${P}.rule.land.${key}`));
    if (base.sprint) speeds.push(row("base.sprint", "DOS100.movement.sprint", base.sprint, null));
    return {
      group,
      alternate: false,
      available: true,
      sections: [
        { labelKey: `${P}.sections.landSpeeds`, rows: speeds },
        {
          labelKey: `${P}.sections.traversal`,
          rows: [
            row("base.jump", "DOS100.movement.jump", base.jump, `${P}.rule.jump`),
            row("base.leap", "DOS100.movement.leap", base.leap, `${P}.rule.leap`),
            row("base.climb", `${P}.landClimb`, base.climb, `${P}.rule.climb`),
            row("base.swim.half", "DOS100.movement.swimHalf", base.swim?.half, `${P}.rule.swimHalf`),
            row("base.swim.full", "DOS100.movement.swimFull", base.swim?.full, `${P}.rule.swimFull`),
          ],
        },
      ],
    };
  }
  if (group === "burrow") {
    const burrow = movement.burrow;
    return {
      group,
      alternate: true,
      available: burrow !== null && burrow !== undefined,
      sections: [{ labelKey: `${P}.sections.modeSpeeds`, rows: (["half", "full"] as const).map((key) => row(`burrow.${key}`, `DOS100.movement.${key}`, burrow?.[key], `${P}.rule.land.${key}`)) }],
    };
  }
  const mode = movement[group];
  const rows = MODE_SPEEDS.map((key) => row(`${group}.${key}`, `DOS100.movement.${key}`, mode?.[key], modeRule(group, key)));
  if (mode?.sprint) rows.push(row(`${group}.sprint`, "DOS100.movement.sprint", mode.sprint, null));
  return {
    group,
    alternate: true,
    available: mode !== null && mode !== undefined,
    sections: [{ labelKey: `${P}.sections.modeSpeeds`, rows }],
  };
}

// The group's authored state as the dialog showed it: whether it exists,
// and each shown speed's formula (Sprint's row only where it exists).
export type MovementGroupSnapshot = { available: boolean; formulas: Record<string, string> };

export function movementGroupSnapshot(context: MovementGroupContext): MovementGroupSnapshot {
  return {
    available: context.available,
    formulas: Object.fromEntries(context.sections.flatMap((section) => section.rows.map((speed) => [speed.path, speed.formula]))),
  };
}

const sameFormulas = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && a[key] === b[key]);
};

// Whether a save planned against `opened` would discard a change made
// since the dialog opened (another client, another window). A changed
// availability always conflicts: the dialog's whole meaning changed. A save
// that writes the whole group (restore or remove) conflicts with any
// change to it. A save of individual formulas conflicts only where a
// formula it writes changed meanwhile; formulas it doesn't touch aren't
// written, so another edit to them is kept.
export function movementGroupConflict(opened: MovementGroupSnapshot, current: MovementGroupSnapshot, update: Record<string, unknown>, group: MovementGroup): boolean {
  if (opened.available !== current.available) return true;
  const prefix = `system.movement.`;
  if (`${prefix}${group}` in update) return !sameFormulas(opened.formulas, current.formulas);
  return Object.keys(update).some((key) => {
    const path = key.slice(prefix.length).replace(/\.formula$/, "");
    return opened.formulas[path] !== current.formulas[path];
  });
}

// The one Actor update a save makes, under `system.movement`. Formulas are
// written by path, so an existing group keeps everything else (its Sprint);
// a restored group is written whole, without Sprint; a removed group is
// null, and the Actor's own update lifecycle (movementModeCorrection)
// returns a current mode it removes to land in the same write.
export function movementGroupUpdate(
  context: MovementGroupContext,
  formulas: Record<string, string>,
  available: boolean,
): Record<string, unknown> {
  const formulaOf = (path: string) => (formulas[path] ?? "").trim();
  const prefix = "system.movement";
  if (context.alternate && !available) {
    return context.available ? { [`${prefix}.${context.group}`]: null } : {};
  }
  if (context.alternate && !context.available) {
    const keys = context.group === "burrow" ? (["half", "full"] as const) : MODE_SPEEDS;
    const group: Record<string, unknown> = Object.fromEntries(keys.map((key) => [key, { formula: formulaOf(`${context.group}.${key}`) }]));
    if (context.group !== "burrow") group.sprint = null;
    return { [`${prefix}.${context.group}`]: group };
  }
  const update: Record<string, unknown> = {};
  for (const section of context.sections) {
    for (const speed of section.rows) {
      const formula = formulaOf(speed.path);
      if (formula !== speed.formula) update[`${prefix}.${speed.path}.formula`] = formula;
    }
  }
  return update;
}

import { type PcSystem } from "../../actors/pc.js";
import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../characteristic.js";
import { type Contributions } from "../../contribution.js";
import { MAX_ADVANCE } from "../../advances.js";
import { MAX_MYTHIC_ADVANCE, MYTHIC_CHARACTERISTIC_IDS, type MythicCharacteristicId } from "../../base-mythic-characteristics.js";
import { sortedLanguages } from "../../languages.js";
import { MAX_LUCK_UPGRADES, MAX_WOUND_UPGRADES } from "../../xp-operations.js";
import { selectedItemId } from "../../exclusive-activation.js";
import type { PreparedSense, SenseRange, SenseStage } from "../../derivation/senses.js";
import { type SenseRef, senseKey } from "../../sense.js";
import { canvasDetectionMode } from "../../sense-canvas.js";
import { DEFENSE_SECTIONS, type DefenseSection, type DefenseStage, type PreparedDefense } from "../../derivation/defenses.js";
import { matchLines, operationText, operationWithStage, targetText } from "../items/defense-context.js";
import type { Defense } from "../../defense.js";

// Render context for Record → Basics, from the prepared Actor alone: the
// unified Characteristics table, the owned Race and Soldier Type tables,
// Size, the permanent upgrades and Languages. Every value shown is
// prepared; the page writes only through the form (Creation, Burnt Luck)
// and the coordinated XP operations (pc-sheet.ts).

export type AdvanceControl = {
  // The applied count the pips show, out of `max`; the controls act on
  // the personal count, which is never below zero or past the cap.
  count: number;
  max: number;
  contributions: Contributions;
  canPurchase: boolean;
  canRefund: boolean;
};

export type BasicsCharacteristicRow = {
  kind: "ordinary" | "mythic";
  id: CharacteristicId;
  // A Mythic Characteristic established by Changes alone has no
  // foundational value.
  base: number | null;
  // Ordinary rows only: the stored allocation (a form field).
  creation: number | null;
  advance: AdvanceControl;
  value: number;
  contributions: Contributions;
  // Ordinary rows only.
  mod: { value: number; contributions: Contributions } | null;
};

// ── Senses ──────────────────────────────────────────────────────────────

export type BasicsSensePill = {
  key: string;
  name: string;
  activation: "passive" | "selectable";
  effective: boolean;
  // The shortest useful range note, e.g. "12 m", or "" when none applies.
  rangeLabel: string;
  tooltipHtml: string;
};

export type BasicsSenses = {
  pills: BasicsSensePill[];
  // The sensory mode control: present only with selectable Senses.
  modes: { value: string; label: string; selected: boolean }[] | null;
};

type Format = (key: string, data?: Record<string, unknown>) => string;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function rangeText(range: SenseRange, format: Format): string {
  if (range.formula === null) return format("DOS100.sense.basics.noLimit");
  if (range.value === null) return format("DOS100.sense.basics.rangeUnavailable");
  return format("DOS100.sense.basics.range", { metres: range.value });
}

function senseTooltip(sense: PreparedSense, format: Format): string {
  const lines: string[] = [];
  if (sense.description.trim() !== "") lines.push(escape(sense.description));
  lines.push(escape(format("DOS100.sense.basics.source", { source: sense.sourceLabel })));
  lines.push(escape(`${format(`DOS100.sense.basics.${sense.activation}`)}: ${format(sense.effective ? "DOS100.sense.basics.inEffect" : "DOS100.sense.basics.notInEffect")}`));
  if (sense.vision) lines.push(escape(`${format(`DOS100.sense.visionMode.${sense.vision.mode}`)} (${rangeText(sense.vision.range, format)})`));
  for (const detection of sense.detection) {
    const automated = canvasDetectionMode(detection) !== null;
    const parts = [format(`DOS100.sense.obstruction.${detection.obstruction}`), format(`DOS100.sense.resolution.${detection.resolution}`), rangeText(detection.range, format)];
    if (!automated) parts.push(format("DOS100.sense.basics.unautomated"));
    lines.push(escape(`${format(`DOS100.sense.detectionMode.${detection.mode}`)}: ${parts.join(", ")}`));
  }
  if (sense.computedChanges > 0) lines.push(escape(format("DOS100.sense.basics.changes", { count: sense.computedChanges })));
  if (sense.conditionalNotes > 0) lines.push(escape(format("DOS100.sense.basics.notes", { count: sense.conditionalNotes })));
  return `<strong>${escape(sense.name)}</strong><ul>${lines.map((line) => `<li>${line}</li>`).join("")}</ul>`;
}

// The pill's range: the vision's, else the first detection's, when it
// has a numeric one.
function pillRange(sense: PreparedSense, format: Format): string {
  const ranges = [sense.vision?.range, ...sense.detection.map((d) => d.range)].filter((r): r is SenseRange => r !== undefined);
  const first = ranges.find((range) => range.value !== null);
  return first && first.value !== null ? format("DOS100.sense.basics.range", { metres: first.value }) : "";
}

export function basicsSenses(stage: SenseStage, selected: SenseRef | null, format: Format): BasicsSenses {
  const key = (sense: PreparedSense) => senseKey({ itemId: sense.itemId, senseId: sense.id });
  const selectedKey = selected ? senseKey(selected) : "";
  const pills = stage.senses.map((sense) => ({
    key: key(sense),
    name: sense.name,
    activation: sense.activation,
    effective: sense.effective,
    rangeLabel: pillRange(sense, format),
    tooltipHtml: senseTooltip(sense, format),
  }));
  const modes =
    stage.selectable.length === 0
      ? null
      : [
          { value: "", label: format("DOS100.sense.basics.ordinary"), selected: !stage.selectable.some((s) => key(s) === selectedKey) },
          ...stage.selectable.map((sense) => ({ value: key(sense), label: `${sense.name} (${sense.sourceLabel})`, selected: key(sense) === selectedKey })),
        ];
  return { pills, modes };
}

// ── Defenses ────────────────────────────────────────────────────────────

export type BasicsDefensePill = { key: string; label: string; tooltipHtml: string };
export type BasicsDefenseSection = { key: DefenseSection; label: string; pills: BasicsDefensePill[] };

// What a Defense does, as lines: classification and target, operation,
// criteria.
function ruleLines(defense: Defense, localize: (key: string) => string): string[] {
  const lines = [`${localize(`DOS100.defense.classification.${defense.classification}`)}: ${targetText(defense, localize)}`];
  const operation = operationWithStage(defense, localize);
  if (operation !== "") lines.push(operation);
  const criteria = matchLines(defense, localize);
  if (defense.target !== "descriptive") lines.push(...(criteria.length > 0 ? criteria : [localize("DOS100.defense.basics.unconditional")]));
  return lines;
}

type DefenseVersion = { name: string; description: string; sources: string[]; lines: string[] };

// A stacking group's members by what Basics shows of them: its name,
// description (for a descriptive rule, the rule itself) and mechanics.
// Only members identical in all three are one version, listed once with
// all their sources.
function defenseVersions(prepared: PreparedDefense, localize: (key: string) => string): DefenseVersion[] {
  const members = prepared.stacking?.members ?? [{ sourceLabel: prepared.sourceLabel, defense: prepared.defense }];
  const versions = new Map<string, DefenseVersion>();
  for (const { sourceLabel, defense } of members) {
    const name = defense.name.trim();
    const description = defense.description.trim();
    const lines = ruleLines(defense, localize);
    const key = JSON.stringify([name, description, lines]);
    const version = versions.get(key);
    if (version) {
      if (!version.sources.includes(sourceLabel)) version.sources.push(sourceLabel);
    } else versions.set(key, { name, description, sources: [sourceLabel], lines });
  }
  return [...versions.values()];
}

function defenseTooltip(prepared: PreparedDefense, versions: DefenseVersion[], format: Format): string {
  const { defense } = prepared;
  const lines: string[] = [];
  if (versions.length === 1) {
    const version = versions[0]!;
    if (version.description !== "") lines.push(version.description);
    lines.push(version.sources.length > 1 ? format("DOS100.defense.basics.sources", { sources: version.sources.join(", ") }) : format("DOS100.defense.basics.source", { source: version.sources[0]! }));
    lines.push(...version.lines);
  } else {
    // Differing versions of one rule: each shown whole (its own name and
    // text, with its sources), never as cumulative.
    lines.push(format("DOS100.defense.basics.variants"));
    for (const version of versions) {
      const rule = [version.name, version.description, ...version.lines].filter((part) => part !== "").join("; ");
      lines.push(format("DOS100.defense.basics.variant", { sources: version.sources.join(", "), rule }));
    }
  }
  if (defense.stacking) lines.push(format("DOS100.defense.basics.stacking", { identity: defense.stacking }));
  return `<strong>${escape(defense.name)}</strong><ul>${lines.map((line) => `<li>${escape(line)}</li>`).join("")}</ul>`;
}

// The prepared Defenses by section, in section order, empty sections left
// out. A pill is the Defense's name with its numeric operation ("Non-Silver
// ×0.5"); a prevention or suppression reads from its section. A stacking
// group whose members differ shows only its name: its tooltip lists the
// versions.
export function basicsDefenses(stage: DefenseStage, format: Format): BasicsDefenseSection[] {
  const localize = (key: string) => format(key);
  return DEFENSE_SECTIONS.map((key) => ({
    key,
    label: localize(`DOS100.defense.basics.section.${key}`),
    pills: stage.defenses
      .filter((prepared) => prepared.section === key)
      .map((prepared) => {
        const versions = defenseVersions(prepared, localize);
        const operation = prepared.defense.operation;
        return {
          key: `${prepared.itemId}.${prepared.defense.id}`,
          label: operation?.kind === "numeric" && versions.length === 1 ? `${prepared.defense.name} ${operationText(operation, localize)}` : prepared.defense.name,
          tooltipHtml: defenseTooltip(prepared, versions, format),
        };
      }),
  })).filter((section) => section.pills.length > 0);
}

export type CompositionRow = { id: string; name: string; img: string; selected: boolean };
export type CompositionTable = { rows: CompositionRow[]; noneSelected: boolean };

export type BasicsContext = {
  characteristicRows: BasicsCharacteristicRow[];
  creationTotal: number;
  races: CompositionTable;
  soldierTypes: CompositionTable;
  size: PcSystem["size"];
  wounds: AdvanceControl;
  luck: AdvanceControl;
  burntLuck: number;
  languages: { key: string; name: string; xpCost: number }[];
  language: { value: number; max: number | null; contributions: Contributions; overLimit: boolean };
};

type OwnedItem = { id: string; name: string; img: string | null; active: boolean };

const asCandidate = (type: string) => (item: OwnedItem) => ({ id: item.id, type, active: item.active });

function compositionTable(owned: readonly OwnedItem[], selectedId: string | null): CompositionTable {
  // At most one is selected; system.active is the selection, resolved by
  // the same rule as the derivation and the Dashboard's selector.
  const rows = owned.map((item) => ({ id: item.id, name: item.name, img: item.img ?? "icons/svg/item-bag.svg", selected: item.id === selectedId }));
  return { rows, noneSelected: !rows.some((row) => row.selected) };
}

export function basicsContext(system: PcSystem, owned: { races: readonly OwnedItem[]; soldierTypes: readonly OwnedItem[] }): BasicsContext {
  const ordinary: BasicsCharacteristicRow[] = CHARACTERISTIC_IDS.flatMap((id) => {
    const c = system.characteristics[id];
    // Only a Characteristic the character has gets a row; zero is a value.
    if (c.available !== "present" || c.value === null || c.mod.value === null) return [];
    return [
      {
        kind: "ordinary" as const,
        id,
        base: c.base,
        creation: c.creation,
        advance: {
          count: c.advancement,
          max: MAX_ADVANCE,
          contributions: c.advancementContributions,
          canPurchase: c.advancement < MAX_ADVANCE && c.advances < MAX_ADVANCE,
          canRefund: c.advances > 0,
        },
        value: c.value,
        contributions: c.contributions,
        mod: { value: c.mod.value, contributions: c.mod.contributions },
      },
    ];
  });
  const mythic: BasicsCharacteristicRow[] = MYTHIC_CHARACTERISTIC_IDS.flatMap((id: MythicCharacteristicId) => {
    const m = system.mythicCharacteristics[id];
    if (!m) return [];
    const purchased = system.mythicAdvances[id] ?? 0;
    return [
      {
        kind: "mythic" as const,
        id,
        base: m.base,
        creation: null,
        advance: {
          count: m.advancement,
          max: MAX_MYTHIC_ADVANCE,
          contributions: m.advancementContributions,
          canPurchase: m.advancement < MAX_MYTHIC_ADVANCE,
          canRefund: purchased > 0,
        },
        value: m.value,
        contributions: m.contributions,
        mod: null,
      },
    ];
  });
  const creationTotal = CHARACTERISTIC_IDS.reduce((sum, id) => sum + (system.characteristics[id].creation ?? 0), 0);
  const upgrades = system.wounds.upgrades;
  const purchasedLuck = system.luck.purchased;
  const count = Object.keys(system.languages ?? {}).length;
  return {
    characteristicRows: [...ordinary, ...mythic],
    creationTotal,
    races: compositionTable(owned.races, selectedItemId(owned.races.map(asCandidate("race")), "race")),
    soldierTypes: compositionTable(owned.soldierTypes, selectedItemId(owned.soldierTypes.map(asCandidate("soldierType")), "soldierType")),
    size: system.size,
    wounds: {
      count: Math.min(upgrades, MAX_WOUND_UPGRADES),
      max: MAX_WOUND_UPGRADES,
      contributions: [],
      canPurchase: upgrades < MAX_WOUND_UPGRADES,
      canRefund: upgrades > 0,
    },
    luck: {
      count: Math.min(purchasedLuck, MAX_LUCK_UPGRADES),
      max: MAX_LUCK_UPGRADES,
      contributions: [],
      canPurchase: purchasedLuck < MAX_LUCK_UPGRADES,
      canRefund: purchasedLuck > 0,
    },
    burntLuck: system.luck.burnt,
    languages: sortedLanguages(system.languages ?? {}),
    language: {
      value: count,
      max: system.language?.max ?? null,
      contributions: system.language?.contributions ?? [],
      overLimit: system.language?.max !== null && system.language?.max !== undefined && count > system.language.max,
    },
  };
}

// The Action editor's Phase 19.4 rows, pure: initiating Tests, failure
// handling, the inherited Evasion row, named responses, delivered Effects
// and the measured template. The sheet adds them to its context; the
// browser tier renders them without Foundry.

import { CHARACTERISTIC_IDS, type CharacteristicId } from "../../characteristic.js";
import {
  type AuthoredAction,
  type DeliveryDuration,
  type EffectDelivery,
  type TestOption,
  DELIVERY_TRIGGERS,
  EVASION_RESPONSE_ID,
  SCATTER_MODES,
  TEMPLATE_SHAPES,
  dealsPayload,
  durationHasAmount,
  effectiveDeliveries,
  effectiveEvasion,
  effectiveOnFailure,
  effectiveResponses,
  effectiveTemplate,
  effectiveTests,
  isResponseTrigger,
  linkableResponses,
  templateUses,
} from "../../items/action-authoring.js";
import type { ActionSpecialRules } from "../../items/special-rules.js";

export type EditorText = {
  localize(key: string): string;
  format(key: string, data: Record<string, string>): string;
};

const ATTACK_TYPES = new Set(["meleeAttack", "naturalAttack", "rangedAttack", "thrownAttack"]);

export const abbr = (id: CharacteristicId, text: EditorText): string => text.localize(`DOS100.characteristic.${id}.abbr`);
const pad = (n: number): string => String(n).padStart(2, "0");

// One Test option as a row: what it tests, what it allows, its bonus and
// thresholds.
export type TestRow = {
  id: string;
  name: string;
  detail: string;
  allowed: string;
  bonus: string;
  critical: string;
  first: boolean;
};

export function testRow(test: TestOption, index: number, text: EditorText): TestRow {
  const skill = test.basis.type === "skill";
  const name = test.basis.type === "skill" ? test.basis.name : text.localize(`DOS100.characteristic.${test.basis.characteristic}.full`);
  return {
    id: test.id,
    name,
    detail: [index === 0 ? text.localize("DOS100.action.tests.default") : "", skill ? text.localize("DOS100.action.tests.skill") : ""].filter(Boolean).join(" · "),
    allowed: test.basis.type === "skill" ? test.basis.characteristics.map((c) => abbr(c, text)).join(", ") : abbr(test.basis.characteristic, text),
    bonus: test.bonus.trim() || "—",
    critical: text.format("DOS100.action.tests.criticalRange", { success: pad(test.critical.success), failure: pad(test.critical.failure) }),
    first: index === 0,
  };
}

export function testLabel(test: TestOption, text: EditorText): string {
  const row = testRow(test, 1, text);
  return test.bonus.trim() ? `${row.name} (${test.bonus.trim()})` : row.name;
}

export type EvasionRow = {
  stateKey: string;
  allowed: string;
  bonus: string;
  editable: boolean;
  restorable: boolean;
};

export type ResponseRow = { id: string; name: string; resolutionKey: string; options: string };

export type DeliveryRow = {
  id: string;
  name: string;
  img: string;
  triggerKey: string;
  response: string;
  recipientKey: string;
  duration: string;
  durationDetail: string;
};

export function durationText(duration: DeliveryDuration, text: EditorText): { text: string; detail: string } {
  const choice = text.localize(`DOS100.delivery.duration.choice.${duration.choice}`);
  if (duration.choice === "default") return { text: text.localize("DOS100.delivery.duration.default"), detail: "" };
  const main = durationHasAmount(duration.choice) ? text.format("DOS100.delivery.duration.counted", { amount: duration.amount, unit: choice }) : choice;
  const detail = [
    duration.expiration ? text.localize(`DOS100.effect.duration.expiration.${duration.expiration}`) : "",
    duration.anchor ? text.localize(`DOS100.delivery.duration.anchors.${duration.anchor}`) : "",
  ].filter(Boolean).join(" · ");
  return { text: main, detail };
}

// The responses a delivery may link to, named for the reader.
export const responseChoices = (action: AuthoredAction, text: Pick<EditorText, "localize">): { id: string; name: string }[] =>
  linkableResponses(action, text.localize("DOS100.action.responses.legacyName")).map((r) => (r.id === EVASION_RESPONSE_ID ? { ...r, name: text.localize("DOS100.action.evasion.name") } : r));

export function deliveryRows(deliveries: readonly EffectDelivery[], responses: readonly { id: string; name: string }[], text: EditorText): DeliveryRow[] {
  return deliveries.map((delivery) => {
    const duration = durationText(delivery.duration, text);
    return {
      id: delivery.id,
      name: delivery.effect.name,
      img: delivery.effect.img || "icons/svg/aura.svg",
      triggerKey: DELIVERY_TRIGGERS[delivery.trigger],
      response: isResponseTrigger(delivery.trigger) ? (responses.find((r) => r.id === delivery.responseId)?.name ?? "") : "",
      recipientKey: `DOS100.delivery.recipient.${delivery.recipient}`,
      duration: duration.text,
      durationDetail: duration.detail,
    };
  });
}

type Option = { value: string; labelKey: string; selected: boolean };
const options = (values: readonly string[], selected: string, key: (v: string) => string): Option[] => values.map((value) => ({ value, labelKey: key(value), selected: value === selected }));

// The authored Blast and Kill of an Automatic template: the Action's own
// override values, read as written. Rounds can supply their own.
export function authoredRadii(rules: ActionSpecialRules | undefined, text: EditorText): string[] {
  return (["blast", "kill"] as const).flatMap((rule) => {
    const override = rules?.[rule];
    if (!override || override.mode !== "override" || !override.formula) return [];
    return [text.format("DOS100.action.template.radius", { rule: text.localize(`DOS100.action.specialRules.${rule}`), value: override.formula })];
  });
}

export type AuthoringContext = ReturnType<typeof authoringContext>;

export function authoringContext(action: AuthoredAction & { name?: string; specialRules?: ActionSpecialRules }, text: EditorText) {
  const attack = ATTACK_TYPES.has(action.type);
  const healing = action.type === "healing";
  const payload = dealsPayload(action);
  const tests = effectiveTests(action);
  const failure = effectiveOnFailure(action);
  const legacyName = text.localize("DOS100.action.responses.legacyName");
  const linkable = responseChoices(action, text);
  const evasion = effectiveEvasion(action);
  const template = effectiveTemplate(action);
  const uses = templateUses(template.shape);
  const automatic = template.shape === "automatic";
  const radii = automatic ? authoredRadii(action.specialRules, text) : [];
  return {
    attack,
    healing,
    payload,
    firing: action.type === "rangedAttack",
    labels: {
      dice: healing ? "DOS100.action.damage.dice.healingLabel" : "DOS100.action.damage.dice.label",
      base: healing ? "DOS100.action.damage.healingBase" : "DOS100.action.damage.base",
    },
    // Healing always carries its payload; the toggle is for the others.
    showDealsDamage: !healing,
    tests: tests.map((test, i) => testRow(test, i, text)),
    testsRequired: attack,
    testsAlternatives: tests.length > 1,
    onFailure: {
      shown: tests.length > 0,
      consume: failure.consume,
      roll: failure.roll,
      rollShown: payload,
      rollLabelKey: healing ? "DOS100.action.onFailure.rollHealing" : "DOS100.action.onFailure.rollDamage",
    },
    evasion: evasion.state === "none" ? null : {
      stateKey: `DOS100.action.evasion.${evasion.state === "disabled" ? "disabled" : evasion.state}`,
      allowed: evasion.state === "disabled" ? "—" : evasion.characteristics.map((c) => abbr(c, text)).join(" / "),
      bonus: evasion.state === "disabled" ? "" : evasion.bonus,
      editable: evasion.state !== "disabled",
      restorable: evasion.state !== "default",
    } satisfies EvasionRow,
    responses: effectiveResponses(action, legacyName).map((response): ResponseRow => ({
      id: response.id,
      name: response.name,
      resolutionKey: `DOS100.action.responses.resolutions.${response.resolution}`,
      options: response.options.map((o) => testLabel(o, text)).join(" / "),
    })),
    deliveries: deliveryRows(effectiveDeliveries(action), linkable, text),
    template: {
      shapes: options(TEMPLATE_SHAPES, template.shape, (v) => `DOS100.action.template.shapes.${v}`),
      shape: template.shape,
      automatic,
      radii,
      noRadii: automatic && radii.length === 0,
      uses,
      size: template.size,
      sizeLabelKey: template.shape === "circle" ? "DOS100.action.template.sizeCircle" : "DOS100.action.template.sizeLength",
      angle: template.angle,
      width: template.width,
      placement: uses.placement && !automatic,
      origins: options(["user", "selectedPoint"], template.origin, (v) => `DOS100.action.template.origins.${v}`),
      count: template.count,
      scatterShown: attack,
      scatters: options(SCATTER_MODES, template.scatter, (v) => `DOS100.action.template.scatters.${v}`),
    },
  };
}

// For a dialog's Characteristic choices.
export function characteristicOptions(selected: readonly CharacteristicId[], allowed: readonly CharacteristicId[] = CHARACTERISTIC_IDS, text?: EditorText) {
  return allowed.map((id) => ({ value: id, label: text ? text.localize(`DOS100.characteristic.${id}.full`) : `DOS100.characteristic.${id}.full`, abbrKey: `DOS100.characteristic.${id}.abbr`, checked: selected.includes(id), selected: selected[0] === id }));
}

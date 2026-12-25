import { ARMOR_RATING_DAMAGE_TYPES } from "./armor-rating.js";
import type { DamageResistanceLocation } from "./damage-resistance.js";
import { type DurationReading, type EffectDuration, durationReading } from "./items/effect-duration.js";
import { usesMaximum } from "./items/action.js";
import { durationText } from "./duration-text.js";

// Lazily built and cached per language, matching Foundry's own idiom for
// this exact problem (Localization#getListFormatter's `#formatters[key]
// ??= new Intl.ListFormat(...)`) — constructing an Intl.NumberFormat is
// comparatively expensive, and game.i18n.lang can't change without a full
// page reload (the "core.language" client setting is requiresReload:
// true), so there's never a stale entry to invalidate.
const numberFormatsByLanguage = new Map<string, Intl.NumberFormat>();

function localizedNumberFormat(): Intl.NumberFormat {
  const lang = game.i18n.lang;
  let format = numberFormatsByLanguage.get(lang);
  if (format === undefined) {
    format = new Intl.NumberFormat(lang, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    numberFormatsByLanguage.set(lang, format);
  }
  return format;
}

// A number as the localizeNumber helper shows it, for text built in code.
export function localizeNumber(value: number): string {
  return localizedNumberFormat().format(value);
}

function gameDurationText(reading: DurationReading | null): string {
  return durationText(reading, { localize: (key) => game.i18n.localize(key), format: (key, data) => game.i18n.format(key, data), number: localizeNumber });
}

export function registerHandlebarsHelpers(): void {
  // An Effect's duration as it reads now (items/effect.ts durationReading),
  // in its owning Actor's scope when given one,
  // and any other duration reading (a Status source's), as short text.
  Handlebars.registerHelper("effectDurationText", (duration: unknown, scope: unknown) => (duration && typeof duration === "object" ? gameDurationText(durationReading(duration as EffectDuration, scope instanceof Map ? scope : undefined)) : ""));
  Handlebars.registerHelper("durationReadingText", (reading: unknown) => gameDurationText((reading ?? null) as DurationReading | null));

  // Generic string-join helper for building a localization key from a fixed
  // prefix plus a dynamic document/schema key, e.g.
  // {{localize (concat "DOS100.characteristic." @key ".abbr")}}. Handlebars
  // has no built-in equivalent. The last argument is always the Handlebars
  // options hash, not part of the string.
  Handlebars.registerHelper("concat", (...args: unknown[]) => {
    args.pop();
    return args.join("");
  });

  // Region-aware number display (thousands separators, decimal marks, etc.),
  // keyed off Foundry's own configured interface language rather than the
  // system's registered "numberFormat" helper (fixed decimals/sign, no
  // grouping — a different job, and reusing its name would overwrite the
  // global registration Foundry's own templates rely on). Capped at 2
  // fraction digits so values like Movement speeds, which may carry
  // decimals, don't spill full floating-point precision into the UI;
  // whole numbers are unaffected since none is required.
  // An unavailable prepared value (null) reads as a dash, never as 0.
  Handlebars.registerHelper("localizeNumber", (value: unknown) =>
    value === null || value === undefined ? "—" : localizedNumberFormat().format(Number(value)),
  );

  // A uses pool's maximum (items/action.ts), in the owning Actor's scope
  // when the sheet gives one; null, a dash, when its formula doesn't
  // resolve.
  Handlebars.registerHelper("usesMaximum", (uses: unknown, scope: unknown) =>
    uses && typeof uses === "object" ? usesMaximum(uses as { max: number; formula?: string }, scope instanceof Map ? scope : undefined) : null,
  );

  // Builds a fixed-length array of booleans for a dot/pip progress display,
  // e.g. {{#each (filledPips this.advancement 5)}} — the first `filled`
  // entries are true. Handlebars has no numeric range/loop-counter helper.
  Handlebars.registerHelper("filledPips", (filled: unknown, total: unknown) => {
    const filledCount = Number(filled);
    return Array.from({ length: Number(total) }, (_, i) => i < filledCount);
  });

  // Strict-equality comparison for template conditionals, e.g.
  // {{#if (eq actor.system.movement.mode "land")}} — Handlebars' {{#if}} has
  // no built-in comparison operator.
  Handlebars.registerHelper("eq", (a: unknown, b: unknown) => a === b);

  // Numeric greater-than comparison, e.g. {{#if (gt this.item.system.quantity 1)}}.
  Handlebars.registerHelper("gt", (a: unknown, b: unknown) => Number(a) > Number(b));

  // Builds the Contribution breakdown as an HTML string for Foundry's native
  // data-tooltip-html attribute, written directly onto whatever element is
  // actually hovered/clicked at each call site (a <button> in the
  // Characteristics grid can't reliably forward pointer events to a nested
  // element carrying the attribute, so it has to live on the real element).
  // Returned as a plain string, not a SafeString: Handlebars' default
  // attribute-context escaping is what makes this round-trip correctly
  // through the browser's own attribute parsing back into real markup once
  // TooltipManager reads it.
  // An optional fourth argument is a hint shown beneath the breakdown (a
  // rollable value's Click and Shift + Click help).
  Handlebars.registerHelper("contributionTooltipHtml", (label: unknown, value: unknown, contributions: unknown, hint: unknown) => {
    const footer = typeof hint === "string" && hint !== "" ? `<p class="dos100-tooltip-hint">${foundry.utils.escapeHTML(hint)}</p>` : "";
    return `<div class="dos100-tooltip">${tooltipHeader(label, value)}${tooltipRows(contributions as TooltipRow[])}${footer}</div>`;
  });

  // A Damage Resistance location's tooltip, in the same markup: the
  // location and its Universal (weakest) figure, then each damage type's
  // breakdown. When all three agree, one breakdown stands for them all.
  // Overlapping Armor and a Lost or Destroyed location are stated, not
  // implied.
  Handlebars.registerHelper("drTooltipHtml", (location: unknown) => {
    const dr = location as DamageResistanceLocation;
    const tracks = ARMOR_RATING_DAMAGE_TYPES.map((type) => ({ type, track: dr[type] }));
    const uniform = tracks.every(({ track }) => JSON.stringify(track) === JSON.stringify(tracks[0]!.track));
    let body: string;
    if (!dr.operational) {
      const condition = game.i18n.localize(`DOS100.bodyState.condition.${dr.condition}`);
      body = tooltipRows([{ label: game.i18n.format("DOS100.damageResistance.disabled", { condition }), value: "" }]);
    }
    else if (uniform) body = tooltipRows(dr.piercing.contributions);
    else body = tracks.map(({ type, track }) => tooltipHeader(game.i18n.localize(`DOS100.armor.rating.${type}`), track.value) + tooltipRows(track.contributions)).join("");
    // A disabled location keeps its fitted Armor, but none of it protects.
    if (dr.operational && dr.armorSources.length > 1) {
      body += tooltipRows([{ label: game.i18n.localize("DOS100.damageResistance.overlap"), value: dr.armorSources.map((source) => source.label).join(", ") }]);
    }
    return `<div class="dos100-tooltip">${tooltipHeader(dr.label, dr.value)}${body}</div>`;
  });

  // The Energy Shield sources protecting the Actor, primary first: each
  // one's role and its own pool (remaining Integrity against its maximum),
  // then its own recharge countdown and Rate. Each source is independent,
  // so nothing here is summed.
  Handlebars.registerHelper("energyShieldsTooltipHtml", (sources: unknown) => {
    const list = sources as { name: string; role: string; integrity: number | null; remainingDelay: number | null; maximum: { value: number }; rechargeDelay: { value: number }; rechargeRate: { value: number } }[];
    const format = localizedNumberFormat();
    const number = (value: number | null) => (value === null ? "—" : format.format(value));
    const signed = (value: number) => (value > 0 ? `+${format.format(value)}` : format.format(value));
    const body = list
      .map(
        (source) =>
          tooltipHeader(`${source.name} (${game.i18n.localize(`DOS100.energyShield.role.${source.role}`)})`, `${number(source.integrity)} / ${number(source.maximum.value)}`) +
          tooltipRows([
            { label: game.i18n.localize("DOS100.energyShield.delay"), value: `${number(source.remainingDelay)} / ${number(source.rechargeDelay.value)}` },
            { label: game.i18n.localize("DOS100.energyShield.recharge"), value: signed(source.rechargeRate.value) },
          ]),
      )
      .join("");
    return `<div class="dos100-tooltip">${body}</div>`;
  });

  // The preparation's notices (derivation-notices.ts) under the same
  // tooltip header, as a bulleted list: they're sentences, not values.
  Handlebars.registerHelper("noticesTooltipHtml", (notices: unknown) => {
    const esc = foundry.utils.escapeHTML;
    const list = notices as string[];
    const header = tooltipHeader(game.i18n.localize("DOS100.derivation.notices.label"), list.length);
    const items = list.map((notice) => `<li>${esc(notice)}</li>`).join("");
    return `<div class="dos100-tooltip">${header}<ul class="dos100-tooltip-list">${items}</ul></div>`;
  });
}

type TooltipRow = { label: unknown; value: unknown };

const display = (value: unknown) => (value === null || value === undefined ? "—" : value);

function tooltipHeader(label: unknown, value: unknown): string {
  const esc = foundry.utils.escapeHTML;
  return (
    `<div class="dos100-tooltip-header">` +
    `<span class="dos100-tooltip-header-label">${esc(label)}</span>` +
    `<span class="dos100-tooltip-header-value">${esc(display(value))}</span>` +
    `</div>`
  );
}

function tooltipRows(rows: TooltipRow[]): string {
  const esc = foundry.utils.escapeHTML;
  return rows
    .map(
      (row) =>
        `<div class="dos100-tooltip-row">` +
        `<span class="dos100-tooltip-row-label">${esc(row.label)}</span>` +
        `<span class="dos100-tooltip-row-value">${esc(row.value)}</span>` +
        `</div>`,
    )
    .join("");
}

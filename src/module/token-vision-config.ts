import { worldVisionAutomation } from "./documents/token.js";
import { TOKEN_VISION_OVERRIDES, VISION_FLAG, tokenVisionOverride } from "./vision-automation.js";

// The token's own vision automation override, in Foundry's native Token
// configuration (placed tokens and the Prototype Token alike): a select on
// the Vision tab, submitted with the rest of the form as the system's
// token flag (vision-automation.ts). Shown only for PC tokens, the only
// ones whose Senses are automated.

type TokenApplication = {
  id: string;
  actor?: Actor | null;
  token?: { flags?: Record<string, Record<string, unknown> | undefined> } | null;
};

const MARKER = "data-dos100-vision-automation";

function injectVisionAutomation(app: TokenApplication, element: HTMLElement): void {
  if (app.actor?.type !== "pc") return;
  const tab = element.querySelector<HTMLElement>('.tab[data-tab="vision"]');
  if (!tab || tab.querySelector(`[${MARKER}]`)) return;
  const localize = (key: string) => game.i18n.localize(key);
  const current = tokenVisionOverride(app.token?.flags?.[game.system.id]?.[VISION_FLAG]);
  const id = `${app.id}-dos100-vision-automation`;

  const fieldset = document.createElement("fieldset");
  fieldset.setAttribute(MARKER, "");
  const legend = document.createElement("legend");
  legend.textContent = localize("DOS100.visionAutomation.token.legend");
  const group = document.createElement("div");
  group.className = "form-group";
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = localize("DOS100.visionAutomation.token.label");
  const fields = document.createElement("div");
  fields.className = "form-fields";
  const select = document.createElement("select");
  select.id = id;
  select.name = `flags.${game.system.id}.${VISION_FLAG}`;
  for (const value of TOKEN_VISION_OVERRIDES) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = localize(`DOS100.visionAutomation.token.${value}`);
    option.selected = value === current;
    select.append(option);
  }
  fields.append(select);
  const hint = document.createElement("p");
  hint.className = "hint";
  hint.textContent = localize(worldVisionAutomation() ? "DOS100.visionAutomation.token.hint" : "DOS100.visionAutomation.token.worldDisabled");
  group.append(label, fields, hint);
  fieldset.append(legend, group);
  tab.prepend(fieldset);
}

export function registerTokenVisionConfig(): void {
  for (const hook of ["renderTokenConfig", "renderPrototypeTokenConfig"]) {
    Hooks.on(hook, (app, element) => injectVisionAutomation(app as TokenApplication, element as HTMLElement));
  }
}

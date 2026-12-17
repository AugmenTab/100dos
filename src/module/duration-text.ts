import type { DurationReading } from "./items/effect-duration.js";

export type DurationTextOptions = {
  localize: (key: string) => string;
  format: (key: string, data: Record<string, string>) => string;
  number: (value: number) => string;
};

// A duration reading as the sheets show it, short: "3 rds", "3 rds, End
// of Turn", "0 rds" (zero is a count), "Unknown", "Indefinite", "Until
// treated", "Until End of Combat".
export function durationText(reading: DurationReading | null, text: DurationTextOptions): string {
  if (!reading) return "";
  const P = "DOS100.effect.duration";
  switch (reading.kind) {
    case "counted": {
      const count = `${text.number(reading.value)} ${text.localize(`${P}.abbr.${reading.unit}`)}`;
      return reading.boundary ? text.format(`${P}.countedBoundary`, { count, boundary: text.localize(`${P}.expiration.${reading.boundary}`) }) : count;
    }
    case "formula": {
      const count = `${reading.formula} ${text.localize(`${P}.abbr.${reading.unit}`)}`;
      return reading.boundary ? text.format(`${P}.countedBoundary`, { count, boundary: text.localize(`${P}.expiration.${reading.boundary}`) }) : count;
    }
    case "unknown":
      return text.localize(`${P}.unknown`);
    case "indefinite":
      return text.localize(`${P}.kind.indefinite`);
    case "treatment":
      return text.localize(`${P}.untilTreated`);
    case "event":
      return reading.event ? text.format(`${P}.until`, { event: text.localize(`${P}.event.${reading.event}`) }) : text.localize(`${P}.kind.event`);
  }
}

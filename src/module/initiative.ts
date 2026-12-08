import { type Contributions } from "./contribution.js";

// The prepared Initiative modifier (added to 1d10 when the roll is made,
// never rolled during preparation). Null when Agility is unavailable.
// Nothing is stored.
export type Initiative = {
  value: number | null;
  contributions: Contributions;
};

// A prepared distance in metres, with its explanation. Null when an input
// is unavailable.
export type PreparedRange = {
  value: number | null;
  contributions: Contributions;
};

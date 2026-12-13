import { type Result, err } from "../result.js";

// result.ts's `ok` fixes the error type to string[]; these results carry
// typed errors.
function ok<T>(value: T): Result<T, never> {
  return { ok: true, value, warnings: [] };
}

// ── Deterministic formulas ──────────────────────────────────────────────
//
// The narrow evaluator for Change formulas during preparation. It is not
// a roll engine: no dice, no randomness, no functions, no JavaScript. A
// formula is arithmetic over finite numbers and references:
//
//   formula   := sum
//   sum       := product (("+" | "-") product)*
//   product   := unary (("*" | "/") unary)*
//   unary     := ("+" | "-") unary | primary
//   primary   := number | reference | "(" sum ")"
//   number    := digits ["." digits] | "." digits
//   reference := "@" name ("." name)*      e.g. @str.mod, @mythic.tou
//
// A reference must be one of the documented paths (KNOWN_REFERENCES), and
// it must be available in the scope the evaluating stage gives: a stage
// only exposes values resolved before it, so a reference to a peer in the
// same stage, a later stage, or a missing input fails rather than reading
// a stale or zero value. Every failure is a typed error; nothing falls
// back to zero.

export type FormulaError =
  | { kind: "empty" }
  | { kind: "syntax"; detail: string }
  | { kind: "unknownReference"; reference: string }
  | { kind: "unavailableReference"; reference: string }
  | { kind: "divisionByZero" }
  | { kind: "notFinite" };

// A reference's value in one scope: a number, or unavailable (a missing
// input, or a value its stage hasn't resolved yet).
export type FormulaScope = ReadonlyMap<string, number | null>;

const CHARACTERISTIC_REFERENCE_IDS = ["str", "tou", "agi", "wfr", "wfm", "int", "per", "crg", "cha", "ldr"];

// Every path a formula may name, whether or not a given stage exposes it.
// `@<id>.base` is a Characteristic's resolved base (composition, creation
// allocation and Advances, before Changes); `@<id>.value` and `@<id>.mod`
// are its final value and modifier; `@mythic.<id>` a Mythic value.
// `@perceptiveRange` is the resolved Perceptive Range in metres, exposed
// only to the Senses stage, which runs after Resources.
export const KNOWN_REFERENCES: ReadonlySet<string> = new Set([
  ...CHARACTERISTIC_REFERENCE_IDS.flatMap((id) => [`${id}.base`, `${id}.value`, `${id}.mod`]),
  "mythic.str",
  "mythic.tou",
  "mythic.agi",
  "perceptiveRange",
]);

type Token =
  | { type: "number"; value: number }
  | { type: "reference"; name: string }
  | { type: "operator"; value: "+" | "-" | "*" | "/" }
  | { type: "open" }
  | { type: "close" };

function tokenize(text: string): Result<Token[], FormulaError> {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if ("+-*/".includes(char)) {
      tokens.push({ type: "operator", value: char as "+" | "-" | "*" | "/" });
      index += 1;
      continue;
    }
    if (char === "(" || char === ")") {
      tokens.push({ type: char === "(" ? "open" : "close" });
      index += 1;
      continue;
    }
    const number = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(index));
    if (number) {
      tokens.push({ type: "number", value: Number(number[0]) });
      index += number[0].length;
      continue;
    }
    const reference = /^@([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)*)/.exec(text.slice(index));
    if (reference) {
      tokens.push({ type: "reference", name: reference[1]! });
      index += reference[0].length;
      continue;
    }
    return err({ kind: "syntax", detail: `unexpected "${char}" at ${index + 1}` });
  }
  return ok(tokens);
}

class Parser {
  private position = 0;

  constructor(
    private readonly tokens: Token[],
    private readonly scope: FormulaScope,
  ) {}

  parse(): Result<number, FormulaError> {
    const value = this.sum();
    if (!value.ok) return value;
    if (this.position < this.tokens.length) return err({ kind: "syntax", detail: "unexpected input after the formula" });
    return value;
  }

  private peek(): Token | undefined {
    return this.tokens[this.position];
  }

  private sum(): Result<number, FormulaError> {
    let left = this.product();
    while (left.ok) {
      const token = this.peek();
      if (token?.type !== "operator" || (token.value !== "+" && token.value !== "-")) break;
      this.position += 1;
      const right = this.product();
      if (!right.ok) return right;
      left = ok(token.value === "+" ? left.value + right.value : left.value - right.value);
    }
    return left;
  }

  private product(): Result<number, FormulaError> {
    let left = this.unary();
    while (left.ok) {
      const token = this.peek();
      if (token?.type !== "operator" || (token.value !== "*" && token.value !== "/")) break;
      this.position += 1;
      const right = this.unary();
      if (!right.ok) return right;
      if (token.value === "/" && right.value === 0) return err({ kind: "divisionByZero" });
      left = ok(token.value === "*" ? left.value * right.value : left.value / right.value);
    }
    return left;
  }

  private unary(): Result<number, FormulaError> {
    const token = this.peek();
    if (token?.type === "operator" && (token.value === "+" || token.value === "-")) {
      this.position += 1;
      const operand = this.unary();
      if (!operand.ok) return operand;
      return ok(token.value === "-" ? -operand.value : operand.value);
    }
    return this.primary();
  }

  private primary(): Result<number, FormulaError> {
    const token = this.peek();
    if (!token) return err({ kind: "syntax", detail: "the formula ends too soon" });
    this.position += 1;
    switch (token.type) {
      case "number":
        return ok(token.value);
      case "reference": {
        if (!KNOWN_REFERENCES.has(token.name)) return err({ kind: "unknownReference", reference: `@${token.name}` });
        const value = this.scope.get(token.name);
        if (value === undefined || value === null) return err({ kind: "unavailableReference", reference: `@${token.name}` });
        return ok(value);
      }
      case "open": {
        const inner = this.sum();
        if (!inner.ok) return inner;
        if (this.peek()?.type !== "close") return err({ kind: "syntax", detail: "a parenthesis isn't closed" });
        this.position += 1;
        return inner;
      }
      default:
        return err({ kind: "syntax", detail: token.type === "close" ? "unexpected )" : `unexpected ${token.value}` });
    }
  }
}

// Evaluates a formula in a scope. The result is a finite number, or why
// there isn't one.
export function evaluateFormula(formula: string, scope: FormulaScope): Result<number, FormulaError> {
  if (formula.trim() === "") return err({ kind: "empty" });
  const tokens = tokenize(formula);
  if (!tokens.ok) return tokens;
  const value = new Parser(tokens.value, scope).parse();
  if (!value.ok) return value;
  if (!Number.isFinite(value.value)) return err({ kind: "notFinite" });
  return value;
}

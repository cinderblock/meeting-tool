// DrawingML shape guides (ECMA-376 Part 1 §20.1.9.11 gd, formulas per
// ST_GeomGuideFormula §20.1.10.?): each guide is `op arg…`, and an argument is
// a literal number or the name of an earlier guide, an adjust value or a
// built-in variable (§20.1.9.11's table: w, h, hc, ss, wd2, cd4, …).
// Angles are in 60000ths of a degree.

export type Op =
  | "*/"
  | "+-"
  | "+/"
  | "?:"
  | "abs"
  | "at2"
  | "cat2"
  | "cos"
  | "max"
  | "min"
  | "mod"
  | "pin"
  | "sat2"
  | "sin"
  | "sqrt"
  | "tan"
  | "val";

/** How many arguments each operator takes. */
const ARITY: Record<Op, number> = {
  "*/": 3,
  "+-": 3,
  "+/": 3,
  "?:": 3,
  abs: 1,
  at2: 2,
  cat2: 3,
  cos: 2,
  max: 2,
  min: 2,
  mod: 3,
  pin: 3,
  sat2: 3,
  sin: 2,
  sqrt: 1,
  tan: 2,
  val: 1,
};

/** A guide argument: a literal, or a name to look up. */
export type Arg = number | string;

export interface Guide {
  name: string;
  op: Op;
  args: Arg[];
}

/** One angle unit (1/60000 degree) in radians. */
export const ANGLE = Math.PI / 180 / 60000;

/** A literal number, or a name. */
export function arg(text: string): Arg {
  const n = Number(text);
  return text !== "" && Number.isFinite(n) ? n : text;
}

export function parseGuide(name: string, fmla: string): Guide {
  const [op, ...rest] = fmla.trim().split(/\s+/);
  if (!op || !(op in ARITY))
    throw new Error(`Guide ${name}: unknown formula operator in "${fmla}"`);
  const arity = ARITY[op as Op];
  if (rest.length < arity)
    throw new Error(`Guide ${name}: "${fmla}" needs ${arity} arguments`);
  return { name, op: op as Op, args: rest.slice(0, arity).map(arg) };
}

const div = (a: number, b: number) => (b === 0 ? 0 : a / b);

function apply(op: Op, x: number, y: number, z: number): number {
  switch (op) {
    case "*/":
      return div(x * y, z);
    case "+-":
      return x + y - z;
    case "+/":
      return div(x + y, z);
    case "?:":
      return x > 0 ? y : z;
    case "abs":
      return Math.abs(x);
    case "at2":
      return Math.atan2(y, x) / ANGLE;
    case "cat2":
      return x * Math.cos(Math.atan2(z, y));
    case "cos":
      return x * Math.cos(y * ANGLE);
    case "max":
      return Math.max(x, y);
    case "min":
      return Math.min(x, y);
    case "mod":
      return Math.sqrt(x * x + y * y + z * z);
    case "pin":
      return y < x ? x : y > z ? z : y;
    case "sat2":
      return x * Math.sin(Math.atan2(z, y));
    case "sin":
      return x * Math.sin(y * ANGLE);
    case "sqrt":
      return Math.sqrt(Math.max(0, x));
    case "tan":
      return x * Math.tan(y * ANGLE);
    case "val":
      return x;
  }
}

/** Angle constants: cd2 is half a circle, 3cd4 three quarters, … */
const ANGLES: Record<string, number> = {
  cd2: 10800000,
  cd4: 5400000,
  cd8: 2700000,
  "3cd4": 16200000,
  "3cd8": 8100000,
  "5cd8": 13500000,
  "7cd8": 18900000,
};

/** The guide environment of one shape: built-ins, then guides in order. */
export class Guides {
  private values = new Map<string, number>();

  constructor(
    readonly w: number,
    readonly h: number,
  ) {}

  /** A built-in variable, or undefined for names that aren't one. */
  private builtin(name: string): number | undefined {
    const { w, h } = this;
    switch (name) {
      case "w":
      case "r":
        return w;
      case "h":
      case "b":
        return h;
      case "l":
      case "t":
        return 0;
      case "hc":
        return w / 2;
      case "vc":
        return h / 2;
      case "ls":
        return Math.max(w, h);
      case "ss":
        return Math.min(w, h);
    }
    if (name in ANGLES) return ANGLES[name];
    // wd2 … wd32, hd2 … hd32, ssd2 … ssd32: the dimension divided by N.
    const m = /^(w|h|ss)d(\d+)$/.exec(name);
    if (m) {
      const n = Number(m[2]);
      const base = m[1] === "w" ? w : m[1] === "h" ? h : Math.min(w, h);
      return n > 0 ? base / n : undefined;
    }
    return undefined;
  }

  get(a: Arg): number {
    if (typeof a === "number") return a;
    const v = this.values.get(a) ?? this.builtin(a);
    if (v === undefined) throw new Error(`Unknown guide "${a}"`);
    return v;
  }

  set(name: string, value: number): void {
    this.values.set(name, value);
  }

  has(name: string): boolean {
    return this.values.has(name);
  }

  eval(g: Guide): number {
    const [x = 0, y = 0, z = 0] = g.args.map((a) => this.get(a));
    const v = apply(g.op, x, y, z);
    this.set(g.name, v);
    return v;
  }
}

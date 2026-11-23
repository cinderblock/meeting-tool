// The fonts the compiler lays text out with, where they come from, and what they stand
// in for. All are under free licences (OFL 1.1, or Bitstream Vera for DejaVu) and are
// fetched by scripts/fetch-fonts.ts into packages/pptx/fonts/, checked against these
// SHA-256 sums. Nothing here is committed as a binary.
//
// Microsoft's fonts (Calibri, Cambria, Arial, Aptos, ...) can't be shipped. The
// substitutes below share their glyph widths ("metric-compatible"), so lines break where
// PowerPoint breaks them, except Aptos, which has no such substitute yet.

export interface FontFile {
  /** File name in packages/pptx/fonts/ (and /fonts/ on the web app). */
  file: string;
  family: string;
  weight: 400 | 700;
  italic: boolean;
  /** Variable font: the weight is set with the `wght` axis. */
  variable?: boolean;
  source: { url: string; sha256: string; member?: string };
}

const GOOGLE =
  "https://raw.githubusercontent.com/google/fonts/06bfe0d62a98375cb09c942fa18e68bd32cff057/ofl";
const LIBERATION = {
  url: "https://github.com/liberationfonts/liberation-fonts/files/7261482/liberation-fonts-ttf-2.1.5.tar.gz",
  sha256: "7191c669bf38899f73a2094ed00f7b800553364f90e2637010a69c0e268f25d0",
};
const DEJAVU = {
  url: "https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.zip",
  sha256: "7576310b219e04159d35ff61dd4a4ec4cdba4f35c00e002a136f00e96a908b0a",
};

function google(
  dir: string,
  name: string,
  family: string,
  weight: 400 | 700,
  italic: boolean,
  sha256: string,
): FontFile {
  return {
    file: name,
    family,
    weight,
    italic,
    source: { url: `${GOOGLE}/${dir}/${name}`, sha256 },
  };
}

function liberation(
  style: string,
  family: string,
  weight: 400 | 700,
  italic: boolean,
): FontFile {
  const file = `${family.replace(/ /g, "")}-${style}.ttf`;
  return {
    file,
    family,
    weight,
    italic,
    source: { ...LIBERATION, member: `liberation-fonts-ttf-2.1.5/${file}` },
  };
}

function dejavu(name: string, weight: 400 | 700, italic: boolean): FontFile {
  return {
    file: name,
    family: "DejaVu Sans",
    weight,
    italic,
    source: { ...DEJAVU, member: `dejavu-fonts-ttf-2.37/ttf/${name}` },
  };
}

export const FONT_FILES: FontFile[] = [
  google(
    "carlito",
    "Carlito-Regular.ttf",
    "Carlito",
    400,
    false,
    "f6418f708baede9789daef5d458c0f53d2a888af9820e8062934e504fedc6595",
  ),
  google(
    "carlito",
    "Carlito-Bold.ttf",
    "Carlito",
    700,
    false,
    "bb5d20f79b82599ec72983597437373a80f2d2085fa91fc144fd74e876a594db",
  ),
  google(
    "carlito",
    "Carlito-Italic.ttf",
    "Carlito",
    400,
    true,
    "0b019225e58d702bfedcbd35c21696769f8ee115cb6343f84c2f240312450d1c",
  ),
  google(
    "carlito",
    "Carlito-BoldItalic.ttf",
    "Carlito",
    700,
    true,
    "b32928186c119599e03ca6a1ffc680fdcb7fac95772f4b95d989cf6cd3861517",
  ),
  google(
    "caladea",
    "Caladea-Regular.ttf",
    "Caladea",
    400,
    false,
    "f1e899278b7b4491aba5b6a8253c4b04c050cc59b21865be5c37559a775153cd",
  ),
  google(
    "caladea",
    "Caladea-Bold.ttf",
    "Caladea",
    700,
    false,
    "ae3cb2dcbc925809dd29d2a44e9802211cab66be541bacbfc9c08c74b27c3742",
  ),
  google(
    "caladea",
    "Caladea-Italic.ttf",
    "Caladea",
    400,
    true,
    "4359a8e24f748b6447b1ff6d7a174febe70961d29f8bb8634b56dacd740a3deb",
  ),
  google(
    "caladea",
    "Caladea-BoldItalic.ttf",
    "Caladea",
    700,
    true,
    "ccabaa7b7e2fdf253d2b1a5fa699dd8a3df8d835a9eb285ad82631a677eb76c0",
  ),
  {
    ...google(
      "sourcesans3",
      "SourceSans3%5Bwght%5D.ttf",
      "Source Sans 3",
      400,
      false,
      "042fe2cc0b933e328410d7acbd0aa6a1873dca5aef81875f4bc214b08825c7b9",
    ),
    file: "SourceSans3-VF.ttf",
    variable: true,
  },
  {
    ...google(
      "sourcesans3",
      "SourceSans3-Italic%5Bwght%5D.ttf",
      "Source Sans 3",
      400,
      true,
      "39e3ab05ccd7cb94907c31005bb5bec1d5432f0b096a2b782976e217a540eb6c",
    ),
    file: "SourceSans3-Italic-VF.ttf",
    variable: true,
  },
  ...(["Sans", "Serif", "Mono"] as const).flatMap((kind) => [
    liberation("Regular", `Liberation ${kind}`, 400, false),
    liberation("Bold", `Liberation ${kind}`, 700, false),
    liberation("Italic", `Liberation ${kind}`, 400, true),
    liberation("BoldItalic", `Liberation ${kind}`, 700, true),
  ]),
  dejavu("DejaVuSans.ttf", 400, false),
  dejavu("DejaVuSans-Bold.ttf", 700, false),
  dejavu("DejaVuSans-Oblique.ttf", 400, true),
  dejavu("DejaVuSans-BoldOblique.ttf", 700, true),
];

/**
 * What each requested typeface is drawn with. Keys are lower case. `metric` marks
 * substitutes with the same advance widths, so the report can say which are exact.
 */
export const SUBSTITUTES: Record<string, { family: string; metric: boolean }> =
  {
    calibri: { family: "Carlito", metric: true },
    "calibri light": { family: "Carlito", metric: false },
    cambria: { family: "Caladea", metric: true },
    "cambria math": { family: "Caladea", metric: false },
    arial: { family: "Liberation Sans", metric: true },
    helvetica: { family: "Liberation Sans", metric: true },
    "helvetica neue": { family: "Liberation Sans", metric: false },
    "arial narrow": { family: "Liberation Sans", metric: false },
    "times new roman": { family: "Liberation Serif", metric: true },
    times: { family: "Liberation Serif", metric: true },
    "courier new": { family: "Liberation Mono", metric: true },
    courier: { family: "Liberation Mono", metric: true },
    consolas: { family: "Liberation Mono", metric: false },
    aptos: { family: "Source Sans 3", metric: false },
    "aptos display": { family: "Source Sans 3", metric: false },
    "aptos narrow": { family: "Source Sans 3", metric: false },
    "segoe ui": { family: "Source Sans 3", metric: false },
    "segoe ui light": { family: "Source Sans 3", metric: false },
    "source sans pro": { family: "Source Sans 3", metric: true },
    verdana: { family: "DejaVu Sans", metric: false },
    tahoma: { family: "DejaVu Sans", metric: false },
    georgia: { family: "Caladea", metric: false },
    garamond: { family: "Caladea", metric: false },
    "century gothic": { family: "Liberation Sans", metric: false },
    "gill sans mt": { family: "Liberation Sans", metric: false },
    "trebuchet ms": { family: "Liberation Sans", metric: false },
    "franklin gothic book": { family: "Liberation Sans", metric: false },
    corbel: { family: "Carlito", metric: false },
    candara: { family: "Carlito", metric: false },
    constantia: { family: "Caladea", metric: false },
  };

/** When nothing matches: by whether the name looks serif or monospaced. */
export function fallbackFamily(name: string): string {
  const n = name.toLowerCase();
  if (/mono|courier|consol|code/.test(n)) return "Liberation Mono";
  if (
    /serif|times|roman|georgia|garamond|book|cambria|palatino/.test(n) &&
    !/sans/.test(n)
  )
    return "Liberation Serif";
  return "Liberation Sans";
}

/** Last resort for characters the chosen font lacks (symbols, arrows, box drawing). */
export const SYMBOL_FALLBACK = "DejaVu Sans";

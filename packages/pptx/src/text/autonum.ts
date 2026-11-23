// Numbered-list labels (ST_TextAutonumberScheme): the common Latin schemes and circled
// numbers. Others fall back to "1." with a note in the plan's known gaps.

function alpha(n: number): string {
  // a..z, then aa..zz as PowerPoint does (repeating the letter), not spreadsheet columns.
  const letter = String.fromCharCode(97 + ((n - 1) % 26));
  return letter.repeat(Math.floor((n - 1) / 26) + 1);
}

function roman(n: number): string {
  const table: [number, string][] = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  for (const [v, s] of table)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
}

export function autonumLabel(scheme: string, n: number): string {
  const m =
    /^(alphaLc|alphaUc|arabic|romanLc|romanUc)(ParenBoth|ParenR|Period|Plain|Minus)$/.exec(
      scheme,
    );
  if (m) {
    let core: string;
    switch (m[1]) {
      case "alphaLc":
        core = alpha(n);
        break;
      case "alphaUc":
        core = alpha(n).toUpperCase();
        break;
      case "romanLc":
        core = roman(n);
        break;
      case "romanUc":
        core = roman(n).toUpperCase();
        break;
      default:
        core = String(n);
    }
    switch (m[2]) {
      case "ParenBoth":
        return `(${core})`;
      case "ParenR":
        return `${core})`;
      case "Period":
        return `${core}.`;
      case "Minus":
        return `- ${core} -`;
      default:
        return core;
    }
  }
  if (scheme === "circleNumDbPlain" || scheme === "circleNumWdWhitePlain")
    return n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : String(n);
  if (scheme === "circleNumWdBlackPlain")
    return n <= 10 ? String.fromCodePoint(0x2776 + n - 1) : String(n);
  if (scheme === "arabicDbPeriod")
    return `${String(n).replace(/\d/g, (d) => String.fromCodePoint(0xff10 + Number(d)))}．`;
  if (scheme === "arabicDbPlain")
    return String(n).replace(/\d/g, (d) =>
      String.fromCodePoint(0xff10 + Number(d)),
    );
  return `${n}.`;
}

import katex from "katex";
// KaTeX's own sheet, imported where KaTeX is, so the two travel together: a page
// that never shows maths asks for neither (V4-05). The page's own rules for it
// (redesign.css) name `.math-inline .katex`, one class deeper than this sheet's
// `.katex`, so they win whichever of the two loads last.
import "katex/dist/katex.min.css";
import { useMemo, type ReactNode } from "react";
import { behindFormula, trustBehind } from "./behindFormula";
import { copyMaths } from "./copyMaths";

// One handler for every formula on the page, those of an AI reply included.
if (typeof document !== "undefined") document.addEventListener("copy", copyMaths);

/**
 * Maths in the bank's plain-text notation, typeset as an equation is printed:
 * italic variables, upright numbers and units, spaced operators, a fraction's
 * top over its bottom and a root's bar over everything under it. KaTeX does
 * the typesetting.
 *
 * Nihad's testers found long divisions such as "(18x³y)/(5z⁴)" and nested
 * roots such as "√(12+4√5)" hard to read in one line, worst on a phone
 * (session of 11 Nov 2026), and maths set in the page's own font read as
 * plain letters, not as an equation (18 Nov). The bank keeps the plain text,
 * which imports from a spreadsheet as it is and needs no LaTeX to learn; only
 * the display changes.
 *
 * A question is mostly prose with maths inside it, so the text is read in
 * three steps:
 * 1. split into atoms: words and numbers, operators, brackets, roots, slashes;
 * 2. "operand/operand" joined into fractions, by narrow rules so prose is
 *    never mistaken for maths:
 *    - an operand is a bracketed group, a root, or a token that has a digit,
 *      a superscript or π in it or is one letter ("x/3", "b/a",
 *      "1/[3(d+c)]"); "is/are" and "a/maths" stay text;
 *    - it is taken whole, with its power, its function name or its thousands
 *      ("(a+b)²/4", "f(3)/2", "36 000/60"); beside a sign this file cannot
 *      draw ("5!/3!", "x^2/7") the slash stays as it is typed;
 *    - never in a language test, where "T/F" and "24/7" are words;
 *    - spaces round the slash are allowed only between two groups
 *      ("(7d + 7c) / (21d + 21c)"), never in prose such as "and / or";
 *    - a chain ("12/04/2026") is left as it is written;
 * 3. runs of maths atoms found and typeset, the prose between them left in the
 *    page's font. A run is typeset when it has a fraction, a root, an operator,
 *    a sign (°, %), a power or a number with a letter (2x). A plain number is
 *    typeset only in text that has such maths elsewhere, so "Question 5" and
 *    "in 2026" stay as they are, while the 3 in "If −5 and 3 are roots" matches
 *    the −5 beside it. A text that is nothing but a number (an option "4.5")
 *    is typeset too, so a list of options is set in one font. Maths nested too
 *    deep to draw safely stays as it is typed.
 *    A run ends at a line break and at a space between two numbers: TeX drops
 *    spaces, so two equations or "3 5 7 9" would grow together.
 *
 * Only characters this file chose are ever handed to KaTeX: tokens are
 * letters, digits and superscripts, and every operator is mapped from a fixed
 * list. Nothing typed in the bank can reach it as a command.
 */

type Atom =
  | { kind: "text"; text: string }
  | { kind: "space"; text: string }
  | { kind: "token"; text: string }
  | { kind: "op"; text: string }
  | { kind: "sym"; text: string }
  | { kind: "slash"; text: string }
  | { kind: "group"; open: string; close: string; inner: Atom[]; text: string }
  | { kind: "root"; sign: string; body: Atom; text: string }
  /** Atoms that are one operand together: "(a+b)²", "f(3)", "36 000". */
  | { kind: "term"; parts: Atom[]; text: string }
  | { kind: "frac"; top: Atom; bottom: Atom; whole?: string; text: string };

const roots = "√∛∜";
const closing: Record<string, string> = { "(": ")", "[": "]" };
// Characters a maths token is made of. Letters are Latin and Greek only, so a
// word in Cyrillic or with Azerbaijani letters is never read as a variable.
const tokenChar = /[0-9A-Za-zπ.,²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ]/;
const superscripts = "²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ⁻⁺";
const superscriptValue: Record<string, string> = {
  "⁻": "-",
  "⁺": "+",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
  "⁰": "0",
  "¹": "1",
  ⁿ: "n"
};
/** A raised sign is part of a power only before a raised number: "10⁻³", not "Na⁺". */
const signedPower = /[⁻⁺][²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ]+/y;
/** The index of a letter: "x₁", "aₙ₊₁". */
const lowered = /[₀-₉ₙ]+(?:[₊₋][₀-₉ₙ]+)*/y;
const subscripts = "₀₁₂₃₄₅₆₇₈₉ₙ₊₋";
const subscriptValue = "0123456789n+-";
/** Fractions that are one sign, and may follow a whole number: "12¾". */
const vulgarFractions: Record<string, [top: string, bottom: string]> = {
  "½": ["1", "2"],
  "⅓": ["1", "3"],
  "⅔": ["2", "3"],
  "¼": ["1", "4"],
  "¾": ["3", "4"]
};
/** Operators as typed, and how KaTeX writes them. */
const operators: Record<string, string> = {
  "+": "+",
  "-": "-",
  "−": "-",
  "=": "=",
  "·": "\\cdot ",
  "⋅": "\\cdot ",
  "*": "\\cdot ",
  "×": "\\times ",
  "÷": "\\div ",
  "<": "<",
  ">": ">",
  "≤": "\\le ",
  "≥": "\\ge ",
  "≠": "\\ne ",
  "±": "\\pm ",
  "≈": "\\approx "
};
/** Signs written after a number. */
const signs: Record<string, string> = { "°": "^{\\circ}", "%": "\\%" };
/** Units set upright after a number, as a printed paper sets them. */
const units = new Set(["mm", "cm", "dm", "m", "km", "sm", "g", "kg", "kq", "l", "ml", "s", "h", "min"]);
/** Function names set upright, and always maths. */
const functions = new Set(["sin", "cos", "tan", "tg", "cot", "ctg", "log", "ln", "lg"]);

/** Whether a piece of text has anything this component would change. */
function mayHaveMaths(text: string): boolean {
  if (/[0-9/√∛∜=+−×÷·≤≥≠±≈°%²³⁴⁵⁶⁷⁸⁹⁰¹π½⅓⅔¼¾₀-₉ₙ]/.test(text)) return true;
  // "a > c > b" is maths, and "<b>" is not.
  return /[<>]/.test(text) && !/<\/?[A-Za-z][^<>]*>/.test(text);
}

/** The index of the bracket that closes the one at `start`, or -1 when it is never closed. */
function matchingBracket(text: string, start: number): number {
  const stack: string[] = [];
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (closing[char]) stack.push(closing[char]);
    else if (char === ")" || char === "]") {
      if (stack.pop() !== char) return -1;
      if (stack.length === 0) return index;
    }
  }
  return -1;
}

const isLetter = (char: string | undefined) => !!char && /\p{L}/u.test(char);

/** The answer to a matching question: "1-b, 2-c, 3-a" or "1-c,e; 2-a,b,d". "1-a, 2-a" is maths. */
const matchingAnswer =
  /1-([a-h])(?:,\s?[a-h])*(?:[\s,;]+(?:\p{L}+\s+)?(?:2-(?!\1)|[3-9]-)[a-h](?:,\s?[a-h])*)+(?![\p{L}\p{N}(])/iuy;
/**
 * Short words that a hyphen joins to a number, and that look like variables
 * beside it: Azerbaijani endings ("50-nin", "20%-i", "5-ci"), and a few English
 * words and units ("5-th", "3-day", "10-km").
 */
const joinedWords = new Set(
  ("i in un nin nun ni nu ini unu ya na una da nda dan la yla ci cu nci ncu dir dur di du si su li lu lik luq lar " +
    "mi mu siz suz th st nd rd day way mm cm km kg ml min").split(" ")
);

/**
 * Text in Azerbaijani: a letter only it has here, the verb "vur" (multiply), or
 * one of those endings after a number or a formula ("20%-i", "$x$-i").
 */
export function isAzerbaijani(text: string): boolean {
  return /[əğışöüçƏĞİŞÖÜÇ]|(^|\P{L})[Vv]ur|[0-9%$)\]]-(i|n?[iu]n|n[iu]|d[iu]r|n?c[iu])(?!\p{L})/u.test(text);
}

/** Whether a text has a word in it ("10-a vurun"), not only variables and functions ("b = 10-a"). */
export function hasWord(text: string): boolean {
  return (text.match(/\p{L}\p{Ll}{2,}/gu) ?? []).some((word) => !functions.has(word));
}

/** Where a text stands, when that tells whether a hyphen in it is a minus. */
type Place = { languageTest?: boolean; afterFormula?: boolean; azerbaijani?: boolean };

/**
 * The hyphen at `at` with the word it joins to the number, sign or bracket
 * before it, or "" when it is a minus. "50-nin 20%-i neçədir?" asks for 20% of
 * 50, and was set as 50 minus nin (R1222-Nihad-02).
 *
 * One letter is more often a variable. -a and -u are endings only in
 * Azerbaijani text, after a number that takes them, and where the maths does
 * not go on: "1-dən 10-a qədər", but "10-a = 3".
 */
function joinedByHyphen(text: string, at: number, { languageTest, afterFormula, azerbaijani }: Place): string {
  const before = text.slice(0, at);
  const rest = text.slice(at);
  // A language test has no sums: "1-b", "1 - b" and "A-1" are pairs. Only a
  // number that stands by itself can have a minus ("-5 °C").
  if (languageTest) {
    const negative = /^-\d/.test(rest) && !/[\p{L}\p{N}]$/u.test(before);
    return negative ? "" : (/^-\s*[\p{L}\p{N}]*/u.exec(rest)?.[0] ?? "");
  }
  const [joined, word] = /^-(\p{L}+)/u.exec(rest) ?? ["", ""];
  if (!word) return "";
  const after = rest.slice(joined.length);
  if (before ? !/[\p{N}\p{Sc}\p{Pe}%°|!"”»]$/u.test(before) : !afterFormula) return "";
  if (/\p{Script=Greek}/u.test(word)) return "";
  // Plainly a word: "1-dən", "3-ü", "2-му", "3-digit".
  if (!/^([A-Za-z]{1,3}|[А-Яа-я])$/.test(word)) return joined;
  if (/^[\p{N}([]/u.test(after)) return "";
  if (joinedWords.has(word)) return joined;
  if (/^\s*[-−+=·⋅*×÷/<>≤≥≠±≈]/.test(after)) return "";
  if (/[А-Яа-я]/.test(word) || (!before && /^[au]$/.test(word))) return joined;
  // Read aloud: 0, 9, 10, 30, 40, 60, 90 and a million take -a, and with it -ar
  // ("10-ar alma", ten apples each), -ca and -sa, which 6 takes too; 9, 10, 30
  // and a million take -u. "9-A" is a class.
  const fits = /(((^|\D)0|9|[13469]0|000[\s.]?000)-(a|ar|ca|sa)|6-[cs]a|(9|[13]0|000[\s.]?000)-u|\d-[A-H])$/.test(before + joined);
  return fits && (word.length > 1 || azerbaijani || isAzerbaijani(text)) ? joined : "";
}

/** Where the token that starts at `start` ends. */
function tokenEnd(text: string, start: number, languageTest?: boolean): number {
  let end = start;
  while (end < text.length) {
    if (tokenChar.test(text[end])) {
      end += 1;
      continue;
    }
    let script = matchAt(signedPower, text, end);
    // An index belongs to one letter by itself. "CO₂" and "H₂O" are not maths.
    if (!script && !languageTest && /(?:^|[^\p{L}]|[ₙⁿ])[A-Za-z]$/u.test(text.slice(Math.max(0, end - 2), end))) {
      script = matchAt(lowered, text, end);
      if (/[A-Z]/.test(text[end + script.length] ?? "")) script = "";
    }
    if (!script) break;
    end += script.length;
  }
  return end;
}

/** What a sticky expression finds at one place of a text, or "". */
function matchAt(expression: RegExp, text: string, at: number): string {
  expression.lastIndex = at;
  return expression.exec(text)?.[0] ?? "";
}

/**
 * Whether a word with a number in it is a word: "4th" in every subject, and
 * "MP3" or "5pm" in a language test. Beside an operator it is maths ("2nd + 3").
 */
function isWordWithNumber(text: string, start: number, end: number, languageTest?: boolean): boolean {
  const word = text.slice(start, end);
  const ordinal = /^\d*(?:1st|2nd|3rd|[04-9]th|1[1-3]th)$/i.test(word);
  if (!ordinal && !(languageTest && /^(?=.*\d)(?=.*[A-Za-z])[\dA-Za-z.,]+$/.test(word))) return false;
  return !/(?:[+−=·⋅*×÷<>≤≥≠±≈]|\s-)\s*$/.test(text.slice(0, start)) && !/^\s*(?:[+−=·⋅*×÷<>≤≥≠±≈]|-\s)/.test(text.slice(end));
}

/** Atoms that belong together as one. */
function joined(parts: Atom[]): Atom {
  return parts.length === 1 ? parts[0] : { kind: "term", parts, text: parts.map((part) => part.text).join("") };
}

const isBreak = (atom: Atom | undefined) => atom?.kind === "space" && /[\r\n]/.test(atom.text);

/** Step 1 and 2: the text split into atoms, with fractions joined. */
function parse(text: string, place: Place = {}): Atom[] {
  const atoms: Atom[] = [];
  const pushText = (piece: string) => {
    const last = atoms[atoms.length - 1];
    if (last?.kind === "text") last.text += piece;
    else atoms.push({ kind: "text", text: piece });
  };

  // One operand starting at `index`: a group or a token, or null.
  const readOperand = (index: number): { atom: Atom; end: number } | null => {
    const char = text[index];
    if (char && closing[char]) {
      const end = matchingBracket(text, index);
      if (end === -1) return null;
      const inside = text.slice(index + 1, end);
      return {
        atom: {
          kind: "group",
          open: char,
          close: text[end],
          inner: parse(inside, { languageTest: place.languageTest, azerbaijani: place.azerbaijani && hasWord(inside) }),
          text: text.slice(index, end + 1)
        },
        end: end + 1
      };
    }
    let end = tokenEnd(text, index, place.languageTest);
    // A full stop or comma at the end is the sentence's, not the number's.
    while (end > index && /[.,]/.test(text[end - 1])) end -= 1;
    if (end === index) return null;
    // A token is a whole word or nothing: "x" in "xü" is not a variable.
    if (isLetter(text[end]) || isLetter(text[index - 1])) return null;
    return { atom: { kind: "token", text: text.slice(index, end) }, end };
  };

  // What stands under a root: the whole number, bracket or function, with its
  // power. `whole` is false when more follows that cannot be drawn under it.
  const readUnderRoot = (start: number): { parts: Atom[]; end: number; whole: boolean } | null => {
    const vulgar = vulgarFractions[text[start]];
    if (vulgar) return { parts: [vulgarFraction(vulgar, text[start])], end: start + 1, whole: true };
    const first = readOperand(start);
    if (!first) return null;
    const parts = [first.atom];
    let end = first.end;
    const argument = first.atom.kind === "token" && closing[text[end]] ? readOperand(end) : null;
    if (argument && isCall(first.atom, argument.atom)) {
      parts.push(argument.atom);
      end = argument.end;
    }
    if (parts[parts.length - 1].kind === "group") {
      const power = matchAt(/[⁻⁺]?[²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ]+/y, text, end);
      if (power) {
        parts.push({ kind: "token", text: power });
        end += power.length;
        if (/[\p{L}\p{N}]/u.test(text[end] ?? "")) return { parts, end, whole: false };
      }
    } else if (/^\d{1,3}$/.test(first.atom.text)) {
      const thousands = matchAt(/(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?(?!\d)/y, text, end);
      for (const group of thousands.match(/[ \u00a0\u202f][\d.,]+/g) ?? []) {
        parts.push({ kind: "space", text: group[0] }, { kind: "token", text: group.slice(1) });
      }
      end += thousands.length;
    }
    return { parts, end, whole: !/^(?:[!^_′°%½⅓⅔¼¾₀-₉ₙ]|[.,]\(\d|\|[\p{L}\p{N}(])/u.test(text.slice(end)) };
  };

  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (/\s/.test(char)) {
      let end = index;
      while (end < text.length && /\s/.test(text[end])) end += 1;
      atoms.push({ kind: "space", text: text.slice(index, end) });
      index = end;
      continue;
    }
    // "³√8" is a cube root when nothing touches the small number: "a²√3" is a² times √3.
    const small = /[³⁴⁵⁶⁷⁸⁹ⁿ]/.test(char) && text[index + 1] === "√" && /^$|[\s([/+\-−=·⋅*×÷<>≤≥≠±≈]/.test(text[index - 1] ?? "");
    if (small || roots.includes(char)) {
      const sign = small ? `${char}√` : char;
      const operand = readUnderRoot(index + sign.length);
      if (operand) {
        const body = joined(operand.parts);
        if (!operand.whole || losesText(body)) {
          // The brackets are kept as read. Reading them again would double the
          // work with every root around a word, and 25 of them hung the page.
          pushText(sign);
          atoms.push(...operand.parts);
        } else {
          atoms.push({ kind: "root", sign, body, text: text.slice(index, operand.end) });
        }
        index = operand.end;
        continue;
      }
    }
    if (vulgarFractions[char] && !place.languageTest) {
      const fraction = vulgarFraction(vulgarFractions[char], char);
      const space = atoms[atoms.length - 1]?.kind === "space" && !isBreak(atoms[atoms.length - 1]) ? 1 : 0;
      const whole = atoms[atoms.length - 1 - space];
      if (whole?.kind === "token" && (space ? wholePart : /^\d+$/).test(whole.text)) {
        fraction.whole = whole.text;
        fraction.text = atoms.splice(-1 - space).map((atom) => atom.text).join("") + char;
      }
      atoms.push(fraction);
      index += 1;
      continue;
    }
    if (char === "/") {
      atoms.push({ kind: "slash", text: char });
      index += 1;
      continue;
    }
    matchingAnswer.lastIndex = index;
    const asTyped = matchingAnswer.exec(text)?.[0] || (char === "-" && joinedByHyphen(text, index, place));
    if (asTyped) {
      pushText(asTyped);
      index += asTyped.length;
      continue;
    }
    // A hyphen between two letters joins a word ("well-known"); anywhere
    // else it is a minus.
    if (operators[char] && !(char === "-" && isLetter(text[index - 1]) && isLetter(text[index + 1]))) {
      atoms.push({ kind: "op", text: char });
      index += 1;
      continue;
    }
    if (signs[char]) {
      atoms.push({ kind: "sym", text: char });
      index += 1;
      continue;
    }
    const operand = readOperand(index);
    if (operand) {
      if (operand.atom.kind === "token" && isWordWithNumber(text, index, operand.end, place.languageTest)) {
        pushText(operand.atom.text);
      } else {
        atoms.push(operand.atom);
      }
      index = operand.end;
      continue;
    }
    // A run of letters that is not a token (a word in another script, or one
    // with a letter a token cannot hold) is kept whole, so no part of it is
    // read as a variable.
    if (isLetter(char) || tokenChar.test(char)) {
      let end = index;
      while (end < text.length && (isLetter(text[end]) || tokenChar.test(text[end]))) end += 1;
      pushText(text.slice(index, end));
      index = end;
      continue;
    }
    pushText(char);
    index += 1;
  }

  return place.languageTest ? atoms : joinFractions(atoms);
}

const hasDigit = (text: string) => /[0-9]/.test(text);
const hasSubscript = (text: string) => /[₀-₉ₙ]/.test(text);
const hasSuperscript = (text: string) => [...text].some((char) => superscripts.includes(char));

/**
 * Whether a bracket holds a word, a sign or a line break that toLatex has no
 * way to write. A fraction or a root would leave it out, so it stays as it is
 * typed.
 */
function losesText(atom: Atom): boolean {
  if (atom.kind === "group") return atom.inner.some(losesText);
  if (atom.kind === "term") return atom.parts.some(losesText);
  return atom.kind === "text" || atom.kind === "slash" || isBreak(atom);
}

/** A token that can stand on either side of a fraction's line. */
function isOperand(atom: Atom | undefined): boolean {
  if (!atom || losesText(atom)) return false;
  if (atom.kind === "group" || atom.kind === "root" || atom.kind === "term") return true;
  return (
    atom.kind === "token" &&
    (hasDigit(atom.text) ||
      hasSuperscript(atom.text) ||
      hasSubscript(atom.text) ||
      atom.text.includes("π") ||
      /^[A-Za-z]$/.test(atom.text))
  );
}

function isGroupLike(atom: Atom | undefined): boolean {
  return atom?.kind === "group" || atom?.kind === "root";
}

type Fraction = Extract<Atom, { kind: "frac" }>;

function vulgarFraction([top, bottom]: [string, string], text: string): Fraction {
  return { kind: "frac", top: { kind: "token", text: top }, bottom: { kind: "token", text: bottom }, text };
}

/** The whole part of a mixed number: "2 1/3", and not the year in "In 2026 1/3 of them". */
const wholePart = /^(?:0|[1-9]\d{0,2})$/;
const startsRaised = (atom: Atom | undefined) => atom?.kind === "token" && superscripts.includes(atom.text[0]);
const isFunctionName = (text: string) => functions.has(text.replace(/[²³⁴⁵⁶⁷⁸⁹]+$/, ""));

/** Whether a name and the bracket that touches it are a function: "sin(x)", "f(3)", "P(A)". "x(x+1)" is a product. */
function isCall(name: Atom | undefined, argument: Atom | undefined): boolean {
  if (name?.kind !== "token" || argument?.kind !== "group") return false;
  if (isFunctionName(name.text) || /^[fg]$/.test(name.text)) return true;
  const inside = argument.inner.filter((atom) => atom.kind !== "op");
  return /^[hA-Z]$/.test(name.text) && inside.length === 1 && inside[0].kind === "token";
}

/** A number typed with gaps between its thousands: how many atoms after the first digits at `at` belong to it. */
function thousandsAfter(atoms: Atom[], at: number): number {
  const first = atoms[at];
  if (first?.kind !== "token" || !/^[1-9]\d{0,2}$/.test(first.text)) return 0;
  let count = 0;
  while (isThousandsGap(atoms, at + count + 1)) count += 2;
  return count;
}

/** Whether the space at `index` stands inside one number: "36 000". */
function isThousandsGap(atoms: Atom[], index: number): boolean {
  const [before, space, after] = [atoms[index - 1], atoms[index], atoms[index + 1]];
  return (
    space?.kind === "space" &&
    /^[ \u00a0\u202f]$/.test(space.text) &&
    before?.kind === "token" &&
    /^\d{1,3}$/.test(before.text) &&
    after?.kind === "token" &&
    /^\d{3}(?:[.,]\d+)?$/.test(after.text)
  );
}

/** Where the operand that ends at `at` starts, or -1 when only a part of it could be drawn. */
function operandStart(atoms: Atom[], at: number, bottom: string): number {
  let from = at;
  if (startsRaised(atoms[from])) {
    if (!isGroupLike(atoms[from - 1])) return -1;
    from -= 1;
  }
  if (atoms[from]?.kind === "group" && isCall(atoms[from - 1], atoms[from])) from -= 1;
  if (from === at) {
    let first = at;
    while (isThousandsGap(atoms, first - 1)) first -= 2;
    // "3 125/1000" is the mixed number 3 and 125/1000; "36 000/60" is one number.
    const last = atoms[at].text;
    const mixed = first === at - 2 && last[0] !== "0" && /^\d+$/.test(bottom) && Number(last) < Number(bottom);
    if (first < at && !mixed) from = first;
  }
  return from;
}

/** Where the operand that starts at `at` ends, or -1 when only a part of it could be drawn. */
function operandEnd(atoms: Atom[], at: number): number {
  let to = at;
  if (isCall(atoms[to], atoms[to + 1])) to += 1;
  if (isGroupLike(atoms[to]) && startsRaised(atoms[to + 1])) {
    to += 1;
    if (!/^[²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ⁻⁺]+$/.test(atoms[to].text)) return -1;
  }
  const thousands = thousandsAfter(atoms, at);
  // "7/36 000" is one number below the line. In "1/2 345" it could be either.
  if (thousands > 2 || (thousands === 2 && atoms[at + 2].text[0] === "0")) return at + thousands;
  return thousands ? -1 : to;
}

/**
 * Whether the operands from `from` to `to` touch a sign that belongs to one of
 * them and has no place in a fraction: a power written with ^, a factorial, an
 * index, a bar, a currency sign before a price. The slash then stays as typed.
 */
function touchesSign(before: Atom[], top: Atom, bottom: Atom, after: Atom[]): boolean {
  const last = before[before.length - 1];
  if (last?.kind === "text") {
    if (/[\^_∠√∛∜₀-₉ₙ]$/.test(last.text)) return true;
    if (/[$€£₼₽]$/.test(last.text) && /^\d/.test(top.text)) return true;
    // A repeating decimal: "0,(3)/7".
    if (/^[.,]$/.test(last.text) && top.kind === "group" && before[before.length - 2]?.kind === "token") return true;
  }
  const [next, second] = after;
  if (next?.kind === "sym") {
    // "1/2%" is half a percent. "180/60°" could be 180 over 60° as well.
    const [over, under] = [Number(top.text), Number(bottom.text)];
    return !(over < under && under < 10);
  }
  if (next?.kind === "frac") return true;
  // "1/2√3": the root may stand below the line or beside it.
  if (next?.kind === "root") return bottom.kind === "token" && /^\d+$/.test(bottom.text);
  if (next?.kind !== "text") return false;
  if (/^[!^_′₀-₉ₙ]/.test(next.text)) return true;
  if (/^'/.test(next.text)) return /[A-Za-z]$/.test(bottom.text) && !(last?.kind === "text" && /'$/.test(last.text));
  if (next.text === "|") return second !== undefined && ["token", "group", "root"].includes(second.kind);
  return /^[.,]$/.test(next.text) && second?.kind === "group" && /^\d+$/.test(bottom.text);
}

/** Each "operand/operand" made one fraction, by the rules at the top of the file. */
function joinFractions(atoms: Atom[]): Atom[] {
  const out: Atom[] = [];
  for (let index = 0; index < atoms.length; index += 1) {
    const atom = atoms[index];
    if (atom.kind !== "slash") {
      out.push(atom);
      continue;
    }

    // The operands either side, stepping over one space only between groups.
    const spaceBefore = out[out.length - 1]?.kind === "space";
    const spaceAfter = atoms[index + 1]?.kind === "space";
    const leftAt = out.length - (spaceBefore ? 2 : 1);
    const rightAt = index + (spaceAfter ? 2 : 1);
    const from = spaceBefore === spaceAfter && out[leftAt] && atoms[rightAt] ? operandStart(out, leftAt, atoms[rightAt].text) : -1;
    const to = from === -1 ? -1 : operandEnd(atoms, rightAt);
    if (to === -1) {
      out.push(atom);
      continue;
    }

    const topParts = out.slice(from, leftAt + 1);
    const bottomParts = atoms.slice(rightAt, to + 1);
    const top = joined(topParts);
    const bottom = joined(bottomParts);
    const chained = out[from - 1]?.kind === "slash" || atoms[to + 1]?.kind === "slash";
    const apart = spaceBefore && !(topParts.some(isGroupLike) && bottomParts.some(isGroupLike));
    const broken = spaceBefore && (isBreak(out[leftAt + 1]) || isBreak(atoms[index + 1]));
    // "1/2ah" is half of ah in a book and 1 over 2ah by the letter, so it is left to the reader.
    const half = top.text === "1" && /^2(?:[A-Za-z][²³⁴⁵⁶⁷⁸⁹]*){2,}$/.test(bottom.text);
    if (!isOperand(top) || !isOperand(bottom) || chained || apart || broken || half) {
      out.push(atom);
      continue;
    }
    if (touchesSign(out.slice(Math.max(0, from - 2), from), top, bottom, atoms.slice(to + 1, to + 3))) {
      out.push(atom);
      continue;
    }

    const written = out.slice(from).map((piece) => piece.text).join("") + atom.text;
    const after = spaceAfter ? atoms[index + 1].text : "";
    out.splice(from);
    const fraction: Fraction = { kind: "frac", top, bottom, text: written + after + bottom.text };

    // A mixed number ("1 3/5") is one number, so its whole part is kept with
    // the fraction.
    const space = out[out.length - 1];
    const whole = out[out.length - 2];
    if (
      /^\d+$/.test(top.text) &&
      /^\d+$/.test(bottom.text) &&
      space?.kind === "space" &&
      !isBreak(space) &&
      whole?.kind === "token" &&
      wholePart.test(whole.text)
    ) {
      out.splice(out.length - 2);
      fraction.whole = whole.text;
      fraction.text = whole.text + space.text + fraction.text;
    }
    out.push(fraction);
    index = to;
  }
  return out;
}

/** The atom before or after `index`, stepping over spaces but not to another line. */
function neighbour(atoms: Atom[], index: number, step: 1 | -1): Atom | undefined {
  let at = index + step;
  while (atoms[at]?.kind === "space" && !isBreak(atoms[at])) at += step;
  return atoms[at];
}

/**
 * Whether the operator beside a word (looking from `from` in direction
 * `step`) joins two things, as in "bx + c" or "a=4", rather than signing a
 * number, as in "If −5". A sign hugs its number on one side only, so an
 * operator spaced the same on both sides is a joining one.
 */
function isBinaryOperator(atoms: Atom[], from: number, step: 1 | -1): boolean {
  let at = from;
  const spacedNear = atoms[at]?.kind === "space";
  if (isBreak(atoms[at])) return false;
  if (spacedNear) at += step;
  if (atoms[at]?.kind !== "op") return false;
  const spacedFar = atoms[at + step]?.kind === "space";
  return spacedNear === spacedFar;
}

/** Whether a token is a number, a measure or a sign that needs one. */
function endsNumber(atom: Atom | undefined): boolean {
  if (!atom) return false;
  if (atom.kind === "token") return /[0-9²³⁴⁵⁶⁷⁸⁹⁰¹π]$/.test(atom.text);
  return atom.kind === "root" || atom.kind === "frac" || atom.kind === "group";
}

const unitToken = (text: string) => units.has(text.replace(/⁻?[¹²³]$/, ""));

/** Whether an atom starts with a digit, so that a number before it would run into it. */
function startsNumber(atom: Atom | undefined): boolean {
  if (atom?.kind === "token") return /^\d/.test(atom.text);
  if (atom?.kind === "term") return startsNumber(atom.parts[0]);
  return atom?.kind === "frac" && (atom.whole !== undefined || startsNumber(atom.top));
}

const isRelation = (atom: Atom) => atom.kind === "op" && /[=<>≤≥≠≈]/.test(atom.text);

/**
 * Whether the space at `index` keeps two things apart that TeX would run
 * together: two numbers ("3 5 7 9", "2 m 30 cm"), a number and a signed one in
 * such a row ("4 −2 7"), or two equations ("x = 3 y = 5"). A number typed with
 * gaps between its thousands stays one.
 */
function isGap(atoms: Atom[], index: number): boolean {
  const [left, right] = [atoms[index - 1], atoms[index + 1]];
  if (!left || !right || left.kind === "op" || (left.kind === "token" && isFunctionName(left.text))) return false;
  if (startsNumber(right)) return !isThousandsGap(atoms, index);
  if (left.kind !== "sym" && !endsNumber(left) && !(left.kind === "token" && unitToken(left.text))) return false;
  if (right.kind === "op") {
    const signed = /^[-−+±]$/.test(right.text) && startsNumber(atoms[index + 2]);
    const inRow = (_: Atom, at: number) =>
      atoms[at].kind === "space" &&
      endsNumber(atoms[at - 1]) &&
      startsNumber(atoms[at + 1]) &&
      !isBreak(atoms[at]) &&
      !isThousandsGap(atoms, at);
    return signed && atoms.some(inRow);
  }
  if (right.kind !== "token" || unitToken(right.text)) return false;
  // A relation on both sides, with no words or line break on the way to it.
  const reaches = (step: 1 | -1) => {
    let at = index + step;
    while (atoms[at] && !isBreak(atoms[at]) && atoms[at].kind !== "text" && !isRelation(atoms[at])) at += step;
    return atoms[at]?.kind === "op";
  };
  return reaches(-1) && reaches(1);
}

/**
 * Whether an atom can be part of a run of maths. Short letter words ("bx",
 * "c") count only beside an operator, so "a" and "and" in a sentence stay
 * prose; a unit counts after a number.
 */
function isMathAtom(atoms: Atom[], index: number): boolean {
  const atom = atoms[index];
  switch (atom.kind) {
    case "frac":
    case "root":
    case "op":
    case "sym":
      return true;
    case "group": {
      if (atom.inner.some(isBreak)) return false;
      if (atom.inner.every((_, inner) => atom.inner[inner].kind === "space" || isMathAtom(atom.inner, inner))) {
        return true;
      }
      // "(x)" in "sin(x)" or "f(2)": one term in brackets that touch a
      // function name or a variable, with no space between.
      const [only] = atom.inner;
      const touching = atoms[index - 1];
      return (
        atom.inner.length === 1 &&
        only.kind === "token" &&
        /^([A-Za-z]{1,3}|[0-9.,]+)$/.test(only.text) &&
        touching?.kind === "token" &&
        (functions.has(touching.text) || /^[a-z]$/.test(touching.text))
      );
    }
    case "token": {
      const text = atom.text;
      if (functions.has(text)) return true;
      if (unitToken(text) && endsNumber(neighbour(atoms, index, -1))) return true;
      if (hasDigit(text) || hasSuperscript(text) || hasSubscript(text) || text.includes("π")) return true;
      // "½x": a variable that touches the fraction before it.
      if (/^[a-z]{1,2}$/.test(text) && atoms[index - 1]?.kind === "frac") return true;
      if (/^[A-Za-z]{1,3}$/.test(text)) {
        return (
          isBinaryOperator(atoms, index - 1, -1) ||
          isBinaryOperator(atoms, index + 1, 1) ||
          neighbour(atoms, index, 1)?.kind === "sym"
        );
      }
      return false;
    }
    default:
      return false;
  }
}

/** Whether a run is maths on its own, not just a number among words. */
function isRealMaths(atoms: Atom[]): boolean {
  return atoms.some((atom) => {
    switch (atom.kind) {
      case "frac":
      case "root":
      case "op":
      case "sym":
        return true;
      case "group":
        return isRealMaths(atom.inner);
      case "token":
        return (
          hasSuperscript(atom.text) ||
          hasSubscript(atom.text) ||
          atom.text.includes("π") ||
          functions.has(atom.text) ||
          (hasDigit(atom.text) && /[A-Za-z]/.test(atom.text) && !unitToken(atom.text))
        );
      default:
        return false;
    }
  });
}

type Piece = { math: false; atom: Atom } | { math: true; atoms: Atom[] };

/** The atoms grouped into runs of maths and the prose between them. */
function splitRuns(atoms: Atom[]): Piece[] {
  const pieces: Piece[] = [];
  let run: Atom[] = [];
  let pendingSpace: Atom[] = [];

  const close = () => {
    if (run.length) pieces.push({ math: true, atoms: run });
    for (const space of pendingSpace) pieces.push({ math: false, atom: space });
    run = [];
    pendingSpace = [];
  };

  atoms.forEach((atom, index) => {
    if (atom.kind === "space") {
      if (isBreak(atom) || isGap(atoms, index)) close();
      if (run.length) pendingSpace.push(atom);
      else pieces.push({ math: false, atom });
      return;
    }
    if (isMathAtom(atoms, index)) {
      run.push(...pendingSpace, atom);
      pendingSpace = [];
      return;
    }
    close();
    pieces.push({ math: false, atom });
  });
  close();
  return pieces;
}

/** A token in LaTeX: powers raised, decimal commas kept tight, units and function names upright. */
function tokenLatex(text: string, upright: boolean): string {
  if (functions.has(text)) return `\\${text === "tg" || text === "ctg" ? `operatorname{${text}}` : text} `;
  if (upright) {
    // A unit is set upright as one word, with its power after it: cm².
    const base = text.replace(new RegExp(`[${superscripts}]+$`), "");
    const power = [...text.slice(base.length)].map((char) => superscriptValue[char]).join("");
    return `\\,\\mathrm{${base}}${power ? `^{${power}}` : ""}`;
  }
  // A power raises only the character before it, as in print: ax² is a times
  // x squared, not (ax) squared.
  let body = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === "," && /[0-9]/.test(text[index + 1] ?? "")) body += "{,}";
    else if (char === "π") body += "\\pi ";
    else if (superscripts.includes(char)) {
      let raised = "";
      while (index < text.length && superscripts.includes(text[index])) {
        raised += superscriptValue[text[index]];
        index += 1;
      }
      index -= 1;
      body += `^{${raised}}`;
    } else if (subscripts.includes(char)) {
      let low = "";
      while (index < text.length && subscripts.includes(text[index])) {
        low += subscriptValue[subscripts.indexOf(text[index])];
        index += 1;
      }
      index -= 1;
      body += `_{${low}}`;
    } else body += char;
  }
  return body;
}

/**
 * Whether maths is nested too deep to draw. A page can die from it: Chrome on a
 * PC from about 70 roots or fraction lines inside each other, the headless
 * browser for tests from eight. No question comes near that, but a student can
 * type one into a test. `lines` and `brackets` say how many may still follow.
 */
function nestsTooDeep(atoms: Atom[], lines = 5, brackets = 50): boolean {
  if (lines < 0 || brackets < 0) return true;
  return atoms.some((atom) => {
    if (atom.kind === "group") return nestsTooDeep(atom.inner, lines, brackets - 1);
    if (atom.kind === "term") return nestsTooDeep(atom.parts, lines, brackets);
    if (atom.kind === "root") return nestsTooDeep([atom.body], lines - 1, brackets);
    if (atom.kind === "frac") return nestsTooDeep([atom.top, atom.bottom], lines - 1, brackets);
    return false;
  });
}

/** A run of maths atoms as LaTeX. `depth` counts fractions around it, so only the outermost are full size. */
function toLatex(atoms: Atom[], depth = 0): string {
  return atoms
    .map((atom, index) => {
      switch (atom.kind) {
        case "space":
          return isThousandsGap(atoms, index) || isGap(atoms, index) ? "\\ " : " ";
        case "op":
          return operators[atom.text];
        case "sym":
          return signs[atom.text];
        case "token":
          return tokenLatex(atom.text, unitToken(atom.text) && endsNumber(neighbour(atoms, index, -1)));
        case "group": {
          const [open, close] = atom.open === "[" ? ["[", "]"] : ["(", ")"];
          return `\\left${open}${toLatex(atom.inner, depth)}\\right${close}`;
        }
        case "term":
          return toLatex(atom.parts, depth);
        case "root": {
          const small = atom.sign === "∛" ? "3" : atom.sign === "∜" ? "4" : superscriptValue[atom.sign[0]];
          return `\\sqrt${small ? `[${small}]` : ""}{${unbracketed(atom.body, depth)}}`;
        }
        case "frac": {
          const command = depth === 0 ? "\\dfrac" : "\\frac";
          const fraction = `${command}{${unbracketed(atom.top, depth + 1)}}{${unbracketed(atom.bottom, depth + 1)}}`;
          return atom.whole === undefined ? fraction : `${atom.whole}${fraction}`;
        }
        default:
          return "";
      }
    })
    .join("");
}

/** What a fraction part or a root holds: a group without its brackets, since the line or bar shows the grouping. */
function unbracketed(atom: Atom, depth: number): string {
  return atom.kind === "group" ? toLatex(atom.inner, depth) : toLatex([atom], depth);
}

/** `after` is the punctuation and closing brackets behind the formula, which a line may not start with (behindFormula.ts). */
function Formula({ atoms, after = "" }: { atoms: Atom[]; after?: string }) {
  let html: string;
  try {
    html = katex.renderToString(toLatex(atoms) + behindFormula(after), {
      throwOnError: true,
      output: "htmlAndMathml",
      strict: "ignore",
      trust: trustBehind
    });
  } catch {
    // Better the text as it was typed than KaTeX's code in red.
    return (
      <>
        {atoms.map((atom) => atom.text).join("")}
        {after}
      </>
    );
  }
  return <span className="math-inline" dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * The pieces of a text, with maths typeset. `realMaths` says whether plain numbers in it count as maths too.
 * `closing` is the bracket that ends the text, with what stands behind it.
 */
function renderPieces(atoms: Atom[], realMaths: boolean, closing = ""): ReactNode[] {
  const pieces = splitRuns(atoms);
  // How much of the next text already stands in the formula before it.
  let taken = 0;
  let closed = false;
  const nodes = pieces.map((piece, index) => {
    const from = taken;
    taken = 0;
    const next = pieces[index + 1];
    const behind = next && !next.math && next.atom.kind === "text" ? next.atom.text : "";
    const signs = /^[.,;:!?)\]]*/.exec(behind)![0];
    const ends = !next || (index + 2 === pieces.length && signs !== "" && signs === behind);
    if (piece.math) {
      const typeset = isRealMaths(piece.atoms) || (realMaths && piece.atoms.some(endsNumber));
      if (!typeset || nestsTooDeep(piece.atoms)) return piece.atoms.map((atom) => atom.text).join("");
      taken = signs.length;
      closed = ends;
      return <Formula key={index} atoms={piece.atoms} after={signs + (ends ? closing : "")} />;
    }
    const atom = piece.atom;
    // Prose in brackets may still hold maths: "(where x/3 > 1)".
    if (atom.kind === "group") {
      taken = signs.length;
      closed = ends;
      return (
        <span key={index}>
          {atom.open}
          {renderPieces(atom.inner, realMaths, atom.close + signs + (ends ? closing : ""))}
        </span>
      );
    }
    return atom.text.slice(from);
  });
  return closed ? nodes : [...nodes, closing];
}

/**
 * Text that may hold maths: a question, a statement, an option, an answer or
 * an explanation. Prose comes back in the page's font; each run of maths is
 * typeset, with MathML alongside for screen readers. `afterFormula` is for text
 * that goes on straight after a formula ("$x$-in" in an AI reply), and
 * `azerbaijani` for a piece of a longer text that is in Azerbaijani.
 */
export function MathText({
  text,
  subjectId,
  afterFormula,
  azerbaijani
}: {
  text: string;
  subjectId?: string;
  afterFormula?: boolean;
  azerbaijani?: boolean;
}) {
  const content = useMemo(() => {
    // An option that is one variable ("x") is maths in a maths question, and
    // set like the options beside it; anywhere else a lone letter is a word
    // ("a" in an English question).
    if (subjectId === "math" && /^\s*[A-Za-z]\s*$/.test(text)) {
      return <Formula atoms={[{ kind: "token", text: text.trim() }]} />;
    }
    if (!mayHaveMaths(text)) return text;
    const languageTest = subjectId !== undefined && subjectId !== "math";
    const atoms = parse(text, { languageTest, afterFormula, azerbaijani: azerbaijani || isAzerbaijani(text) });
    const pieces = splitRuns(atoms);
    // An option or answer that is nothing but a number is set like the
    // maths options beside it.
    const alone = pieces.length === 1 && pieces[0].math && pieces[0].atoms.some(endsNumber);
    // So is a point or an interval in a maths question: "(0; 3)" beside "(−3; 0)".
    const point = subjectId === "math" && /^\s*[([][^\p{L}]*[)\]]\s*$/u.test(text);
    return renderPieces(atoms, alone || point || pieces.some((piece) => piece.math && isRealMaths(piece.atoms)));
  }, [text, subjectId, afterFormula, azerbaijani]);

  return <>{content}</>;
}

import katex from "katex";
// KaTeX's own sheet, imported where KaTeX is, so the two travel together: a page
// that never shows maths asks for neither (V4-05). The page's own rules for it
// (redesign.css) name `.math-inline .katex`, one class deeper than this sheet's
// `.katex`, so they win whichever of the two loads last.
import "katex/dist/katex.min.css";
import { useMemo, type ReactNode } from "react";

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
  | { kind: "frac"; top: Atom; bottom: Atom; whole?: string; text: string };

const roots = "√∛∜";
const closing: Record<string, string> = { "(": ")", "[": "]" };
// Characters a maths token is made of. Letters are Latin and Greek only, so a
// word in Cyrillic or with Azerbaijani letters is never read as a variable.
const tokenChar = /[0-9A-Za-zπ.,²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ]/;
const superscripts = "²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ";
const superscriptValue: Record<string, string> = {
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
  return /[0-9/√∛∜=+−×÷·≤≥≠±≈°%²³⁴⁵⁶⁷⁸⁹⁰¹π]/.test(text);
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
    let end = index;
    while (end < text.length && tokenChar.test(text[end])) end += 1;
    // A full stop or comma at the end is the sentence's, not the number's.
    while (end > index && /[.,]/.test(text[end - 1])) end -= 1;
    if (end === index) return null;
    // A token is a whole word or nothing: "x" in "xü" is not a variable.
    if (isLetter(text[end]) || isLetter(text[index - 1])) return null;
    return { atom: { kind: "token", text: text.slice(index, end) }, end };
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
    if (roots.includes(char)) {
      const operand = readOperand(index + 1);
      if (operand) {
        if (losesText(operand.atom)) {
          // The brackets are kept as read. Reading them again would double the
          // work with every root around a word, and 25 of them hung the page.
          pushText(char);
          atoms.push(operand.atom);
        } else {
          atoms.push({ kind: "root", sign: char, body: operand.atom, text: text.slice(index, operand.end) });
        }
        index = operand.end;
        continue;
      }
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
      atoms.push(operand.atom);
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

  return joinFractions(atoms);
}

const hasDigit = (text: string) => /[0-9]/.test(text);
const hasSuperscript = (text: string) => [...text].some((char) => superscripts.includes(char));

/**
 * Whether a bracket holds a word or a sign that toLatex has no way to write. A
 * fraction or a root would leave it out, so it stays as it is typed.
 */
function losesText(atom: Atom): boolean {
  return atom.kind === "text" || atom.kind === "slash" || (atom.kind === "group" && atom.inner.some(losesText));
}

/** A token that can stand on either side of a fraction's line. */
function isOperand(atom: Atom | undefined): boolean {
  if (!atom || losesText(atom)) return false;
  if (atom.kind === "group" || atom.kind === "root") return true;
  return (
    atom.kind === "token" &&
    (hasDigit(atom.text) || hasSuperscript(atom.text) || atom.text.includes("π") || /^[A-Za-z]$/.test(atom.text))
  );
}

function isGroupLike(atom: Atom | undefined): boolean {
  return atom?.kind === "group" || atom?.kind === "root";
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
    let leftAt = out.length - 1;
    let rightAt = index + 1;
    const spaceBefore = out[leftAt]?.kind === "space";
    const spaceAfter = atoms[rightAt]?.kind === "space";
    if (spaceBefore !== spaceAfter) {
      out.push(atom);
      continue;
    }
    if (spaceBefore) {
      leftAt -= 1;
      rightAt += 1;
      if (!isGroupLike(out[leftAt]) || !isGroupLike(atoms[rightAt])) {
        out.push(atom);
        continue;
      }
    }

    const left = out[leftAt];
    const right = atoms[rightAt];
    const chained = out[leftAt - 1]?.kind === "slash" || atoms[rightAt + 1]?.kind === "slash";
    if (!isOperand(left) || !isOperand(right) || chained) {
      out.push(atom);
      continue;
    }

    const written = out.slice(leftAt).map((piece) => piece.text).join("") + atom.text;
    const after = spaceAfter ? atoms[index + 1].text : "";
    out.splice(leftAt);
    const fraction: Extract<Atom, { kind: "frac" }> = {
      kind: "frac",
      top: left,
      bottom: right,
      text: written + after + right.text
    };

    // A mixed number ("1 3/5") is one number, so its whole part is kept with
    // the fraction.
    const space = out[out.length - 1];
    const whole = out[out.length - 2];
    if (
      /^\d+$/.test(left.text) &&
      /^\d+$/.test(right.text) &&
      space?.kind === "space" &&
      whole?.kind === "token" &&
      /^\d+$/.test(whole.text)
    ) {
      out.splice(out.length - 2);
      fraction.whole = whole.text;
      fraction.text = whole.text + space.text + fraction.text;
    }
    out.push(fraction);
    index = rightAt;
  }
  return out;
}

/** The atom before or after `index`, stepping over spaces. */
function neighbour(atoms: Atom[], index: number, step: 1 | -1): Atom | undefined {
  let at = index + step;
  while (atoms[at]?.kind === "space") at += step;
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

const unitToken = (text: string) => units.has(text.replace(/[²³]$/, ""));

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
      if (hasDigit(text) || hasSuperscript(text) || text.includes("π")) return true;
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
          return " ";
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
        case "root": {
          const index = atom.sign === "∛" ? "[3]" : atom.sign === "∜" ? "[4]" : "";
          return `\\sqrt${index}{${unbracketed(atom.body, depth)}}`;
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

function Formula({ atoms }: { atoms: Atom[] }) {
  const html = katex.renderToString(toLatex(atoms), {
    throwOnError: false,
    output: "htmlAndMathml",
    strict: "ignore",
    trust: false
  });
  return <span className="math-inline" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The pieces of a text, with maths typeset. `realMaths` says whether plain numbers in it count as maths too. */
function renderPieces(atoms: Atom[], realMaths: boolean): ReactNode[] {
  return splitRuns(atoms).map((piece, index) => {
    if (piece.math) {
      const typeset = isRealMaths(piece.atoms) || (realMaths && piece.atoms.some(endsNumber));
      if (typeset && !nestsTooDeep(piece.atoms)) return <Formula key={index} atoms={piece.atoms} />;
      return piece.atoms.map((atom) => atom.text).join("");
    }
    const atom = piece.atom;
    // Prose in brackets may still hold maths: "(where x/3 > 1)".
    if (atom.kind === "group") {
      return (
        <span key={index}>
          {atom.open}
          {renderPieces(atom.inner, realMaths)}
          {atom.close}
        </span>
      );
    }
    return atom.text;
  });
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
    return renderPieces(atoms, alone || pieces.some((piece) => piece.math && isRealMaths(piece.atoms)));
  }, [text, subjectId, afterFormula, azerbaijani]);

  return <>{content}</>;
}

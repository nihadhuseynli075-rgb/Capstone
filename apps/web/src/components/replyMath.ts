import katex from "katex";
import { behindFormula, trustBehind } from "./behindFormula";

/**
 * The maths in an "Explain with AI" reply (R1214-Nihad-01, 14 Dec 2026).
 *
 * The instructions ask the model for plain text, but Gemini writes its maths
 * in LaTeX all the same, marked as maths: "$x = \frac{8}{2} = 4$". MathText
 * reads only the bank's plain notation, so the page showed that code.
 * Rewriting the LaTeX into plain notation on the server was tried first, and
 * it read some replies with the wrong value: a rewrite has to guess how the
 * page will read what it writes. Here nothing is rewritten. Maths the model
 * marked as maths is given to KaTeX exactly as it was written, and the rest
 * of the reply is shown as it always was.
 *
 * It fails closed: a piece is typeset only when its marks are certain and
 * KaTeX accepts it under strict rules; anything else stays in the prose and
 * is shown as before, dollar signs and all. A line with no formula that KaTeX
 * accepts is therefore shown exactly as before.
 *
 * Marks read as maths, as models write them:
 * - `$...$` and `\(...\)` within a line;
 * - `$$...$$` and `\[...\]` (a formula on its own line), which may run over
 *   several lines but never over a blank one, as in TeX.
 * A dollar sign is also money, so a single `$` is read as a mark only by the
 * rules prices never meet (see `opens` and `closes`): "120$", "3$-dır",
 * "$5 and $6" and "$5-$6" stay text. A backslash before a sign makes it the
 * sign itself ("\$"), never a mark.
 */

/** A stretch of a reply: prose as written, or a formula KaTeX has typeset. */
export type ReplyPiece =
  | { kind: "text"; text: string }
  | {
      kind: "math";
      /** The formula as written, marks included, and any punctuation set with it. */
      source: string;
      /** What KaTeX was given: the text between the marks. */
      tex: string;
      /** Written in `$$` or `\[`: set on a line of its own. */
      display: boolean;
      html: string;
    };

/** A formula as marked in the reply, before KaTeX has seen it. */
interface Marked {
  start: number;
  /** The index just after the closing mark. */
  end: number;
  tex: string;
  display: boolean;
}

const isSpace = (char: string | undefined) => char !== undefined && /\s/.test(char);
const isDigit = (char: string | undefined) => char !== undefined && /[0-9]/.test(char);

/**
 * The index of `mark` at or after `from`, or -1. A character after a
 * backslash is stepped over, so "\$" inside a formula is a dollar sign and
 * not its end; `\)` and `\]` are found because they are looked for first.
 */
function findMark(text: string, from: number, mark: string): number {
  for (let index = from; index < text.length; index += 1) {
    if (text.startsWith(mark, index)) return index;
    if (text[index] === "\\") index += 1;
  }
  return -1;
}

/**
 * Whether the `$` at `index` can open a formula: not before a space or the
 * end, as in TeX's own habit and pandoc's rule. Straight after a digit it is
 * a price written with the sign after it ("120$", "5$-a", "3$ olur"), unless
 * TeX follows it at once: "60$^{\circ}$" and "2$\frac{1}{2}$" are maths
 * written against the number, and no price is followed by `\ ^ _ {`.
 */
function opens(text: string, index: number): boolean {
  const next = text[index + 1];
  if (next === undefined || isSpace(next) || next === "$") return false;
  return !isDigit(text[index - 1]) || /[\\^_{]/.test(next);
}

/**
 * An opening bracket or quote, a slash, an equals sign, or Markdown's `*`, `_`
 * and backtick (bold, italics and code): something no formula ends with.
 */
const OPENING = /[([{"«“„‘‹/=*_`]/;

/**
 * Whether the `$` at `index` can close a formula: not after a space, and not
 * before a digit or another `$`. So in "$5 and $6" or "$5-$6" the second sign
 * starts a price and the first is left as text. Nor straight after an opening
 * bracket or quote, a slash, an equals sign or Markdown: there the sign opens
 * the formula that follows, so "$5 ($x$ in our equation)" and "$5, so **$x$**"
 * keep their price and set x.
 */
function closes(text: string, index: number): boolean {
  const before = text[index - 1];
  const next = text[index + 1];
  return !isSpace(before) && !OPENING.test(before ?? "") && !isDigit(next) && next !== "$";
}

/**
 * Whether the text between two marks can be a formula: something other than
 * spaces, on one line for an inline formula, and with no blank line in a
 * display one (TeX ends a formula at a blank line, and so does this page). A
 * carriage return alone breaks a line too, and one before a line feed is
 * part of the same break, never a blank line of its own.
 */
function fits(tex: string, display: boolean): boolean {
  if (tex.trim() === "") return false;
  return display ? !/(?:\r\n|\r(?!\n)|\n)[^\S\r\n]*(?:\r\n|\r|\n)/.test(tex) : !/[\r\n]/.test(tex);
}

/**
 * Every formula the reply marks, left to right. A mark with no partner by the
 * rules above is text, and reading goes on just after it, so a stray price
 * sign never pairs with the maths beyond it ("$5, so $x = 5$" sets x = 5). A
 * pair whose content cannot be a formula is text, both marks with it, and
 * reading goes on after the second, so that mark never opens another formula.
 */
function findMarked(text: string): Marked[] {
  const found: Marked[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    let opening: number;
    let closing: string;
    let display: boolean;
    let close: number;

    if (char === "\\") {
      const next = text[index + 1];
      if (next !== "(" && next !== "[") {
        // An escaped character ("\$", "\\"): never a mark.
        index += 2;
        continue;
      }
      [opening, closing, display] = [2, next === "(" ? "\\)" : "\\]", next === "["];
      close = findMark(text, index + 2, closing);
    } else if (char === "$" && text[index + 1] === "$") {
      [opening, closing, display] = [2, "$$", true];
      // "$$" straight after a digit is a price sign doubled, never a mark.
      close = isDigit(text[index - 1]) ? -1 : findMark(text, index + 2, "$$");
    } else if (char === "$" && opens(text, index)) {
      [opening, closing, display] = [1, "$", false];
      // Only the very next sign can close it, so a price sign never reaches
      // past another dollar sign to the maths beyond it.
      const next = findMark(text, index + 1, "$");
      close = next !== -1 && closes(text, next) ? next : -1;
    } else {
      index += 1;
      continue;
    }

    if (close === -1) {
      index += opening;
      continue;
    }
    const tex = text.slice(index + opening, close);
    if (fits(tex, display)) found.push({ start: index, end: close + closing.length, tex, display });
    index = close + closing.length;
  }
  return found;
}

/** Greek letters, as commands. */
const GREEK = [
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta", "theta", "vartheta", "iota", "kappa",
  "lambda", "mu", "nu", "xi", "omicron", "pi", "varpi", "rho", "varrho", "sigma", "varsigma", "tau", "upsilon",
  "phi", "varphi", "chi", "psi", "omega", "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon",
  "Phi", "Psi", "Omega"
];

/** Functions set upright, by their English and their Russian names (\tg, \ctg). */
const FUNCTIONS = [
  "sin", "cos", "tan", "cot", "sec", "csc", "tg", "ctg", "cotg", "arcsin", "arccos", "arctan", "arctg", "arcctg",
  "sinh", "cosh", "tanh", "sh", "ch", "th", "cth", "log", "ln", "lg", "exp", "gcd", "deg", "det", "dim"
];

/**
 * The commands a formula may use: those a Grade 9 explanation needs. A formula
 * with any other is not set. KaTeX knows more than a thousand, and some hide,
 * recolour, move, mirror or drop what they hold (\phantom, \color and \red,
 * \!, \reflectbox, \message) or redefine other commands (\def). A list of
 * those could never be complete, since KaTeX allows @ in a name and adds
 * commands in minor releases, so this names what is allowed instead.
 */
const ALLOWED_COMMANDS = new Set([
  ...GREEK,
  ...FUNCTIONS,
  // Fractions, roots, brackets, environments and their sizes.
  ..."frac dfrac tfrac cfrac sqrt binom dbinom tbinom left right middle big Big bigg Bigg bigl bigr Bigl Bigr".split(" "),
  ..."biggl biggr Biggl Biggr begin end hline displaystyle textstyle limits nolimits".split(" "),
  // Lines, arrows and braces over and under, boxes.
  ..."overline underline vec bar hat widehat tilde widetilde dot ddot overrightarrow overleftarrow".split(" "),
  ..."overleftrightarrow overbrace underbrace overset underset stackrel boxed not".split(" "),
  // Words and fonts.
  ..."text textrm textbf textit textsf texttt textup textnormal mbox hbox operatorname".split(" "),
  ..."mathrm mathbf mathit mathsf mathtt mathcal mathbb boldsymbol bm".split(" "),
  // Spaces, none of them negative.
  ..."quad qquad enspace thinspace medspace thickspace space nobreakspace".split(" "),
  // Signs, relations and arrows.
  ..."cdot times div pm mp ast star circ bullet degree textdegree prime infty partial nabla ell hbar".split(" "),
  ..."lt gt le leq ge geq leqslant geqslant ne neq ll gg approx simeq equiv sim cong propto".split(" "),
  ..."in notin ni subset subseteq supset supseteq cup cap setminus emptyset varnothing".split(" "),
  ..."forall exists nexists land lor lnot neg wedge vee therefore because mid nmid parallel perp".split(" "),
  // Not \vdots: KaTeX sets a background on its copy for screen readers, and
  // typeset refuses any colour.
  ..."angle measuredangle triangle square colon dots ldots cdots ddots".split(" "),
  ..."to gets rightarrow leftarrow leftrightarrow Rightarrow Leftarrow Leftrightarrow longrightarrow".split(" "),
  ..."Longrightarrow longleftarrow Longleftarrow longleftrightarrow Longleftrightarrow implies impliedby".split(" "),
  ..."iff mapsto uparrow downarrow rightleftharpoons xrightarrow xleftarrow".split(" "),
  // A tick, and a line through what is cancelled, which stays readable.
  ..."checkmark cancel bcancel xcancel".split(" "),
  ..."langle rangle lfloor rfloor lceil rceil lvert rvert lVert rVert vert Vert lbrace rbrace".split(" "),
  // Large operators.
  ..."sum prod int oint lim max min sup inf mod bmod pmod".split(" ")
]);

/** Signs a backslash may come before: spaces that are not negative, a row break, and signs written as themselves. */
const ALLOWED_SIGNS = new Set([",", ":", ";", ">", " ", "{", "}", "$", "%", "&", "_", "#", "|", "\\"]);

/**
 * Environments a formula may use: cases, aligned lines, arrays and matrices.
 * Not alignedat or alignat: KaTeX builds as many columns as their argument
 * asks for, so "{999999999}" in a 50-character formula would stop the page.
 */
const ALLOWED_ENVIRONMENTS = new Set([
  ..."cases dcases rcases aligned align align* gathered gather gather* split".split(" "),
  ..."array matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix equation equation*".split(" ")
]);

/**
 * Whether the TeX uses a command, sign or environment not allowed above, or
 * moves a row of an environment by a length ("\\[-2em]" sets it over the row
 * above it).
 */
function usesOtherCommands(tex: string): boolean {
  for (const [, name] of tex.matchAll(/\\([A-Za-z@]+|[\s\S])/g)) {
    if (!(/^[A-Za-z@]+$/.test(name) ? ALLOWED_COMMANDS.has(name) : ALLOWED_SIGNS.has(name))) return true;
  }
  for (const [, name] of tex.matchAll(/\\(?:begin|end)\s*\{([^{}]*)\}/g)) {
    if (!ALLOWED_ENVIRONMENTS.has(name.trim())) return true;
  }
  return /\\\\\s*\[/.test(tex);
}

/**
 * Whether a script, root or fraction takes only part of what was written for
 * it. TeX takes one character after ^, _ and \sqrt, and one for each part of
 * \frac, unless braces say more: "2^10" is 2¹ followed by 0, "a_12" is a₁
 * followed by 2, "10^-3" is 10⁻ followed by 3, "\sqrt16" is √1 followed by 6
 * and "\frac123" is ½ followed by 3. Each reads as a value other than the one
 * written. So does one written with brackets in place of braces: "x^(-1)"
 * raises the bracket alone and "\sqrt(16)" is a root of the bracket. A number
 * after a space is apart as written ("\log_3 81", "\cos^2 45^\circ"), and is
 * typeset.
 */
const CUT_ARGUMENT = new RegExp(
  [
    // A script of one digit of a longer number: 2^10, a_12, x^0.5, x^2,5.
    String.raw`[\^_]\s*[0-9](?:[0-9]|[.,][0-9])`,
    // A script of a sign alone, with what it signs after it: 10^-3, x^-1, e^-x.
    String.raw`[\^_]\s*[-+−]\s*[0-9A-Za-z\\({]`,
    // A script, root or fraction of a bracket or bar alone: x^(-1), a_[n], \sqrt(16), \sqrt[3](8), \frac(a)(b).
    String.raw`(?:[\^_]|\\sqrt\s*(?:\[[^\]]*\])?|\\(?:[dtc]?frac|[dt]?binom))\s*[(|]`,
    String.raw`[\^_]\s*\[`,
    // A root of one digit of a longer number, or of a sign alone: \sqrt16, \sqrt[3]27, \sqrt-1.
    String.raw`\\sqrt\s*(?:\[[^\]]*\]\s*)?(?:[0-9](?:[0-9]|[.,][0-9])|[-+−])`,
    // A fraction whose lower part is one digit of a longer number: \frac123, \frac{12}34.
    String.raw`\\(?:[dtc]?frac|[dt]?binom)\s*(?:[0-9A-Za-z]|\\[A-Za-z]+|\{[^{}]*\})\s*[0-9](?:[0-9]|[.,][0-9])`
  ].join("|")
);

/**
 * Whether the TeX has a `%` that is not "\%". In TeX the rest of its line is
 * a comment, and KaTeX drops it without a word when a line break ends it.
 */
function hasComment(tex: string): boolean {
  for (let index = 0; index < tex.length; index += 1) {
    if (tex[index] === "\\") index += 1;
    else if (tex[index] === "%") return true;
  }
  return false;
}

/**
 * Whether the TeX holds a sign that TeX sets as a space where the reply means
 * something else. A `~` with a space beside it is "similar to" or "about",
 * as plain text writes them ("\triangle ABC ~ \triangle DEF", "x ~ 3.14"),
 * and would vanish; written tight ("5~\text{cm}", "x~=~5") it is TeX's own
 * unbreakable space and is set as one. A tab or another control character is
 * what a JSON reply makes of a command written with one backslash ("\tg x"
 * arrives as a tab and "g x"), and what is left would read as another
 * formula. Line breaks are judged by fits and breaksLine.
 */
function hasHiddenSign(tex: string): boolean {
  return /\s~|~\s|[\u0000-\u0009\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(tex);
}

/**
 * Whether the formula breaks a line outside an environment such as aligned
 * or cases, with `\\` or a line break in the text itself (`\newline` is not
 * allowed at all). KaTeX, as LaTeX, sets such a formula on one line (a line
 * break is a space in TeX, and `\\` is ignored in a display formula), so
 * "x = \frac{1}{2}⏎y = 3" would read "x = ½y = 3". Line breaks just inside
 * the marks ("$$⏎x = 2⏎$$") are only layout and do not count. Two
 * environments written one after the other are set side by side, on one
 * line, as well.
 */
function breaksLine(tex: string): boolean {
  if (/\\end\s*\{[^{}]*\}\s*\\begin\s*\{/.test(tex)) return true;
  let outside = tex;
  for (let previous = ""; previous !== outside; ) {
    previous = outside;
    outside = outside.replace(/\\begin\{([^{}]*)\}(?:(?!\\begin\{)[\s\S])*?\\end\{\1\}/g, "#");
  }
  return /\\\\/.test(outside) || /[\r\n]/.test(outside.trim());
}

/** Commands whose argument is set as words or symbols, not as variables. */
const WORD_COMMANDS = new RegExp(
  `\\\\(?:${[
    "text", "textrm", "textbf", "textit", "textsf", "texttt", "textup", "textnormal", "mbox", "hbox",
    "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb", "boldsymbol",
    "operatorname\\*?"
  ].join("|")})\\s*\\{`,
  "g"
);

/** Commands that are a space in TeX ("5\,cm" is 5, a space, cm). */
const SPACE_COMMANDS = /\\(?:quad|qquad|enspace|thinspace|medspace|thickspace|space|nobreakspace)(?![A-Za-z])|\\[,:;> ]|~/g;

/** The index of the `}` that closes the `{` at `open`, or the end of the TeX when none does. */
function closingBrace(tex: string, open: number): number {
  let depth = 0;
  let end = open;
  for (; end < tex.length; end += 1) {
    if (tex[end] === "\\") end += 1;
    else if (tex[end] === "{") depth += 1;
    else if (tex[end] === "}" && --depth === 0) break;
  }
  return end;
}

/** The text with each `\command{...}` of WORD_COMMANDS put as one sign, "#". */
function withoutWordGroups(tex: string): string {
  let out = "";
  let from = 0;
  for (const match of tex.matchAll(WORD_COMMANDS)) {
    const at = match.index ?? 0;
    // A group inside one already put as "#" (\text{a \textbf{b}}).
    if (at < from) continue;
    out += `${tex.slice(from, at)}#`;
    from = closingBrace(tex, at + match[0].length - 1) + 1;
  }
  return out + tex.slice(from);
}

/** A Greek letter or a function name as a command, which reads as a letter or a word. */
const NAMED_LETTERS = new RegExp(`\\\\(?:${[...GREEK, ...FUNCTIONS].join("|")})(?![A-Za-z])`, "g");
/** The same, as a command name alone. */
const NAMED_LETTER = new RegExp(`^(?:${[...GREEK, ...FUNCTIONS].join("|")})$`);

/**
 * Whether a formula reads like prose: two words, or a number and a word, with
 * a space between them, outside \text{} and the like. TeX drops the spaces in
 * maths and sets the letters as variables, so "x = 2 and y = 3" would read
 * "x = 2andy = 3", and "5 but 3" (or "5. Equation") from two prices that
 * paired would be one term. A word here is two or more letters. Single
 * letters side by side ("a b", "m v^2") are a product either way, so they
 * are typeset. A Greek letter or a function name counts as a letter only for
 * a word between two letters ("\alpha and \beta" would read αandβ), since
 * "2\pi rh" is a product.
 */
function readsLikeProse(tex: string): boolean {
  const plain = withoutWordGroups(tex).replace(SPACE_COMMANDS, " ");
  const signs = (text: string) => text.replace(/\\[A-Za-z]+/g, "#").replace(/\\[^A-Za-z]/g, "#");
  return (
    /\p{L}{2,}\s+\p{L}|\p{L}\s+\p{L}{2,}|\p{N}[.:;!?]?\s+\p{L}{2,}|\p{L}{2,}\s+\p{N}/u.test(signs(plain)) ||
    // Set apart with spaces, since "x\cos x" is x, cos and x, not the word xcos.
    /\p{L}\s+\p{L}{2,}\s+\p{L}/u.test(signs(plain.replace(NAMED_LETTERS, " α ")))
  );
}

/** Commands that set what they hold as words, in the page's text font. */
const TEXT_COMMANDS = /\\(?:text|textrm|textbf|textit|textsf|texttt|textup|textnormal|mbox|hbox)\s*\{/g;

/**
 * Whether a word in \text{} touches a letter of the maths before it, or a
 * letter or digit after it. TeX drops the spaces around the braces, so
 * "x = 2 \text{or} x = 3" reads "x = 2orx = 3"; the space has to be inside
 * them ("\text{ or }"). A unit straight after a number ("5\text{cm}") is
 * written that way on purpose, and is typeset.
 */
function gluesWord(tex: string): boolean {
  const named = (command: RegExpExecArray) => NAMED_LETTER.test(command[1]);
  let from = 0;
  for (const match of tex.matchAll(TEXT_COMMANDS)) {
    const at = match.index ?? 0;
    // A group inside one already looked at keeps its spaces (\text{a \textbf{b}}).
    if (at < from) continue;
    const open = at + match[0].length - 1;
    const close = closingBrace(tex, open);
    from = close + 1;
    const word = tex.slice(open + 1, close);
    const before = tex.slice(0, at).trimEnd();
    const after = tex.slice(close + 1).trimStart();
    const commandBefore = /\\([A-Za-z]+)$/.exec(before);
    const commandAfter = /^\\([A-Za-z]+)/.exec(after);
    const letterBefore = commandBefore ? named(commandBefore) : /\p{L}$/u.test(before);
    const letterAfter = commandAfter ? named(commandAfter) : /^[\p{L}\p{N}]/u.test(after);
    if ((/^\p{L}/u.test(word) && letterBefore) || (/\p{L}$/u.test(word) && letterAfter)) return true;
  }
  return false;
}

/**
 * Whether the maths, outside \text{} and the like, holds a letter that is
 * neither Latin a-z nor Greek: a word of the reply's own language (Cyrillic,
 * ə, ş) is prose, never a variable. KaTeX refuses most such letters itself;
 * this also covers those it has no font for, which it would set as text.
 */
function hasForeignLetter(tex: string): boolean {
  const maths = withoutWordGroups(tex).replace(/\\[A-Za-z]+/g, "#");
  return /[^\P{L}A-Za-zͰ-Ͽἀ-῿]/u.test(maths);
}

/** KaTeX draws a command it will not run (\href, \url, \includegraphics) in this colour instead of failing. */
const ERROR_COLOR = "#cc0000";

/**
 * KaTeX's strict mode, which turns into an error whatever LaTeX would not
 * typeset as written: words in Cyrillic or with accented letters inside the
 * maths (prose, not variables), symbols it does not know (√, ½, an en dash),
 * a `%` at the end. One exception: a letter KaTeX has no font for is shown in
 * the page's font. That is how Azerbaijani words reach a formula
 * ("\text{əlverişli hallar}"); outside words such a letter never gets this
 * far (hasForeignLetter). Any message this does not recognise is an error,
 * so a change in KaTeX's wording can only leave more formulas as written.
 * The class of behindFormula.ts is no LaTeX either.
 */
function strict(code: string, message: string, token?: { text: string }): "ignore" | "error" {
  if (code === "htmlExtension") return "ignore";
  if (code === "unknownSymbol" && token && /^\p{L}$/u.test(token.text)) return "ignore";
  if (code === "symbolNotInFont" && /^No character metrics for '\p{L}' in style '[^']*' and mode 'text'$/u.test(message)) {
    return "ignore";
  }
  return "error";
}

/**
 * A formula as KaTeX's HTML (with MathML for screen readers), or null when it
 * should stay as written: on any KaTeX error, in strict mode (above), and for
 * the commands, cut arguments, comments, hidden signs, line breaks, prose and
 * words refused above. Links and pictures are off, sizes and macro expansion
 * are capped, and no allowed environment grows beyond what is written;
 * `trust` allows no HTML but the one class of behindFormula.ts, which a reply
 * cannot name itself, being no allowed command. No allowed command
 * sets a colour or a background, in the drawing or in the copy for screen
 * readers; should a KaTeX release make one do so, the formula is refused all
 * the same, since a colour can make a character vanish on one of the two
 * themes.
 */
function typeset(tex: string, display: boolean, after = ""): string | null {
  if (
    usesOtherCommands(tex) ||
    CUT_ARGUMENT.test(tex) ||
    hasComment(tex) ||
    hasHiddenSign(tex) ||
    breaksLine(tex) ||
    readsLikeProse(tex) ||
    gluesWord(tex) ||
    hasForeignLetter(tex)
  ) {
    return null;
  }
  let html: string;
  try {
    // A comma between two digits is set tight, as MathText sets the bank's
    // maths: "2,5" is a decimal in Russian and Azerbaijani and "1,000" a
    // thousand in English, where TeX's comma would leave "2, 5" and "1, 000".
    // Only the spacing changes; every character is as written.
    html = katex.renderToString(tex.replace(/([0-9]),(?=[0-9])/g, "$1{,}") + behindFormula(after), {
      displayMode: display,
      throwOnError: true,
      strict,
      trust: trustBehind,
      output: "htmlAndMathml",
      errorColor: ERROR_COLOR,
      maxSize: 5,
      maxExpand: 1000
    });
  } catch {
    return null;
  }
  return html.includes(ERROR_COLOR) || /color:|background|mathcolor=/.test(html) ? null : html;
}

/**
 * Whether the inline formula at `index` would run into what is written
 * against it: a digit ("\(x = 2\)3" would read x = 23) or another inline
 * formula ("\(2\)\(3\)" would read 23). The rules for `$` already keep such
 * marks from pairing (opens and closes), and allow TeX straight after a
 * number ("60$^{\circ}$"); `\(` and `\)` are marks however they are written,
 * so the same is checked here. A formula on a line of its own runs into
 * nothing.
 */
function runsIntoNeighbour(text: string, formulas: Marked[], index: number): boolean {
  const formula = formulas[index];
  if (formula.display) return false;
  if (isDigit(text[formula.end])) return true;
  if (isDigit(text[formula.start - 1]) && !/^[\\^_{]/.test(formula.tex)) return true;
  const touches = (other: Marked | undefined) =>
    other !== undefined && !other.display && (other.end === formula.start || other.start === formula.end);
  return touches(formulas[index - 1]) || touches(formulas[index + 1]);
}

/**
 * The reply as prose and typeset formulas, in order. Joined back together the
 * pieces give the reply exactly: a formula keeps its marks in `source`, and a
 * formula that is not typeset stays inside the prose around it.
 */
export function splitReply(text: string): ReplyPiece[] {
  const pieces: ReplyPiece[] = [];
  const found = findMarked(text);
  let from = 0;
  for (const [index, marked] of found.entries()) {
    if (runsIntoNeighbour(text, found, index)) continue;
    const html = typeset(marked.tex, marked.display);
    if (html === null) continue;
    if (marked.start > from) pieces.push({ kind: "text", text: text.slice(from, marked.start) });
    pieces.push({
      kind: "math",
      source: text.slice(marked.start, marked.end),
      tex: marked.tex,
      display: marked.display,
      html
    });
    from = marked.end;
  }
  if (from < text.length) pieces.push({ kind: "text", text: text.slice(from) });
  return pieces;
}

/**
 * The reply as paragraphs, one per line of prose as before, with each
 * formula in the paragraph it was written in. The formulas are found first,
 * so a `$$...$$` written over several lines stays one formula. A line without
 * a formula is one text piece holding the line as it was, and lines that are
 * only spaces are dropped, as before.
 */
export function replyParagraphs(text: string): ReplyPiece[][] {
  const paragraphs: ReplyPiece[][] = [[]];
  for (const piece of splitReply(text)) {
    if (piece.kind === "math") {
      paragraphs[paragraphs.length - 1].push(piece);
      continue;
    }
    piece.text.split(/\n+/).forEach((line, index) => {
      if (index > 0) paragraphs.push([]);
      if (line) paragraphs[paragraphs.length - 1].push({ kind: "text", text: line });
    });
  }
  return paragraphs.filter((pieces) => pieces.some((piece) => piece.kind === "math" || piece.text.trim().length > 0));
}

/** Stands for a formula while the marks round it are read. No text uses this character. */
const FORMULA = "\uE000";
/** `**bold**`, and never a power ("2**3 = 8"): no letter, digit, bracket or formula before it, no letter or digit after it. */
const BOLD = /(^|[^\p{L}\p{N}*)\]\uE000])\*\*([^\s*](?:.*?[^\s*])??)\*\*(?![\p{L}\p{N}*])/gu;

/** `*italic*`, by the same rules, and never a times sign before a bracket or a formula ("(a+b)*(c)*(d)"). */
const ITALIC = /(^|[^\p{L}\p{N}*)\]\uE000])\*([^\s*](?:[^*]*[^\s*])?)\*(?![\p{L}\p{N}*([\uE000])/gu;

/**
 * The formulas of a line with the punctuation behind each set in its last box,
 * as MathText sets it: a browser may break a line between the two otherwise.
 */
function withPunctuation(pieces: ReplyPiece[]): ReplyPiece[] {
  const out: ReplyPiece[] = [];
  for (const piece of pieces) {
    const formula = out[out.length - 1];
    if (piece.kind === "text" && formula?.kind === "math" && !formula.display) {
      const after = punctuationAt(piece.text);
      const html = after && typeset(formula.tex, false, after);
      if (html) {
        out[out.length - 1] = { ...formula, source: formula.source + after, html };
        if (piece.text.length > after.length) out.push({ kind: "text", text: piece.text.slice(after.length) });
        continue;
      }
    }
    out.push(piece);
  }
  return out;
}

/** Every closing bracket behind a formula, and signs unless a word or number starts there. */
const punctuationAt = (text: string) => /^(?:[.,;:!?]*[)\]])*(?:[.,;:!?]+(?![.,;:!?\p{L}\p{N}]))?/u.exec(text)?.[0] ?? "";

/**
 * A paragraph without the Markdown a model writes although it is asked not to:
 * bold and italic marks, the # of a heading and the ``` lines round code. MathText reads
 * each * as a times sign, so "**4**" was shown as "· · 4 · ·" (R1222-Nihad-01).
 * Done after the formulas are found, so it cannot change which they are.
 */
export function withoutMarkdown(pieces: ReplyPiece[]): ReplyPiece[] {
  const formulas = pieces.filter((piece) => piece.kind === "math");
  const plain = pieces
    .map((piece) => (piece.kind === "math" ? FORMULA : piece.text.split(FORMULA).join("")))
    .join("")
    .replace(/^\s*(#{1,6}\s+|```\w*\s*$)/, "")
    .replace(BOLD, "$1$2")
    .replace(ITALIC, (typed: string, before: string, words: string, at: number, line: string) =>
      // Between two numbers they are times signs all the same: "2 *3* 4".
      /[\p{N})\]]\s*$/u.test(line.slice(0, at + before.length)) && /^\s*[\p{N}(]/u.test(line.slice(at + typed.length))
        ? typed
        : before + words
    )
    .split(/(\uE000)/)
    .flatMap((part): ReplyPiece[] => (part === FORMULA ? formulas.splice(0, 1) : part ? [{ kind: "text", text: part }] : []));
  return withPunctuation(plain);
}

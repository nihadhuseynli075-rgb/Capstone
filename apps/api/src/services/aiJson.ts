/**
 * Reading the JSON a model writes, when it is nearly but not quite JSON.
 *
 * Explanations and questions are full of LaTeX (\frac, \sqrt, \cdot), and a
 * model asked for JSON sometimes writes those backslashes once instead of
 * twice. Then "\sqrt" is not a JSON escape at all and the whole reply fails to
 * parse (Q4 of a live paper, 5 Dec 2026: "Something went wrong while the AI
 * was writing"), and "\frac" parses as a form feed followed by "rac". Both are
 * mended here, so a reply that says the right thing is not thrown away over
 * its punctuation.
 */

/**
 * LaTeX commands whose first letter is also a JSON escape (\b \f \n \r \t),
 * so a single backslash before them parses without error but loses the
 * command. Only whole command names are mended, so a real newline before an
 * ordinary word ("\nevery") stays a newline. \ne, \nu and \neg are left out
 * on purpose: a line of working that starts "e = 2" or "u = 3" is likelier
 * than any of them in a Grade 9 explanation, and \ni and \nexists for the
 * same reason ("i) ...", "exists"). \tg and \th are the tangent and the
 * hyperbolic tangent as Russian and Azerbaijani write them; like \to and
 * \tan, they would also take a real tab before a lone "g" or "h", which a
 * reply has not been seen to hold.
 */
const SWALLOWED_COMMANDS = [
  "bar", "begin", "beta", "bigcup", "bigcap", "binom", "bmod", "boldsymbol", "boxed", "bmatrix", "bullet",
  "frac", "forall", "flat", "frown",
  "neq", "nabla", "not", "notin", "nmid", "newline",
  "rangle", "rceil", "rfloor", "rho", "right", "rightarrow", "Rightarrow",
  "tan", "tanh", "tau", "text", "textbf", "textit", "textrm", "tfrac", "tg", "th", "theta", "therefore",
  "times", "to", "top", "triangle", "tilde"
];

const ESCAPE_LETTER: Record<string, string> = { "\b": "b", "\f": "f", "\n": "n", "\r": "r", "\t": "t" };

/**
 * What may not follow a command name: a Latin letter, accented or not, or a
 * combining accent. Then the name was the start of a word and the control
 * character was meant: "\thəll" is a tab and the Azerbaijani "həll", not \th.
 * Another alphabet may touch the name, as in "\tanα" or "2\timesπ".
 */
const LATIN_LETTER = String.raw`[\p{Script=Latin}\p{M}]`;
const STARTS_A_WORD = new RegExp(LATIN_LETTER, "u");

/** "\\frac" again where the parse left a form feed and "rac", and so on. */
const SWALLOWED = new RegExp(
  `([\\b\\f\\n\\r\\t])(${[...new Set(SWALLOWED_COMMANDS.map((name) => name.slice(1)))]
    .sort((a, b) => b.length - a.length)
    .join("|")})(?!${LATIN_LETTER})`,
  "gu"
);

/** Puts back a LaTeX command whose backslash and first letter became a control character. */
export function restoreLatex(text: string): string {
  return text.replace(SWALLOWED, (whole, control: string, rest: string) => {
    const name = ESCAPE_LETTER[control] + rest;
    return SWALLOWED_COMMANDS.includes(name) ? `\\${name}` : whole;
  });
}

/** restoreLatex on every string in a parsed reply, however deep. */
function restoreAll(value: unknown): unknown {
  if (typeof value === "string") return restoreLatex(value);
  if (Array.isArray(value)) return value.map(restoreAll);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, restoreAll(inner)]));
  }
  return value;
}

/**
 * Doubles every backslash inside a string that does not start a JSON escape,
 * and the ones that start \b \f \n \r \t only when a LaTeX command follows.
 * Backslashes outside strings are left alone: they cannot be mended.
 */
function escapeStrayBackslashes(text: string): string {
  let out = "";
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (!inString) {
      if (char === '"') inString = true;
      out += char;
      continue;
    }
    if (char === '"') {
      inString = false;
      out += char;
      continue;
    }
    if (char !== "\\") {
      out += char;
      continue;
    }
    const next = text[index + 1] ?? "";
    // The letters after the backslash are a command name only when no Latin
    // letter follows them, as in SWALLOWED. This is the JSON as written, so a
    // letter sent as a \u escape is read through it: "\th\u0259ll" is a tab
    // and "həll", just like "\thəll".
    const letters = /^[A-Za-z]+/.exec(text.slice(index + 1))?.[0] ?? "";
    const end = index + 1 + letters.length;
    const escaped = /^\\u([0-9a-fA-F]{4})/.exec(text.slice(end, end + 6));
    const following = escaped ? String.fromCharCode(Number.parseInt(escaped[1], 16)) : (text[end] ?? "");
    const word = STARTS_A_WORD.test(following) ? "" : letters;
    const isLatex = SWALLOWED_COMMANDS.includes(word);
    const isEscape =
      next === '"' || next === "\\" || next === "/" ||
      (next === "u" && /^u[0-9a-fA-F]{4}/.test(text.slice(index + 1))) ||
      ("bfnrt".includes(next) && next !== "" && !isLatex);
    if (isEscape) {
      // A real escape is kept whole, so its second character is not read again.
      out += char + next;
      index += 1;
    } else {
      out += "\\\\";
    }
  }
  return out;
}

/**
 * What makes "\\" a command written with two backslashes, and no row break: a
 * name of three letters or more ("\\frac", but not the angle in "\\BAC"), a
 * short name the page draws ("\\le", "\\pi"), or a sign that starts no row
 * ("\\,", "\\%").
 */
const DOUBLED_COMMAND = String.raw`[A-Za-z]{2}[a-z]|(?:${
  "le ge ne lt gt ll gg in ni to pi Pi xi Xi mu nu ln lg tg sh ch th pm mp bm".replaceAll(" ", "|")
})(?![A-Za-z])|[,;:!%{}$#_)\]]`;
const ROW_BREAK = new RegExp(String.raw`\\\\(?!${DOUBLED_COMMAND})`, "g");

/**
 * Doubles the row breaks of an environment whose \begin has one backslash. A
 * model that writes \begin so often writes "\\" between two rows, which JSON
 * reads as one backslash, and the rows ran together on one line
 * (R1222-Nihad-81).
 *
 * The rest of such a reply can still be right. JSON takes "\b" but refuses
 * "\l", "\p" and "\e", so a model may write \begin with one backslash and
 * "\\le" and "\\end" with two. Those are commands and stay as they are. An
 * environment with a break of four backslashes has its breaks right already
 * and is left alone, unless a name follows the four: that is a break of two
 * and a command of two ("\\\\sqrt"). Only what stands between \begin and its
 * \end is read, since outside them "\\[" and "\\(" open a formula.
 */
function keepRowBreaks(text: string): string {
  return text.replace(/(?<!\\)\\begin\{([^"{}]*)\}[^"]*?\\end\{\1\}/g, (rows) =>
    /\\{4}(?![A-Za-z]{3}[a-z])/.test(rows) ? rows : rows.replace(ROW_BREAK, String.raw`\\\\`)
  );
}

/** The text between the first "{" and the last "}", for a reply wrapped in a fence or a sentence. */
function outermostObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

/**
 * Parses a model's JSON reply, mending what can safely be mended: a code
 * fence or words around the object, and LaTeX with single backslashes.
 * Returns undefined when it is not JSON even then.
 */
export function parseModelJson(text: string): unknown {
  const candidates = [text.trim()];
  const inner = outermostObject(text);
  if (inner && inner !== candidates[0]) candidates.push(inner);

  for (const candidate of candidates) {
    const kept = keepRowBreaks(candidate);
    for (const attempt of [kept, escapeStrayBackslashes(kept)]) {
      try {
        return restoreAll(JSON.parse(attempt));
      } catch {
        // Next way of reading it.
      }
    }
  }
  return undefined;
}

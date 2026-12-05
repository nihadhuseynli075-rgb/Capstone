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
 * than any of them in a Grade 9 explanation.
 */
const SWALLOWED_COMMANDS = [
  "bar", "beta", "bigcup", "bigcap", "binom", "bmod", "boldsymbol", "boxed", "bmatrix", "bullet",
  "frac", "forall", "flat", "frown",
  "neq", "nabla", "not", "notin", "nmid", "newline",
  "rangle", "rceil", "rfloor", "rho", "right", "rightarrow", "Rightarrow",
  "tan", "tau", "text", "textbf", "textit", "tfrac", "theta", "times", "to", "top", "triangle", "tilde"
];

const ESCAPE_LETTER: Record<string, string> = { "\b": "b", "\f": "f", "\n": "n", "\r": "r", "\t": "t" };

/** "\\frac" again where the parse left a form feed and "rac", and so on. */
const SWALLOWED = new RegExp(
  `([\\b\\f\\n\\r\\t])(${[...new Set(SWALLOWED_COMMANDS.map((name) => name.slice(1)))]
    .sort((a, b) => b.length - a.length)
    .join("|")})(?![A-Za-z])`,
  "g"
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
    const word = /^[A-Za-z]+/.exec(text.slice(index + 1))?.[0] ?? "";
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

/** The text between the first "{" and the last "}", for a reply wrapped in a fence or a sentence. */
function outermostObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

/**
 * Parses a model's JSON reply, mending what can safely be mended: a code
 * fence or words around the object, and single backslashes before LaTeX.
 * Returns undefined when it is not JSON even then.
 */
export function parseModelJson(text: string): unknown {
  const candidates = [text.trim()];
  const inner = outermostObject(text);
  if (inner && inner !== candidates[0]) candidates.push(inner);

  for (const candidate of candidates) {
    for (const attempt of [candidate, escapeStrayBackslashes(candidate)]) {
      try {
        return restoreAll(JSON.parse(attempt));
      } catch {
        // Next way of reading it.
      }
    }
  }
  return undefined;
}

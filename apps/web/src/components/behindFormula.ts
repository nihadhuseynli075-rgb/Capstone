/**
 * What stands behind a formula, set in the formula's last box: a browser may
 * break a line between the two otherwise, and a phone then starts a line with
 * ")" or ",". A closing bracket has its "(" in the text before the formula, so
 * from there on it is in the letters of that text (`.math-behind` in
 * redesign.css), and the two brackets look alike.
 */
export function behindFormula(after: string): string {
  const [, signs, bracket] = /^([^)\]]*)(.*)$/s.exec(after)!;
  return (signs && `\\text{${signs}}`) + (bracket && `\\htmlClass{${BEHIND}}{\\text{${bracket}}}`);
}

const BEHIND = "math-behind";

/** KaTeX's `trust`: the class above and nothing else, no link, picture or other HTML. */
export const trustBehind = (context: { command: string; class?: string }) =>
  context.command === "\\htmlClass" && context.class === BEHIND;

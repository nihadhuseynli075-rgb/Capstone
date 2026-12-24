/**
 * Copying maths off the page. KaTeX writes every formula twice, once for
 * screen readers and once to be seen, so a copied line held each formula two
 * times, a sign to a line, with its powers and roots gone. The copy handler
 * here puts one readable line in its place, in the notation questions are
 * typed in: "x = 8/2 = 4", "√(x + 1)", "x²".
 */

/** What is read of a page's node, so that the reading can be tested without a page. */
export interface MathNode {
  nodeName: string;
  nodeValue?: string | null;
  childNodes: ArrayLike<MathNode>;
}

const RAISED = new Map([..."0123456789n+-−"].map((char, index) => [char, [..."⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ⁺⁻⁻"][index]]));
const LOWERED = new Map([..."0123456789n+-−"].map((char, index) => [char, [..."₀₁₂₃₄₅₆₇₈₉ₙ₊₋₋"][index]]));

/** A script in small signs when every sign of it has one, and with a mark and brackets otherwise. */
function script(text: string, small: Map<string, string>, mark: string): string {
  const tight = text.replace(/\s/g, "");
  if (/^[∘°]$/.test(tight)) return "°";
  if (tight && [...tight].every((char) => small.has(char))) return [...tight].map((char) => small.get(char)).join("");
  return mark + grouped(text);
}

/** A part in brackets, unless it is one term or a bracket already. */
function grouped(text: string): string {
  return /^[\p{L}\p{N}.,π√²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ⁺⁻₀-₉ₙ₊₋°%]+$/u.test(text) || /^\p{L}*\([^()]*\)[²³⁴⁵⁶⁷⁸⁹⁰¹ⁿ⁻]*$/u.test(text) ? text : `(${text})`;
}

/** A row's parts one after another, with spaces round an operator but not round a sign. */
function row(nodes: MathNode[]): string {
  let out = "";
  for (const node of nodes) {
    const name = node.nodeName.toLowerCase();
    const text = plainMaths(node);
    const joins = name === "mo" && /^[=<>≤≥≠≈×·÷+−±-]$/.test(text);
    if (joins && !(/^[+−±-]$/.test(text) && /(?:^|[([=<>≤≥≠≈×·÷+−±-]\s?)$/.test(out))) out = `${out.trimEnd()} ${text} `;
    // The whole part of a mixed number stays apart from its fraction.
    else out += /^(?:mfrac|mstyle)$/.test(name) && /^\d/.test(text) && /\d$/.test(out) ? ` ${text}` : text;
  }
  return out;
}

/** The MathML of a formula as one line of plain text. */
export function plainMaths(node: MathNode): string {
  if (node.nodeName === "#text") {
    const text = (node.nodeValue ?? "").replace(/[\u200b\u2061-\u2064]/g, "");
    return text.replace(/[\u00a0\u2000-\u200a]/g, " ").replace(/⋅/g, "·");
  }
  const nodes = Array.from(node.childNodes);
  const part = (index: number) => (nodes[index] ? plainMaths(nodes[index]).trim() : "");
  switch (node.nodeName.toLowerCase()) {
    case "annotation":
      return "";
    case "math":
      return row(nodes).trim();
    case "mspace":
      return " ";
    case "mfrac":
      return `${grouped(part(0))}/${grouped(part(1))}`;
    case "msup":
      return part(0) + script(part(1), RAISED, "^");
    case "msub":
      return part(0) + script(part(1), LOWERED, "_");
    case "msubsup":
      return part(0) + script(part(1), LOWERED, "_") + script(part(2), RAISED, "^");
    case "msqrt":
      return `√${grouped(row(nodes).trim())}`;
    case "mroot":
      return `${part(1) === "3" ? "∛" : part(1) === "4" ? "∜" : `${script(part(1), RAISED, "^")}√`}${grouped(part(0))}`;
    case "mtable":
      return nodes.map((line) => plainMaths(line).trim()).join("\n");
    default:
      return row(nodes);
  }
}

/** Puts the selection on the clipboard with each formula once. A selection without maths is left to the browser. */
export function copyMaths(event: ClipboardEvent): void {
  const selection = document.getSelection();
  if (!event.clipboardData || !selection || selection.isCollapsed || selection.rangeCount === 0) return;
  if (event.target instanceof Element && event.target.closest("input, textarea")) return;

  const range = selection.getRangeAt(0).cloneRange();
  // Half a formula has no reading of its own, so one is taken whole.
  const formulaAt = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest(".katex");
  const [first, last] = [formulaAt(range.startContainer), formulaAt(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);

  const box = document.createElement("div");
  box.append(range.cloneContents());
  const formulas = box.querySelectorAll(".katex");
  if (formulas.length === 0) return;
  for (const formula of formulas) {
    const maths = formula.querySelector("math");
    formula.replaceWith(maths ? plainMaths(maths) : "");
  }

  // On the page for a moment, out of sight: only there does the browser say
  // where its lines break.
  box.style.cssText = "position:fixed;left:-9999px;top:0;width:600px;white-space:pre-line";
  document.body.append(box);
  const text = box.innerText;
  box.remove();
  event.clipboardData.setData("text/plain", text);
  event.preventDefault();
}

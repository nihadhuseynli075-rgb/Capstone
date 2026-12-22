import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { replyParagraphs, splitReply, withoutMarkdown, type ReplyPiece } from "../src/components/replyMath";
import { PROBE_ROWS } from "./probeRows";

/**
 * The maths in "Explain with AI" replies (R1214-Nihad-01): formulas the model
 * marks are typeset by KaTeX as written, everything else is shown as before.
 * Run with `npm --workspace apps/web run test`.
 */

type MathPiece = Extract<ReplyPiece, { kind: "math" }>;

const formulas = (text: string) => splitReply(text).filter((piece): piece is MathPiece => piece.kind === "math");
const sources = (text: string) => formulas(text).map((piece) => piece.source);
const rebuilt = (pieces: ReplyPiece[]) => pieces.map((piece) => (piece.kind === "math" ? piece.source : piece.text)).join("");

/** Left exactly as before: the whole reply is one piece of prose. */
function asBefore(text: string) {
  assert.deepEqual(splitReply(text), [{ kind: "text", text }], text);
}

const SMALL: Record<string, string> = {
  "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9",
  "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9", "ⁿ": "n"
};

/** Letters and digits only, raised and lowered ones as their plain selves, accents off ("ü" is drawn as u and ¨). */
function letters(text: string): string[] {
  return [...[...text].map((char) => SMALL[char] ?? char).join("").normalize("NFD")].filter((char) => /[\p{L}\p{N}]/u.test(char));
}

/**
 * The letters and digits of a formula's TeX that KaTeX did not draw. What is
 * drawn is the HTML without KaTeX's MathML copy for screen readers (which
 * repeats the TeX); what is asked for is the TeX without command and
 * environment names.
 */
function lostCharacters(piece: MathPiece): string[] {
  const drawn = piece.html
    .replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&");
  const have = new Map<string, number>();
  for (const char of letters(drawn)) have.set(char, (have.get(char) ?? 0) + 1);
  const asked = piece.tex.replace(/\\(?:begin|end)\{[^}]*\}(?:\{[^}]*\})?/g, " ").replace(/\\[A-Za-z]+|\\./g, " ");
  const lost: string[] = [];
  for (const char of letters(asked)) {
    const count = have.get(char) ?? 0;
    if (count === 0) lost.push(char);
    else have.set(char, count - 1);
  }
  return lost;
}

describe("dollar signs that are money stay text", () => {
  test("prices with the sign after the number, in all three languages", () => {
    for (const text of [
      "Цена: 120$. Скидка 20$.",
      "Книга стоит 5$, ручка 2$.",
      "Kitab 12$, dəftər isə 3$-dır.",
      "Qiyməti 4$-dır, endirimlə 3$ olur.",
      "Alma 2$-a, armud 3$-a satılır.",
      "The pen costs 5$, the book 12$.",
      "Prices: 3$, 5$ and 7$.",
      "Ticket: 5$ (adult), 2$ (child).",
      "5$ + 3$ = 8$",
      "It was 5$. Now it is 7$.",
      "Price 5$; tax 1$."
    ]) {
      asBefore(text);
    }
  });

  test("prices with the sign in front, even several to a line", () => {
    for (const text of [
      "It costs $5.",
      "It costs $5 and then $3 more.",
      "A pen costs $2 and a book costs $5, so together $2 + $5 = $7.",
      "$5+$3=$8",
      "From $5-$6 a day.",
      "Pens are $5/$6.",
      "Prices: $5, $6, $7.",
      "It costs \\$5, so 3 pens cost \\$15.",
      "It costs $ 5 or 5 $."
    ]) {
      asBefore(text);
    }
  });

  test("a price beside a formula leaves the formula alone", () => {
    assert.deepEqual(sources("Each ticket is $12, so 3 tickets cost $3 \\cdot 12 = 36$ dollars."), ["$3 \\cdot 12 = 36$"]);
    assert.deepEqual(sources("If one apple costs $x$ dollars and 5 apples cost $10, then $5x = 10$."), ["$x$", "$5x = 10$"]);
    assert.deepEqual(sources("A $20 book with a $15\\%$ discount costs $17."), ["$15\\%$"]);
    assert.deepEqual(sources("Kitab 12$-dır, deməli $x = 12$."), ["$x = 12$"]);
  });

  test("two prices that pair up as marks are prose, not a formula", () => {
    asBefore("It costs $5 but now 3$ more.");
    asBefore("It was $5 and you pay 3$.");
  });

  test("a price before a formula in brackets or quotes keeps its sign", () => {
    // The formula's opening sign follows a bracket, a quote or a slash, which no formula ends with.
    assert.deepEqual(sources("The pen costs $5 ($x$ in our equation), so $5x = 25$."), ["$x$", "$5x = 25$"]);
    assert.deepEqual(sources("Ручка стоит $5 ($x = 5$)."), ["$x = 5$"]);
    assert.deepEqual(sources("Qələm $5-dır («$x$»)."), ["$x$"]);
    assert.deepEqual(sources("A ticket is $5 [$x$], a pen $2 /$y$/."), ["$x$", "$y$"]);
    assert.deepEqual(sources('She paid $5, i.e. "$x$" or „$y$“.'), ["$x$", "$y$"]);
    assert.deepEqual(sources("Ticket: $12 ($t$), drink: $3 ($d$)"), ["$t$", "$d$"]);
  });

  test("a price before a formula in Markdown bold, italics or code, or after an equals sign, keeps its sign", () => {
    for (const text of [
      "The pen costs $5, so **$x$**.", "The pen costs $5 (**$x$** in our equation).", "Each pen costs $5, i.e. *$x$*.",
      "It costs $5, then __$x$__ follows.", "It costs $5 (`$x$`).", "It costs $5 (=$x$).", "It costs $5:**$x$**",
      "Цена $5 → **$x$**.", "Qiymət $5 (**$x$**)."
    ]) {
      assert.deepEqual(sources(text), ["$x$"], text);
    }
  });
});

describe("marks", () => {
  test("the four marks models write", () => {
    assert.deepEqual(
      formulas("So $x = 4$, \\(y = 2\\), and $$z = 1$$ and \\[w = 0\\].").map((piece) => [piece.tex, piece.display]),
      [["x = 4", false], ["y = 2", false], ["z = 1", true], ["w = 0", true]]
    );
  });

  test("the hunter's reply is typeset in full", () => {
    const reply =
      "Take 11 from both sides: $2x = 19 - 11 = 8$. Then divide by 2: $x = \\frac{8}{2} = 4$. Check: $2 \\cdot 4 + 11 = 19$, and $\\sqrt{16} = 4$.";
    assert.deepEqual(sources(reply), ["$2x = 19 - 11 = 8$", "$x = \\frac{8}{2} = 4$", "$2 \\cdot 4 + 11 = 19$", "$\\sqrt{16} = 4$"]);
  });

  test("an inline formula stays on one line; a display one may span lines but not a blank one", () => {
    asBefore("So $x =\n4$ here.");
    asBefore("So \\(x =\n4\\) here.");
    assert.deepEqual(sources("$$\nx = \\frac{1}{2}\n$$"), ["$$\nx = \\frac{1}{2}\n$$"]);
    assert.deepEqual(sources("\\[\nx = 2\n\\]"), ["\\[\nx = 2\n\\]"]);
    asBefore("$$x = 1\n\ny = 2$$");
    // Inside an environment too, where the rows may be on lines of their own.
    asBefore("$$\\begin{cases} a \\\\\n\n b \\end{cases}$$");
    // Windows line endings: one CRLF is one line break, two are a blank line.
    assert.deepEqual(sources("$$\r\nx = \\frac{1}{2}\r\n$$"), ["$$\r\nx = \\frac{1}{2}\r\n$$"]);
    asBefore("$$x = 1\r\n\r\ny = 2$$");
  });

  test("a dollar sign opens only before something and closes only after something", () => {
    asBefore("A $ x$ here.");
    asBefore("A $x $ here.");
    asBefore("$$$$ and $$ $$");
  });

  test("only the very next sign closes a formula", () => {
    // "$5, so $x" never pairs across the second sign.
    assert.deepEqual(sources("It costs $5, so $x = 5$."), ["$x = 5$"]);
    asBefore("$x$$y$");
  });

  test("a closing sign before a digit is the start of a price", () => {
    asBefore("Between $5 and 6$7 or so.");
    // "$5,$" never pairs, so the formula after it keeps its first sign.
    assert.deepEqual(sources("It costs $5,$3x = 9$ in all."), ["$3x = 9$"]);
  });

  test("a sign straight after a digit is a price unless TeX follows it", () => {
    // "5$-a" is a price with a suffix; the sign after the "a" opens the formula.
    assert.deepEqual(sources("5$-a$x = 2$"), ["$x = 2$"]);
  });

  test("a backslash makes a sign itself, never a mark", () => {
    asBefore("Here \\$x\\$ and \\\\( are not marks.");
    assert.deepEqual(sources("Here $\\$5 + \\$3 = \\$8$."), ["$\\$5 + \\$3 = \\$8$"]);
  });

  test("maths written against a number opens only when TeX follows the sign", () => {
    assert.deepEqual(sources("Each angle is 60$^{\\circ}$."), ["$^{\\circ}$"]);
    assert.deepEqual(sources("The answer is 2$\\frac{1}{2}$ hours."), ["$\\frac{1}{2}$"]);
    assert.deepEqual(sources("x = 3$\\sqrt{2}$"), ["$\\sqrt{2}$"]);
    asBefore("Cost: 5$x$.");
    asBefore("Total 5$$x$$");
  });

  test("a suffix or punctuation after a formula stays prose", () => {
    assert.deepEqual(splitReply("Cavab: $x = 4$-dür."), [
      { kind: "text", text: "Cavab: " },
      ...formulas("$x = 4$"),
      { kind: "text", text: "-dür." }
    ]);
  });
});

describe("fails closed: a formula KaTeX cannot set with certainty stays as written", () => {
  const typeset = (text: string) => formulas(text).length === 1;

  test("KaTeX errors", () => {
    for (const text of ["$\\frac{1}{2$", "$\\foo{x}$", "$x^2^3$", "$\\frac{1}{\\constructor}$", "$x^{\\toString}$", "$\\(x\\)$"]) {
      assert.equal(typeset(text), false, text);
    }
  });

  test("strict mode: words of another script, unknown symbols and comments inside the maths", () => {
    for (const text of [
      "$x = 2 или$", "$ədəd = 5$", "$5 см$", "$√16 = 4$", "$x – 1$", "$50%$", "$$x = 5 % the answer\n$$",
      // A % before a line break would drop the rest of its line without a word: "50%" would read 50.
      "$$x = 50%\n$$", "$$\nP = 50%\n$$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
  });

  test("a sign TeX would set as a space where the reply means something else", () => {
    for (const text of [
      "$\\triangle ABC ~ \\triangle DEF$", "$x ~ 3.14$", "$a ~b$", "$a~ b$",
      // What JSON makes of \tg, \frac and \beta written with one backslash: a tab, form feed or backspace.
      "$y = \tg x$", "$x = \tg 45^\\circ = 1$", "$\frac{1}{2}$", "$\beta = 30^\\circ$"
    ]) {
      assert.equal(typeset(text), false, JSON.stringify(text));
    }
    // Written tight, ~ is TeX's unbreakable space.
    for (const text of [
      "$\\triangle ABC \\sim \\triangle DEF$", "$x \\approx 3.14$", "$5\\,\\text{cm}$", "$y = \\tg x$", "$5~\\text{cm}$",
      "$\\angle A~=~60^\\circ$"
    ]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("words inside \\text{} are fine, in any of the three languages", () => {
    for (const text of [
      "$x = 5 \\text{ см}$",
      "$P = \\frac{\\text{əlverişli hallar}}{\\text{bütün hallar}} = \\frac{3}{10}$",
      "$x = 2 \\text{ and } y = 3$",
      "$\\text{Ответ: } x = 2$"
    ]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("links, pictures and HTML are refused, never run", () => {
    for (const text of ["$\\href{javascript:alert(1)}{x}$", "$\\url{http://example.com}$", "$\\includegraphics{a.png}$", "$\\htmlClass{x}{y}$"]) {
      assert.equal(typeset(text), false, text);
    }
    const [piece] = formulas("$\\text{<b>x</b>}$");
    assert.ok(piece && !piece.html.includes("<b>") && piece.html.includes("&lt;b&gt;"));
  });

  test("only the commands a Grade 9 explanation needs: none that hides, recolours, moves, mirrors, drops or redefines", () => {
    for (const text of [
      "$\\color{white}{5}$",
      "$\\textcolor{black}{5}$",
      "$x = \\grayA{5}$",
      "$\\red{5}$",
      "$\\phantom{5}x$",
      "$\\rlap{5}x$",
      "$\\kern-1em x$",
      "$x = 5\\!0$",
      "$15\\tmspace-{36mu}{2em}0$",
      "$x = \\reflectbox{12}$",
      "$x = 5\\message{0}$",
      "$\\@firstoftwo{1}{2}$",
      "$\\html@mathml{5}{7}$",
      "$\\@char{50}$",
      "$\\Huge x$",
      "$\\scriptscriptstyle x$",
      "$\\def\\frac#1#2{#2}\\frac{1}{2}$",
      "$\\mathchoice{a}{b}{c}{d}$",
      "$\\verb|1,5|$",
      "$\\genfrac{}{}{100em}{}{1}{2}$",
      "$$\\begin{CD} A @>>> B \\end{CD}$$",
      "$$\\begin{aligned} x &= 1 \\\\[-3em] y &= 2 \\end{aligned}$$",
      // KaTeX builds as many columns as alignedat asks for: this would stop the page.
      "$\\begin{alignedat}{999999999}a&b\\end{alignedat}$",
      "$$\\begin{alignat}{2}a&b\\end{alignat}$$",
      // KaTeX's copy of \vdots for screen readers has a background.
      "$\\vdots$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
  });

  test("a script, root or fraction that would take only part of the number written for it", () => {
    for (const text of [
      "$2^10 = 1024$", "$a_10 = a_1 + 9d = 29$", "$S_12$", "$10^-3$", "$5^-2 = \\frac{1}{25}$", "$x^0.5$", "$25^0,5 = 5$",
      "$\\sqrt16 = 4$", "$\\sqrt[3]27 = 3$", "$\\sqrt-1$", "$\\frac123$", "$\\frac{12}34$",
      // Brackets where braces were meant: only the bracket is raised, lowered or put under the root.
      "$x^(-1) = \\frac{1}{x}$", "$2^(-3) = \\frac{1}{8}$", "$a_(n)$", "$a_[n]$", "$\\sqrt(16) = 4$", "$\\sqrt[3](8) = 2$",
      "$\\sqrt|x|$", "$\\frac(1)(2)$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
    // Braces, a space or a single character say what was meant.
    for (const text of [
      "$2^{10} = 1024$", "$a_{10}$", "$10^{-3}$", "$H^+$", "$\\sqrt{16} = 4$", "$\\frac12$", "$\\frac1{10}$", "$x^2y$",
      "$\\log_3 81 = 4$", "$\\cos^2 45^\\circ = \\frac{1}{2}$", "$\\lim_{x \\to 0^+} f(x)$", "$x^{-1}$", "$(x+1)^2$",
      "$\\sqrt[3]{8} = 2$", "$\\left(\\frac{1}{2}\\right)^2$", "$|x|^2$"
    ]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("a formula that reads like prose: TeX would drop its spaces", () => {
    for (const text of [
      "$x = 2 and y = 3$", "$5 but 3$", "$5 cm$", "$v = \\frac{120 km}{2 h} = 60$", "$sin x$", "$5\\,cm$", "$5. Equation:$",
      "$\\alpha and \\beta$", "$\\sin and \\cos$", "$x = cm 5$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
    // Single letters side by side are a product either way.
    for (const text of [
      "$m v^2$", "$s = \\frac{1}{2} g t^2$", "$S = \\frac{1}{2} ab \\sin C$", "$y = kx + b$", "$ax^2 + bx + c = 0$", "$S = 2\\pi rh$",
      "$\\sin 2x = 2\\sin x\\cos x$", "$Q = cm\\Delta t$"
    ]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("a word in \\text{} that touches the maths beside it, which TeX would run together", () => {
    for (const text of [
      "$x = 2 \\text{or} x = 3$", "$x = 2 \\text{и} y = 3$", "$x = 2 \\text{və} y = 3$", "$x \\in A \\text{or} B$",
      "$f(x) = x^2 \\text{for} x > 0$", "$\\alpha\\text{or}\\beta$", "$\\alpha\\text{or} = 1$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
    // A space inside the braces, or a unit straight after a number.
    for (const text of [
      "$x = 2 \\text{ or } x = 3$", "$a \\text{ и } b$", "$5\\text{cm}$", "$m = 5\\,\\text{kg}$", "$2\\text{H}_2\\text{O}$",
      "$5\\text{ m} \\cdot 3\\text{ m} = 15\\text{ m}^2$", "$\\text{m}/\\text{s}$"
    ]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("a line break outside an environment, which KaTeX would set as one line", () => {
    for (const text of [
      "$$x = \\frac{1}{2}\ny = 3$$", "$$x = \\frac{1}{2}\ry = 3$$", "$$x + y = 5 \\\\ x - y = 1$$", "$x \\newline y$",
      "\\[S = \\frac{1}{2}\nh = 3\\]", "$$\\begin{aligned}x &= 1\\end{aligned}\\begin{aligned}y &= 2\\end{aligned}$$"
    ]) {
      assert.equal(typeset(text), false, text);
    }
    asBefore("So $x =\r4$ here.");
    for (const text of ["$$\n\\begin{cases} x + y = 5 \\\\ x - y = 1 \\end{cases}\n$$", "$$\nx = 2\n$$"]) {
      assert.equal(typeset(text), true, text);
    }
  });

  test("a refused formula stays inside the prose around it, as written", () => {
    assert.deepEqual(splitReply("So $x = 2 and y = 3$ and $z = 1$."), [
      { kind: "text", text: "So $x = 2 and y = 3$ and " },
      ...formulas("$z = 1$"),
      { kind: "text", text: "." }
    ]);
  });
});

describe("what KaTeX is given", () => {
  test("exactly what was written; only a comma between digits is set tight, as MathText sets the bank's maths", () => {
    // TeX puts a thin space after a comma in maths, as after a comma in a list.
    const spaceAfterComma = /<span class="mpunct">,<\/span><span class="mspace" style="margin-right:0\.1667em;"><\/span>/;
    const [decimal] = formulas("$x = 2,5$");
    assert.equal(decimal.tex, "x = 2,5");
    assert.ok(!spaceAfterComma.test(decimal.html), "2,5 is one number");
    const [list] = formulas("$x = 1, 2$");
    assert.ok(spaceAfterComma.test(list.html), "1, 2 is a list");
  });

  test("formulas side by side are typeset apart, so they never merge", () => {
    assert.deepEqual(sources("So $x = 2$ $y = 3$."), ["$x = 2$", "$y = 3$"]);
    assert.deepEqual(sources("$$2$$ $$\\frac{1}{2}$$"), ["$$2$$", "$$\\frac{1}{2}$$"]);
  });

  test("an inline formula written against a digit or another formula stays as written", () => {
    for (const text of ["Roots: \\(2\\)\\(3\\)", "\\(x = 2\\)3 more", "12\\(3\\)", "$x$\\(y\\)"]) asBefore(text);
    // TeX straight after a number is meant to join it, as with $.
    assert.deepEqual(sources("Each angle is 60\\(^\\circ\\)."), ["\\(^\\circ\\)"]);
    // A formula on a line of its own runs into nothing.
    assert.deepEqual(sources("\\(x\\)\\[y = 2\\]"), ["\\(x\\)", "\\[y = 2\\]"]);
  });
});

describe("common Grade 9 formulas are typeset", () => {
  test("maths, physics and chemistry, with words in all three languages", () => {
    for (const text of [
      "$V = \\pi r^2 h$", "$\\sin^2 x + \\cos^2 x = 1$", "$\\tg \\alpha = 1$", "$\\ctg 45^\\circ = 1$", "$x_{1,2} = \\frac{-b \\pm \\sqrt{D}}{2a}$",
      "$\\Delta = b^2 - 4ac$", "$a_n = a_1 + (n-1)d$", "$b_n = b_1 q^{n-1}$", "$\\sqrt[3]{27} = 3$", "$2\\frac{1}{2}$", "$x^{\\frac{1}{2}}$",
      "$\\angle ABC = 90^\\circ$", "$α = 30^\\circ$", "$\\triangle ABC \\sim \\triangle DEF$", "$\\overline{AB} \\parallel \\overline{CD}$", "$\\vec{F} = m\\vec{a}$",
      "$x \\in \\mathbb{R}$", "$A \\cap B = \\varnothing$", "$\\left| x - 2 \\right| < 3$", "$\\boxed{x = 4}$", "$\\pi \\approx 3{,}14$",
      "$a \\leqslant b$", "$15\\%$", "$\\binom{5}{2} = 10$", "$\\rho = \\frac{m}{V}$", "$R = 5\\,\\Omega$", "$3 \\cdot 10^8 \\text{ m/s}$",
      "$\\mathrm{CO}_2$", "$\\operatorname{tg} x$", "$x = 5 \\text{ см}$", "$S = 12\\text{ sm}^2$",
      "$$\\begin{cases} x + y = 5 \\\\ x - y = 1 \\end{cases}$$", "$\\begin{aligned} 2x &= 8 \\\\ x &= 4 \\end{aligned}$"
    ]) {
      assert.equal(formulas(text).length, 1, text);
    }
  });
});

describe("paragraphs", () => {
  /** The page before this change: one paragraph per line, blank lines dropped. */
  const before = (text: string) => text.split(/\n+/).filter((line) => line.trim().length > 0);

  test("a reply with no formula is laid out exactly as before", () => {
    for (const text of [
      "One line.",
      "First line.\nSecond line, 3/4 of x².\n\n\nThird.",
      "\n  \nCosts 5$.\n",
      "Here \\frac{1}{2} stays as written.\r\nNext line."
    ]) {
      assert.deepEqual(replyParagraphs(text), before(text).map((line) => [{ kind: "text", text: line }]), text);
    }
  });

  test("a formula stays in the paragraph it was written in", () => {
    const paragraphs = replyParagraphs("Step 1: $x = 2$.\nStep 2: $y = 3$.");
    assert.deepEqual(
      paragraphs.map((pieces) => pieces.map((piece) => (piece.kind === "math" ? piece.source : piece.text))),
      [["Step 1: ", "$x = 2$", "."], ["Step 2: ", "$y = 3$", "."]]
    );
  });

  test("a display formula over several lines stays one formula", () => {
    const paragraphs = replyParagraphs("The roots are\n$$\nx = \\frac{-b \\pm \\sqrt{D}}{2a}\n$$\nwhere D = b² − 4ac.");
    assert.equal(paragraphs.length, 3);
    assert.deepEqual(paragraphs[1].map((piece) => piece.kind), ["math"]);
    assert.deepEqual(paragraphs[2], [{ kind: "text", text: "where D = b² − 4ac." }]);
  });
});

describe("Markdown marks (R1222-Nihad-01)", () => {
  const cleaned = (text: string) => replyParagraphs(text).map((pieces) => rebuilt(withoutMarkdown(pieces)));

  test("bold marks go, round words, maths and formulas", () => {
    for (const [text, plain] of [
      ["So **x = 4**.", "So x = 4."],
      ["**Step 1:** Take 6. The answer is **4**, not 2.", "Step 1: Take 6. The answer is 4, not 2."],
      ["Cavab: **10**-dur.", "Cavab: 10-dur."],
      ["**So $x = 4$ and $y = 1$.**", "So $x = 4$ and $y = 1$."],
      ["It costs **$5** and **$6**.", "It costs $5 and $6."],
      ["**2**3 = 8**", "2**3 = 8"]
    ]) {
      assert.deepEqual(cleaned(text), [plain]);
    }
    const [pieces] = replyParagraphs("**$x = 4$**").map(withoutMarkdown);
    assert.deepEqual(pieces.map((piece) => piece.kind), ["math"]);
  });

  test("a heading's # and the lines round code go", () => {
    assert.deepEqual(cleaned("### **Step 1**\n```\n2x = 8\n```\nDone"), ["Step 1", "", "2x = 8", "", "Done"]);
  });

  test("a power, a times sign and marks that are no pair stay as written", () => {
    for (const text of [
      "2**3 = 8",
      "5 * 4 = 20",
      "x**2 + y**2 = 25",
      "(a+b)**2 - (a-b)**2",
      "$x$**2 + $y$**2",
      "3 ** 2 ** 1",
      "**\\(x = 2\\)**3",
      "**Note: 4",
      "#1 is right"
    ]) {
      assert.deepEqual(cleaned(text), [text]);
    }
  });
});

describe("the earlier reviews' probe rows", () => {
  for (const [id, reply, expected] of PROBE_ROWS) {
    test(id, () => {
      const pieces = splitReply(reply);
      // Every character of the reply is kept, in order.
      assert.equal(rebuilt(pieces), reply);
      // The formulas typeset are exactly the expected ones; the rest is prose, shown as before.
      assert.deepEqual(sources(reply), expected);
      // KaTeX drew every letter and digit of each formula.
      for (const piece of formulas(reply)) assert.deepEqual(lostCharacters(piece), [], piece.source);
      // Laid out in paragraphs, nothing but line breaks and blank lines is dropped.
      const laidOut = replyParagraphs(reply)
        .flat()
        .map((piece) => (piece.kind === "math" ? piece.source : piece.text))
        .join("");
      assert.equal(laidOut.replace(/\s+/g, ""), reply.replace(/\s+/g, ""));
    });
  }
});

describe("random replies made of the same parts", () => {
  test("never lose a character, and every formula KaTeX sets draws all of its letters and digits", () => {
    const parts = [
      "$x = \\frac{8}{2} = 4$", "$2 \\cdot 4$", "$\\sqrt{16}$", "$$y = 3$$", "\\(a^2\\)", "\\[b_1\\]", "60$^{\\circ}$",
      "$5", "5$", "$5,", "3$-dır", "\\$", "$", "$$", "\\", "\\(", "\\]", "{", "}",
      " ", " ", " ", "\n", "\n\n", ".", ",", ":", "-", "÷", "=", "x", "and", "hallar", "цена", "12", "2,5", "\\frac{1}{2}", "\\text{ m}",
      "(", '"', "«", "/", "\r", "^10", "\\text{or}", "\\alpha"
    ];
    let seed = 20261214;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 1500; round += 1) {
      let text = "";
      const length = 1 + Math.floor(next() * 12);
      for (let index = 0; index < length; index += 1) text += parts[Math.floor(next() * parts.length)];
      const pieces = splitReply(text);
      assert.equal(rebuilt(pieces), text);
      for (const piece of pieces) {
        if (piece.kind === "math") assert.deepEqual(lostCharacters(piece), [], `${piece.source} in ${JSON.stringify(text)}`);
      }
      const laidOut = replyParagraphs(text)
        .flat()
        .map((piece) => (piece.kind === "math" ? piece.source : piece.text))
        .join("");
      assert.equal(laidOut.replace(/\s+/g, ""), text.replace(/\s+/g, ""), JSON.stringify(text));
    }
  });
});

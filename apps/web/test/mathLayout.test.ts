import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { createElement, Fragment, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { plainMaths, type MathNode } from "../src/components/copyMaths";
import { splitReply, withoutMarkdown, replyParagraphs } from "../src/components/replyMath";

/**
 * What a reader is given: fractions and roots that hold the whole number, lines
 * and gaps that stay, words that stay words. Formulas are read with the same
 * code that copies them (copyMaths.ts). Run with `npm --workspace apps/web run test`.
 */

// The styles, and the services beside the AI's text, which only a page with its API can load.
const unneeded: [RegExp, string][] = [
  [/\.css$/, ""],
  [/services\/apiClient\.ts$/, "export class ApiError extends Error {}"],
  [/services\/testsApi\.ts$/, "export const explainQuestion = undefined;"],
  [/lib\/examSession\.ts$/, "export const askingNow = undefined, loadExplained = undefined, saveExplained = undefined;"]
];
registerHooks({
  load: (url, context, nextLoad) => {
    const source = unneeded.find(([file]) => file.test(url))?.[1];
    return source === undefined ? nextLoad(url, context) : { format: "module", source, shortCircuit: true };
  }
});
const { MathText } = await import("../src/components/MathText");
// Not by its types, which would bring those services in again.
const { WrittenFeedback } = (await import("../src/features/studentTests/AskAi" as string)) as {
  WrittenFeedback: (props: { text: string; subjectId?: string }) => ReactElement;
};
const { PromptText, splitPrompt } = await import("../src/components/PromptText");

const unescaped = (text: string) =>
  text.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** KaTeX's MathML as nodes. */
function mathNodes(xml: string): MathNode {
  const root = { nodeName: "root", childNodes: [] as MathNode[] };
  const open = [root];
  for (const [, end, name, own, text] of xml.matchAll(/<(\/?)([a-z]+)[^>]*?(\/?)>|([^<]+)/g)) {
    const inside = open[open.length - 1].childNodes;
    if (text !== undefined) inside.push({ nodeName: "#text", nodeValue: unescaped(text), childNodes: [] });
    else if (end) open.pop();
    else {
      const node = { nodeName: name, childNodes: [] as MathNode[] };
      inside.push(node);
      if (!own) open.push(node);
    }
  }
  return root;
}

/** A page's HTML as read, each formula between ⟦ and ⟧. */
function read(html: string): string {
  let out = "";
  let at = 0;
  for (const formula of html.matchAll(/<span class="math-inline">/g)) {
    out += html.slice(at, formula.index);
    const maths = html.slice(html.indexOf("<math", formula.index), html.indexOf("</math>", formula.index) + 7);
    out += `⟦${plainMaths(mathNodes(maths)).trim()}⟧`;
    let depth = 0;
    const tags = /<(\/?)span[^>]*>/g;
    tags.lastIndex = formula.index;
    do depth += tags.exec(html)![1] ? -1 : 1;
    while (depth > 0);
    at = tags.lastIndex;
  }
  return unescaped((out + html.slice(at)).replace(/<\/(?:p|li)>/g, "\n").replace(/<[^>]+>/g, ""));
}
const drawn = (text: string, subjectId = "math") => read(renderToStaticMarkup(createElement(MathText, { text, subjectId })));
const same = (rows: [text: string, drawn: string][], subjectId?: string) => {
  for (const [text, expected] of rows) assert.equal(drawn(text, subjectId), expected, text);
};

describe("lines and gaps", () => {
  test("each equation keeps its own line", () => {
    same([
      ["Solve:\nx−2y=−3\n4x+3y=−12", "Solve:\n⟦x − 2y = −3⟧\n⟦4x + 3y = −12⟧"],
      ["2x + 6 = 14\n2x = 8\nx = 4", "⟦2x + 6 = 14⟧\n⟦2x = 8⟧\n⟦x = 4⟧"],
      ["x = 2\n1/3", "⟦x = 2⟧\n⟦1/3⟧"]
    ]);
  });

  test("numbers and equations with a space between them stay apart", () => {
    same([
      ["The marks are 3 5 7 9. What is 50% of their sum?", "The marks are ⟦3⟧ ⟦5⟧ ⟦7⟧ ⟦9.⟧ What is ⟦50%⟧ of their sum?"],
      ["4 −2 7 −5 0", "⟦4⟧ ⟦−2⟧ ⟦7⟧ ⟦−5⟧ ⟦0⟧"],
      ["2 3", "2 3"],
      ["x = 3 y = 5", "⟦x = 3⟧ ⟦y = 5⟧"],
      ["In 2026 1/3 of them", "In ⟦2026⟧ ⟦1/3⟧ of them"],
      ["2 1/3", "⟦2 1/3⟧"],
      ["1 000 + 2 000", "⟦1 000 + 2 000⟧"],
      ["3x -5 = 10", "⟦3x − 5 = 10⟧"]
    ]);
    assert.match(drawn("2 m 30 cm = 230 cm"), /m⟧ ⟦30/);
  });

  test("no number of the question bank grows, shrinks or loses its line", () => {
    const bank = readFileSync(new URL("../../../supabase/seeds/all-questions.sql", import.meta.url), "utf8");
    const texts = [...bank.matchAll(/'((?:[^']|'')*)'/g)].map(([, text]) => text.replace(/''/g, "'"));
    const small = (text: string) => text.normalize("NFKC").replace(/−/g, "-");
    const numbers = (text: string) => small(text.replace(/[⟦⟧]/g, "").replace(/([½⅓⅔¼¾])/g, " $1 ").replace(/([²³⁴₀-₉]+)/g, " $1 ")).replace(/⁄/g, "/").match(/\d+|\n/g) ?? [];
    let seen = 0;
    for (const text of texts) {
      // JSON holds the options and translations, a line break in it as two characters.
      if (!/\d/.test(text) || /^\s*[[{]"?/.test(text)) continue;
      seen += 1;
      assert.deepEqual(numbers(drawn(text)), numbers(text), text);
    }
    assert.ok(seen > 40, `only ${seen} texts were read`);
  });
});

describe("a fraction or a root holds the whole of what was typed", () => {
  test("a number with gaps, a power, an index, a function", () => {
    same([
      ["36 000/60", "⟦(36 000)/60⟧"],
      ["7/36 000", "⟦7/(36 000)⟧"],
      ["3 125/1000", "⟦3 125/1000⟧"],
      ["√1 600 + √(−3)²", "⟦√(1 600) + √(−3)²⟧"],
      ["4/(x+1)²", "⟦4/(x + 1)²⟧"],
      ["(a+b)²/4", "⟦(a + b)²/4⟧"],
      ["f(3)/2", "⟦f(3)/2⟧"],
      ["1/x₁ + 1/x₂", "⟦1/x₁ + 1/x₂⟧"],
      ["x(x+1)/2", "x⟦(x + 1)/2⟧"],
      ["1/2(a+b)h", "⟦1/2(a + b) h⟧"],
      ["12 1/2%", "⟦12 1/2%⟧"],
      ["|x/2|", "|⟦x/2⟧|"]
    ]);
  });

  test("beside a sign that cannot be drawn, or read two ways, the slash stays as typed", () => {
    for (const text of ["5!/3!", "6/3!", "x^2/7", "7/x^2", "7/x_1", "2^(n+1)/7", "$5/7", "0,(3)/7", "1/2ah", "180/60°", "1/", "√x^2"]) {
      assert.doesNotMatch(renderToStaticMarkup(createElement(MathText, { text, subjectId: "math" })), /class="mfrac"|sqrt/, text);
      assert.equal(drawn(text).replace(/[⟦⟧\s]/g, ""), text, text);
    }
  });

  test("a small number before a root says which root it is, when nothing touches it", () => {
    same([
      ["5 ³√8", "⟦5∛8⟧"],
      ["2³\n³√64\n√16", "⟦2³⟧\n⟦∛64⟧\n⟦√16⟧"],
      ["a²√3/4", "⟦a²√3/4⟧"]
    ]);
  });

  test("signs that are a fraction, powers with a minus and indexes are one formula", () => {
    same([
      ["(12¾ × 2 − 27) ÷ (−¾)²", "⟦(12 3/4 × 2 − 27) ÷ (−3/4)²⟧"],
      ["−5⅓", "⟦−5 1/3⟧"],
      ["2⁻³ · 4² + 10⁻¹", "⟦2⁻³ · 4² + 10⁻¹⟧"],
      ["x₁² + x₂² = 5", "⟦x₁² + x₂² = 5⟧"],
      ["aₙ₊₁ = 3", "⟦aₙ₊₁ = 3⟧"]
    ]);
  });
});

describe("words and options", () => {
  test("a language test has no fractions, and its words with numbers stay words", () => {
    for (const text of ["Write T/F next to each", "w/o sugar on 25/12, open 24/7", "MP3 at 5pm", "CO₂ and H₂O", "½ cup", "the 9th, 21st"]) {
      assert.equal(drawn(text, "english"), text);
    }
    assert.equal(drawn("Find the 4th term."), "Find the 4th term.");
    assert.equal(drawn("2nd + 3"), "⟦2nd + 3⟧");
  });

  test("options of one question are set alike", () => {
    same([
      ["(0; 3)", "(⟦0;⟧ ⟦3)⟧"],
      ["(−3; 0)", "(⟦−3;⟧ ⟦0)⟧"],
      ["a > c > b", "⟦a > c > b⟧"],
      ["30, 60, 90", "30, 60, 90"]
    ]);
  });

  test("the punctuation behind a formula stands in it, so a line cannot break between them", () => {
    assert.equal(drawn("If 2x + y = 5, find x."), "If ⟦2x + y = 5,⟧ find x.");
    const [line] = replyParagraphs("So $x = 4$, and $y$.").map(withoutMarkdown);
    assert.deepEqual(line.map((piece) => (piece.kind === "math" ? piece.source : piece.text)), ["So ", "$x = 4$,", " and ", "$y$."]);
  });

  test("so does a closing bracket, in the letters of the text that has its opening one", () => {
    same([
      ["(where x/3 > 1).", "(where ⟦x/3 > 1).⟧"],
      ["It is even (see [the rule 2x + 1]), so stop", "It is even (see [the rule ⟦2x + 1]),⟧ so stop"],
      ["(if x = 3.) Next", "(if ⟦x = 3.)⟧ Next"],
      ["(if x = 3 holds), y = 2", "(if ⟦x = 3⟧ holds), ⟦y = 2⟧"]
    ]);
    const behind = (html: string) => [...html.matchAll(/class="[^"]*math-behind[^"]*"[^>]*>(?:<[^>]+>)*([^<]*)/g)].map(([, signs]) => signs);
    assert.deepEqual(behind(renderToStaticMarkup(createElement(MathText, { text: "(where x/3 > 1).", subjectId: "math" }))), [")."]);

    const reply = (text: string) =>
      replyParagraphs(text).map(withoutMarkdown)[0].map((piece) => (piece.kind === "math" ? [piece.source, ...behind(piece.html)] : piece.text));
    assert.deepEqual(reply("So (when $x = 4$), stop."), ["So (when ", ["$x = 4$),", "),"], " stop."]);
    assert.deepEqual(reply("(\\(x = 4\\))nin"), ["(", ["\\(x = 4\\))", ")"], "nin"]);
    // A reply cannot use the class, or any other HTML, itself.
    assert.deepEqual(splitReply("$\\htmlClass{math-behind}{x}$").map((piece) => piece.kind), ["text"]);
  });
});

describe("a question's statements", () => {
  test("a time, a price or a decimal is no statement number", () => {
    assert.deepEqual(splitPrompt("When?\n9.00 Breakfast\n10.30 Museum").statements, []);
    assert.deepEqual(splitPrompt("Find.\n2.5 + 1.5\n1.5 + 2.25").statements, []);
    assert.equal(splitPrompt("Which?\n1)5 is prime\n2. 6 is even").statements.length, 2);
  });

  test("two groups keep their own headings", () => {
    const prompt = "Match.\nGroup A:\n1) cat\n2) dog\nGroup B:\n1) meow\n2) bark";
    const part = (name: "lead" | "statements") => createElement(PromptText, { prompt, part: name, subjectId: "english" });
    const html = renderToStaticMarkup(createElement(Fragment, null, createElement("p", null, part("lead")), part("statements")));
    assert.equal(read(html), "Match.\nGroup A:\n1cat\n2dog\nGroup B:\n1meow\n2bark\n");
  });
});

describe("the AI's comment on a written answer", () => {
  const comment = (text: string, subjectId?: string) => read(renderToStaticMarkup(createElement(WrittenFeedback, { text, subjectId })));

  test("is drawn in maths, and stays as written in a language test", () => {
    assert.equal(comment("Right: $x = \\frac{8}{2}$. **Next time** show x² too.", "math"), "Right: ⟦x = 8/2.⟧ Next time show ⟦x²⟧ too.\n");
    for (const subject of ["english", "russian", undefined]) assert.equal(comment("You used 3/5 linking words.", subject), "You used 3/5 linking words.");
  });
});

describe("AI replies", () => {
  const cleaned = (text: string) => replyParagraphs(text).map((pieces) => withoutMarkdown(pieces).map((piece) => (piece.kind === "math" ? piece.source : piece.text)).join(""));

  test("italic marks go, and times signs stay", () => {
    assert.deepEqual(cleaned("You wrote *5*, but the answer is *4*."), ["You wrote 5, but the answer is 4."]);
    assert.deepEqual(cleaned("You chose *live*."), ["You chose live."]);
    for (const text of ["(a+b)*(c)*(d)", "5*3*2", "5 * 3 * 2", "2 *3* 4", "$x$*2*$y$"]) assert.deepEqual(cleaned(text), [text]);
  });

  test("a tick and a crossed-out number are drawn", () => {
    for (const text of ["$4 = 4 \\checkmark$", "$\\frac{\\cancel{6}}{\\bcancel{3}} = \\xcancel{2}$"]) {
      assert.deepEqual(splitReply(text).map((piece) => piece.kind), ["math"], text);
    }
  });
});

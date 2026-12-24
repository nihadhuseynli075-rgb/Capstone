import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Which hyphens in a text are a minus (R1222-Nihad-02): "50-nin 20%-i neçədir?"
 * was set as 50 minus nin. Run with `npm --workspace apps/web run test`.
 */

// MathText imports KaTeX's stylesheet, and AskAi the services that read
// import.meta.env. Vite takes both in and Node cannot. The type check of the
// tests knows only Node too, so "as string" keeps it from following AskAi.
registerHooks({
  load: (url, context, nextLoad) => {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    const loaded = nextLoad(url, context);
    if (!/\/apps\/web\/src\/(lib|services)\//.test(url)) return loaded;
    return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
  }
});
const { MathText } = await import("../src/components/MathText");
const { AskAiReply } = await import("../src/features/studentTests/AskAi" as string);

type Place = { subjectId?: string; afterFormula?: boolean };

/** What a reader sees, KaTeX's copy for screen readers left out. A typeset minus is "−"; a hyphen stays "-". */
const seen = (html: string) =>
  html.replace(/<span class="katex-mathml">[\s\S]*?<\/math><\/span>/g, "").replace(/<[^>]+>/g, "");
const shown = (text: string, place: Place = {}) => seen(renderToStaticMarkup(createElement(MathText, { text, ...place })));
/** The lines of an AI answer as the results page shows them. */
const answer = (text: string) =>
  renderToStaticMarkup(createElement(AskAiReply, { text, subjectId: "math" })).split("</p>").slice(0, -1).map(seen).map(tight);

/** Spaces out, since KaTeX draws its own as gaps, and powers and degrees as KaTeX draws them. */
const tight = (text: string) => text.replace(/\s/g, "").replace(/²/g, "2").replace(/°/g, "∘");

const staysAsTyped = (text: string, place?: Place) => assert.equal(tight(shown(text, place)), tight(text));
const isMaths = (text: string, place?: Place) =>
  assert.equal(tight(shown(text, place)), tight(text).replace(/-/g, "−"));

describe("a hyphen after a number", () => {
  test("joins an Azerbaijani ending to it, and the spaces between the words stay", () => {
    assert.equal(shown("50-nin 20%-i neçədir?"), "50-nin 20%-i neçədir?");
    for (const text of [
      "1-dən 10-a qədər natural ədədlərin cəmini tapın.",
      "Sonra 8-i 2-yə bölürük: 2x = 8.",
      "Silsilənin 5-ci həddi 14, fərqi 3-dür. 1-ci həddi tapın.",
      "Düzbucaqlının sahəsi 20 sm²-dir, eni 4 sm-dir.",
      "Ədədin 25%-ini tapın.",
      "12 almadan 2-sini yedi, 10-u qaldı.",
      "Bucaq 90°-dir, (a + 1)-in qiyməti 9-dan böyükdür.",
      "9-A sinfində 28 şagird var.",
      "50-nin 20%-i = 10",
      "7-nci və 9-ncu hədlər, |x|-in ən kiçik qiyməti, 5!-in qiyməti",
      "Hər uşağa 10-ar alma verildi. 4 uşağa cəmi neçə alma verildi?",
      "40-ar",
      "Cəmi 10-ca alması, 6-ca manatı var. x = 9-sa, cavab 10-du, yoxsa 5-di? Kökü 5-mi, 10-mu? Cəm 5-siz neçədir?",
      "1 000 000-a qədər ədədlər (onda 10-a baxaq)",
      "Sonra 10-a vurun."
    ]) {
      staysAsTyped(text);
    }
  });

  test("joins a Russian or English word to it", () => {
    for (const text of ["ко 2-му склонению", "5-й член равен 14", "a 3-digit number", "the 5-th term is 14", "a 10-km race"]) {
      staysAsTyped(text);
    }
  });

  test("joins the letters of a matching answer, on its own or in a sentence", () => {
    for (const text of ["1-b, 2-c, 3-a", "1-c,e; 2-a,b,d", "1-B; 2-C; 3-A", "The answer is 1-b, 2-c, 3-a."]) {
      staysAsTyped(text);
    }
    // One pair by itself, or with spaces, is a label only in a language test.
    for (const text of ["So 1-b: brave means bold.", "1 - c, 2 - a, 3 - b", "A-1, B-2, C-3", "1-3/2-1", "1 - 3/2 - 1"]) {
      staysAsTyped(text, { subjectId: "english" });
    }
    isMaths("It is -5 °C", { subjectId: "english" });
    isMaths("3-a", { subjectId: "math" });
    isMaths("1 - c", { subjectId: "math" });
  });

  test("is a minus before a variable, in any language", () => {
    for (const text of [
      "10-a = 3",
      "x-3",
      "5-2x",
      "14-6 = 8",
      "3-a",
      "7-a+b",
      "12-sin x",
      "Find 10-a when a = 3.",
      "10-a = 3 tənliyini həll edin",
      "(10-a)(10+a) hasilini tapın",
      "25-u = 10 olarsa, u neçədir?",
      "9-a² ifadəsini vuruqlara ayırın",
      "Bucaq 180°-α dərəcədir",
      "1-a, 2-a, 3-a ədədi silsilədir",
      "|x|-y = 3 və (A∪B)-A çoxluğu",
      "S = 1-ar",
      "10-ar = 5 olarsa, r neçədir?",
      "5-х = 3"
    ]) {
      isMaths(text);
    }
  });

  test("joins an ending to a formula just before the text, in an AI reply", () => {
    staysAsTyped("-in qiyməti 5-dir.", { afterFormula: true });
    staysAsTyped("-i 2-yə bölürük", { afterFormula: true });
  });

  test("is read by the language of the whole AI answer, not of one line of it", () => {
    assert.deepEqual(answer("$x$-i 10-a vururuq. Onu 10-a vurun"), ["x-i10-avururuq.Onu10-avurun"]);
    assert.deepEqual(answer("$x$-i 10-a toplayaq"), ["x-i10-atoplayaq"]);
    assert.deepEqual(answer("**Tənliyi** həll edək.\n10-a $x$ toplayaq\nOnda (30-a baxaq)"), [
      "Tənliyihəlledək.",
      "10-axtoplayaq",
      "Onda(30-abaxaq)"
    ]);
    // A line without words is a formula in any language.
    assert.deepEqual(answer("Digər tərəf:\nb = 10-a\nS = a·(10-a)"), ["Digərtərəf:", "b=10−a", "S=a⋅(10−a)"]);
    assert.deepEqual(answer("Take away a:\nso we get 10-a"), ["Takeawaya:", "soweget10−a"]);
  });
});

describe("a fraction or a root", () => {
  test("stays as typed when it would leave a word or a sign out", () => {
    for (const text of ["(5-ci hədd)/(4-cü hədd) = 3", "(a-b)/2", "√(a-b)", "(5!)/(3!) = 20"]) staysAsTyped(text);
  });

  test("is still drawn when it holds only maths", () => {
    for (const text of ["(x+1)/(x-1)", "3/4-ü tapın", "(7d + 7c) / (21d + 21c)"]) {
      assert.match(renderToStaticMarkup(createElement(MathText, { text })), /class="mfrac"/, text);
    }
  });

  test("stays as typed when so many stand inside each other that a page could crash", () => {
    const nests: [open: string, close: string, most: number][] = [
      ["√(", ")", 5],
      ["1/(", ")", 5],
      ["(", ")/2", 5],
      ["√(1/(", "))", 2],
      ["(", ")", 50]
    ];
    for (const [open, close, most] of nests) {
      const nest = (levels: number) => `${open.repeat(levels)}x-1${close.repeat(levels)}`;
      assert.match(renderToStaticMarkup(createElement(MathText, { text: nest(most) })), /class="katex"/, nest(most));
      for (const levels of [most + 1, 300]) staysAsTyped(nest(levels));
    }
  });

  test("is read once when it holds a word, however many roots stand round it", () => {
    const started = performance.now();
    staysAsTyped(`${"√(".repeat(24)}a-b${")".repeat(24)}`);
    assert.ok(performance.now() - started < 5000, "every root doubled the reading, and 25 of them hung the page");
  });
});

// M12: the words around a formula lost the subject, and 24/7 became 24 over 7.
test("an AI answer in a language subject keeps 24/7 as typed beside a formula", () => {
  const html = (subjectId: string) => renderToStaticMarkup(createElement(AskAiReply, { text: "Open 24/7, since $x = 2$.", subjectId }));
  assert.match(seen(html("english")), /24\/7/);
  assert.doesNotMatch(html("english"), /mfrac/);
  assert.match(html("math"), /mfrac/);
});

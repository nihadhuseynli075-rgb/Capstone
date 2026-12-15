import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseModelJson, restoreLatex } from "./aiJson";

describe("parseModelJson", () => {
  it("reads proper JSON as it is, newlines and escaped LaTeX included", () => {
    const text = JSON.stringify({ reply: "Step 1:\nevery term \\frac{1}{2}\n\ne = 2", n: [1, 2] });
    assert.deepEqual(parseModelJson(text), { reply: "Step 1:\nevery term \\frac{1}{2}\n\ne = 2", n: [1, 2] });
  });

  it("mends LaTeX whose backslashes were written once", () => {
    // Invalid escapes (\s, \c, \() would fail the parse; \f, \t and \n before
    // a command would parse into control characters.
    const text = String.raw`{"reply": "\(\sqrt{5} \cdot \frac{5}{13} \times 2 \neq 3\) and \text{cm}"}`;
    assert.deepEqual(parseModelJson(text), {
      reply: String.raw`\(\sqrt{5} \cdot \frac{5}{13} \times 2 \neq 3\) and \text{cm}`
    });
  });

  it("puts back a command that parsed into a control character, and only a whole command", () => {
    assert.equal(restoreLatex("\frac{1}{2} \times 3"), String.raw`\frac{1}{2} \times 3`);
    assert.equal(restoreLatex("first\nevery\ttab"), "first\nevery\ttab", "ordinary words after a newline or tab stay");
    assert.equal(restoreLatex("a\ne = 2"), "a\ne = 2", "a line starting e = 2 is not \\ne");
  });

  it("mends \\tg, \\th and \\tanh written with one backslash", () => {
    // "\t" is a JSON escape, so alone they parse without error into a tab and
    // "g", "h" or "anh" (the web app showed "x = g 45" for \tg 45), and
    // restoreLatex has to put them back. \tan must not take the "h" of \tanh.
    const alone = String.raw`{"reply": "$\tg 45 = 1$, $\th x$, $\tanh x$, $\theta$"}`;
    assert.deepEqual(parseModelJson(alone), { reply: String.raw`$\tg 45 = 1$, $\th x$, $\tanh x$, $\theta$` });
    // Beside an escape JSON refuses (\a, \s, \c) the first parse fails, and
    // the reply is read again with its stray backslashes doubled.
    const beside = String.raw`{"reply": "$\tg \alpha = \frac{\sin \alpha}{\cos \alpha}$, $\th x$, $\tanh x$"}`;
    assert.deepEqual(parseModelJson(beside), {
      reply: String.raw`$\tg \alpha = \frac{\sin \alpha}{\cos \alpha}$, $\th x$, $\tanh x$`
    });
  });

  it("keeps \\ctg, whose c is no JSON escape", () => {
    // "\c" fails the first parse, and escapeStrayBackslashes doubles it, as it
    // does \sqrt and \cdot.
    assert.deepEqual(parseModelJson(String.raw`{"reply": "$\ctg 45 = 1$"}`), { reply: String.raw`$\ctg 45 = 1$` });
  });

  it("mends \\begin, \\therefore and \\textrm, which earlier replies used", () => {
    const alone = String.raw`{"reply": "$\therefore x = 2$ and $5\textrm{ cm}$"}`;
    assert.deepEqual(parseModelJson(alone), { reply: String.raw`$\therefore x = 2$ and $5\textrm{ cm}$` });
    const beside = String.raw`{"reply": "$\begin{cases} x = 1 \end{cases}$ $\therefore$ $5\textrm{ cm}$"}`;
    assert.deepEqual(parseModelJson(beside), {
      reply: String.raw`$\begin{cases} x = 1 \end{cases}$ $\therefore$ $5\textrm{ cm}$`
    });
  });

  it("mends a command that a Greek letter touches", () => {
    // Only a Latin letter after the name makes it a word, so "\tanα" and
    // "2\timesπ" are still \tan and \times written once, on both readings.
    assert.deepEqual(parseModelJson(String.raw`{"reply": "$\tanα = 1$, $2\timesπ$"}`), {
      reply: String.raw`$\tanα = 1$, $2\timesπ$`
    });
    assert.deepEqual(parseModelJson(String.raw`{"reply": "$\tanα = \sqrt{3}$"}`), { reply: String.raw`$\tanα = \sqrt{3}$` });
  });

  it("leaves a real tab or newline before ordinary text, English or Azerbaijani", () => {
    // Only a whole command is put back: a Latin letter after its name,
    // accented or not, means the tab or newline was meant ("\thəll" is a tab
    // and "həll", not \th and "əll").
    const words = "\there\tgives\thence\tanhydrous Cavab:\thəll\tgöstər\thər";
    assert.equal(restoreLatex(words), words);
    assert.deepEqual(parseModelJson(String.raw`{"reply": "$\sqrt{4}$\thəll\tgöstər\there"}`), {
      reply: "$\\sqrt{4}$\thəll\tgöstər\there"
    });
    // The same when the letter is written as a \u escape, or as a letter and
    // a combining accent ("o" and U+0308 for the "ö" of "öz").
    assert.deepEqual(parseModelJson('{"reply": "$\\sqrt{4}$ Cavab:\\th\\u0259ll"}'), {
      reply: "$\\sqrt{4}$ Cavab:\thəll"
    });
    assert.equal(restoreLatex("\to\u0308z"), "\to\u0308z");
    // A new line of working that starts with a single letter or a word that
    // is also a command's tail (\ne, \nu, \neg, \ni, \nexists) stays a new line.
    const lines = "a\ne = 2\nu = 3\neg\ni) x\nexists";
    assert.equal(restoreLatex(lines), lines);
  });

  it("finds the object inside a code fence or a sentence", () => {
    assert.deepEqual(parseModelJson('```json\n{"flagged": false}\n```'), { flagged: false });
    assert.deepEqual(parseModelJson('Here it is: {"flagged": true}. Done.'), { flagged: true });
  });

  it("gives up on text that is not JSON", () => {
    assert.equal(parseModelJson("not json at all"), undefined);
    assert.equal(parseModelJson('{"reply": "cut off'), undefined);
  });
});

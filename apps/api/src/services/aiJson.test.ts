import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseModelJson, restoreLatex } from "./aiJson";

describe("parseModelJson", () => {
  /** What a reply reads as when the model's JSON holds it written like this. */
  const reply = (written: string) => (parseModelJson(`{"reply": "${written}"}`) as { reply: string }).reply;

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

  it("keeps the rows of an environment written with single backslashes apart", () => {
    // R1222-Nihad-81: the "\\" between two rows lost a backslash, and the page
    // drew "x + y = 5 x - y = 1" on one line.
    for (const text of [
      String.raw`Solve: $$\begin{cases} x + y = 5 \\ x - y = 1 \end{cases}$$ Add them: $2x = 6$.`,
      String.raw`$$\begin{aligned} 2x + 6 &= 14 \\ 2x &= 8 \\ x &= \frac{8}{2} \end{aligned}$$`,
      String.raw`$$\begin{cases}x+y=5\\xy=6\\\sqrt{x}=1\end{cases}$$`,
      String.raw`$$\begin{aligned} \angle ABC &= 90 \\BAC &= 30 \\\end{aligned}$$`,
      String.raw`$$\begin{aligned} a &= \begin{cases} 1 \\ 2 \end{cases} \\ b &= 3 \end{aligned}$$`
    ]) {
      assert.equal(reply(text), text);
    }
    const rows = String.raw`$$\begin{cases} x = \frac{1}{2} \\ y = 2 \end{cases}$$`;
    assert.equal(reply(String.raw`$$\begin{cases} x = \frac{1}{2} \\\\ y = 2 \end{cases}$$`), rows, "breaks doubled already");
    assert.equal(reply(String.raw`$$\begin{cases} x = \\frac{1}{2} \\ y = 2 \\end{cases}$$`), rows, "other commands doubled");
    const tight = String.raw`$$\begin{cases}x+y=5\\xy=6\\\sqrt{x}=1\end{cases}$$`;
    assert.equal(reply(String.raw`$$\begin{cases}x+y=5\\xy=6\\\\sqrt{x}=1\\end{cases}$$`), tight, "a doubled command straight after a break");
  });

  it("leaves alone what is right beside a \\begin written once", () => {
    // JSON takes "\b" but refuses "\l", "\p" and "\e", so a model may write
    // \begin with one backslash and the rest with two. "\\le" is a command
    // there: read as a row break, it drew "x + y" and "le5" on two rows.
    assert.equal(
      reply(String.raw`$$\begin{cases} x + y \\le 5 \\\\ x - y \\ge 1 \\end{cases}$$`),
      String.raw`$$\begin{cases} x + y \le 5 \\ x - y \ge 1 \end{cases}$$`
    );
    assert.equal(
      reply(String.raw`$$\begin{aligned} S &= \\pi r^2 \\\\ &= 9\\pi \\end{aligned}$$`),
      String.raw`$$\begin{aligned} S &= \pi r^2 \\ &= 9\pi \end{aligned}$$`
    );
    for (const text of [
      String.raw`$$\begin{cases} x + y \le 5 \\ x - y \ge 1 \end{cases}$$`,
      String.raw`$$\begin{aligned} 20\% &= 0{,}2 \\ S &= 5\,\text{cm} \cdot 4\,\text{cm} \\ A &= \{1; 2\} \end{aligned}$$`,
      String.raw`$$\begin{aligned} x &\le 5 \end{aligned}$$`,
      // Between two systems, "\\[" and "\\(" open a formula and start no row.
      String.raw`\[\begin{cases} x > 0 \\ y \in A \end{cases}\] so \(x \le 3\) and \[\begin{cases} a = 1 \\ b = 2 \end{cases}\]`
    ]) {
      const twice = text.replace(/\\/g, "\\\\");
      const beginOnce = twice.replace(/\\\\begin/g, "\\begin");
      const endOnce = beginOnce.replace(/\\\\end/g, "\\end");
      const breaksOnce = beginOnce.replace(/\\{4}/g, "\\\\");
      for (const written of [text, twice, beginOnce, endOnce, breaksOnce]) assert.equal(reply(written), text, written);
    }
    // With two backslashes before \begin the reply is right, and "\\ " in it is a space.
    assert.equal(
      reply(String.raw`$$\\begin{aligned} S &= 5\\ \\text{cm} \\end{aligned}$$`),
      String.raw`$$\begin{aligned} S &= 5\ \text{cm} \end{aligned}$$`
    );
  });

  it("reads an environment written right as it is", () => {
    const text = String.raw`$$\begin{cases} x\ y = 5 \\ x\,y = 1 \end{cases}$$ and C:\\dir`;
    assert.deepEqual(parseModelJson(JSON.stringify({ reply: text })), { reply: text });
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

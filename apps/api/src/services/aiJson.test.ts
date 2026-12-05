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

  it("finds the object inside a code fence or a sentence", () => {
    assert.deepEqual(parseModelJson('```json\n{"flagged": false}\n```'), { flagged: false });
    assert.deepEqual(parseModelJson('Here it is: {"flagged": true}. Done.'), { flagged: true });
  });

  it("gives up on text that is not JSON", () => {
    assert.equal(parseModelJson("not json at all"), undefined);
    assert.equal(parseModelJson('{"reply": "cut off'), undefined);
  });
});

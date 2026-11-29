/**
 * A stand-in for the OpenAI API, so everything ChatGPT does here can be run
 * end to end without calling (or paying for) the real one. The API finds it
 * through OPENAI_BASE_URL.
 *
 * - A request for new questions is given as many as it asks for, the last of
 *   them with a key the check below disagrees with.
 * - The check answers with the right option for all but that one.
 * - An explanation says back what it was asked, unless that names "AI DOWN"
 *   (a 400) or "AI LIMIT" (a 429 for an account out of credit).
 * - A written answer is marked with the score named in it ("SCORE:2").
 * - Moderation flags anything that says "FLAG ME".
 *
 * To try the app with it: `node scripts/fake-openai.mjs --port 54400`, then
 * OPENAI_API_KEY=anything and OPENAI_BASE_URL=http://127.0.0.1:54400.
 */

import http from "node:http";
import { pathToFileURL } from "node:url";

function wording(prompt, options) {
  return { prompt, options, explanation: "Add the two numbers." };
}

let batch = 0;

function newQuestions(text) {
  const count = Number(/Write (\d+) question/.exec(text)?.[1] ?? 1);
  batch += 1;
  const questions = Array.from({ length: count }, (_, index) => {
    const a = batch * 100 + index;
    const options = [a, a + 1, a + 2, a + 3, a + 4].map(String);
    const last = index === count - 1;
    return {
      ...wording(`What is ${a} + 1${last ? " (key is wrong)" : ""}?`, options),
      correctOptions: [last ? 0 : 1],
      ru: wording(`Сколько будет ${a} + 1?`, options),
      az: wording(`${a} + 1 neçədir?`, options)
    };
  });
  return { questions };
}

function checkedAnswers(text) {
  const numbers = [...text.matchAll(/^Question (\d+)$/gm)].map((match) => Number(match[1]));
  return { answers: numbers.map((question) => ({ question, options: [1], shortAnswer: "" })) };
}

export async function startFakeOpenAi({ port = 0 } = {}) {
  const requests = [];
  const server = http.createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const body = JSON.parse(raw || "{}");
      requests.push({ path: request.url, headers: request.headers, body });
      const send = (status, value) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(value));
      };

      if (request.url === "/v1/moderations") {
        return send(200, { results: [{ flagged: String(body.input).includes("FLAG ME") }] });
      }

      const text = (body.input?.[0]?.content ?? []).map((part) => part.text ?? "").join("\n");
      const asked = /<student_question>\n([\s\S]*?)\n<\/student_question>/.exec(text)?.[1] ?? "";
      if (asked.includes("AI DOWN")) return send(400, { error: { message: "down" } });
      // An account out of credit, which the student is told apart from a failure.
      if (asked.includes("AI LIMIT")) return send(429, { error: { message: "quota", code: "insufficient_quota" } });

      const name = body.text?.format?.name;
      const value =
        name === "new_questions"
          ? newQuestions(text)
          : name === "checked_answers"
            ? checkedAnswers(text)
            : name === "mark"
              ? { score: Number(/SCORE:(\d+)/.exec(text)?.[1] ?? 0), feedback: "Fake ChatGPT feedback." }
              : {
                  reply: asked
                    ? `You asked: ${asked}`
                    : "You added the wrong numbers.\n1. Start with 3/4 of the total.\n2. Then take √(16) = 4, so the answer is x² = 16."
                };

      send(200, {
        status: "completed",
        model: body.model,
        output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }],
        usage: { input_tokens: 100, output_tokens: 20 }
      });
    });
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    close: () => new Promise((resolve) => server.close(() => resolve()))
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf("--port");
  const fake = await startFakeOpenAi({ port: at === -1 ? 54400 : Number(process.argv[at + 1]) });
  console.log(`Fake OpenAI on ${fake.url}`);
}

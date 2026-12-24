import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { NextFunction, Request, Response } from "express";
import type { BankQuestion, Passage } from "@grade9/shared";

/**
 * What sending a question sheet again does to the bank, through the routes the
 * admin page uses. The same cases run against the memory store and against the
 * repository's Supabase stand-in (the two test files beside this one), since
 * the two save in different code. Each case has a paper of its own.
 */

const COLUMNS = [
  "Q#", "Subject", "Topic", "Type", "Question", "Difficulty", "A", "B", "C", "D", "E", "Correct Answer", "Marks",
  "Explanation", "Image", "Date", "Sector", "Variant", "Passage ID", "Passage Title", "Passage Text"
] as const;
type Row = Partial<Record<(typeof COLUMNS)[number], string>>;

const quote = (value: string) => `"${value.replace(/"/g, '""')}"`;
/** Only the columns a row uses, so a sheet without a column is told from one with blank cells. */
const sheet = (...rows: Row[]) => {
  const columns = COLUMNS.filter((column) => rows.some((row) => row[column] !== undefined));
  return [columns, ...rows.map((row) => columns.map((column) => row[column] ?? ""))].map((cells) => cells.map(quote).join(",")).join("\n");
};

const choices = { A: "1", B: "2", C: "3", D: "4", E: "5" };

export function importTwiceCases(name: string, start: () => Promise<() => Promise<void>>): void {
  describe(`importing a sheet again (${name})`, () => {
    let api: http.Server;
    let stop: () => Promise<void> = async () => {};
    let base = "";
    let token = "";
    // Loaded after the settings are made, because the API reads them once.
    let save: typeof import("../repositories/questionRepository").saveImportedQuestions;

    async function send(method: string, path: string, body?: unknown) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const answer = await response.json();
      assert.ok(response.ok, `${method} ${path}: ${response.status} ${JSON.stringify(answer)}`);
      return answer;
    }
    /** Saves a question as an earlier version of the import left it. */
    const saved = (prompt: string, externalRef: string | null, values: object = {}) =>
      save([
        {
          draft: {
            subjectId: "math", topicId: "algebra", difficulty: "medium", type: "short-answer", prompt, options: [], correctAnswer: "1", marks: 1,
            explanation: "", imageUrl: null, paperYear: 2025, source: null, translations: {}, passageId: null, passageOrder: null, ...values
          },
          status: "ready", subtopic: null, externalRef
        }
      ]);
    const importSheet = (csv: string, extra: object = {}) =>
      send("POST", "/api/admin/questions/import", { csv, keepDrafts: true, ...extra });
    const questionsLike = async (text: string): Promise<BankQuestion[]> =>
      (await send("GET", `/api/admin/questions?search=${encodeURIComponent(text)}`)).questions;
    const passages = async (): Promise<Passage[]> => (await send("GET", "/api/admin/passages")).passages;
    /** Saves a question the way the admin form does. */
    const edit = (question: BankQuestion, values: Partial<BankQuestion> & { noPicture?: boolean }) =>
      send("PUT", `/api/admin/questions/${question.id}`, { ...question, ...values });

    before(async () => {
      stop = await start();
      process.env.ADMIN_PASSWORD = `admin-${randomUUID()}`;
      const { default: express } = await import("express");
      const { adminRouter } = await import("./admin");
      save = (await import("../repositories/questionRepository")).saveImportedQuestions;
      const app = express();
      app.use(express.json({ limit: "5mb" }));
      app.use("/api/admin", adminRouter);
      app.use((error: Error, _request: Request, response: Response, _next: NextFunction) => {
        response.status(500).json({ message: String(error) });
      });
      api = http.createServer(app);
      await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
      base = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
      token = (await send("POST", "/api/admin/login", { password: process.env.ADMIN_PASSWORD })).token;
    });

    after(async () => {
      await new Promise((resolve) => api.close(resolve));
      await stop();
    });

    test("D01: blank cells leave the picture, translation, explanation, level and marks an admin added", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "algebra", Question: "D01 kept by hand", ...choices, "Correct Answer": "B",
        Difficulty: "", Marks: "", Explanation: "", Image: "picture", Date: "01.02.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const [first] = await questionsLike("D01 kept by hand");
      assert.equal(first.status, "image-pending");

      const byHand = {
        imageUrl: "https://example.test/drawing.png",
        explanation: "Because.",
        difficulty: "hard" as const,
        marks: 3,
        translations: { ru: { prompt: "Вопрос", options: ["1", "2", "3", "4", "5"] } }
      };
      await edit(first, byHand);

      const again = await importSheet(sheet(row, { ...row, "Q#": "2", Question: "D01 the new row", Image: "" }));
      assert.equal(again.importedCount, 1);
      assert.equal(again.updatedCount, 0);
      assert.equal(again.unchangedCount, 1);

      const [kept] = await questionsLike("D01 kept by hand");
      assert.equal(kept.id, first.id);
      assert.equal(kept.status, "ready");
      for (const [field, value] of Object.entries(byHand)) {
        assert.deepEqual(kept[field as keyof BankQuestion], value, field);
      }
    });

    test("D01: options and an answer finished in the form stay when the sheet still has none", async () => {
      const row: Row = {
        "Q#": "1", Subject: "english", Topic: "grammar", Question: "D01 finished by hand", A: "", B: "", "Correct Answer": "",
        Date: "02.02.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const [first] = await questionsLike("D01 finished by hand");
      assert.equal(first.status, "draft");
      await edit(first, { type: "multiple-choice", options: ["go", "goes"], correctAnswer: "goes" });

      await importSheet(sheet(row));
      const [kept] = await questionsLike("D01 finished by hand");
      assert.deepEqual([kept.type, kept.options, kept.correctAnswer, kept.status], ["multiple-choice", ["go", "goes"], "goes", "ready"]);
    });

    test("D01: a preview lists what would change and saves nothing", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "algebra", Question: "D01 previewed", ...choices, "Correct Answer": "B",
        Date: "03.02.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const [first] = await questionsLike("D01 previewed");
      await edit(first, { correctAnswer: "4" });

      const added = { ...row, "Q#": "2", Question: "D01 previewed, second" };
      const preview = await importSheet(sheet(row, added), { preview: true });
      assert.equal(preview.preview, true);
      assert.equal(preview.importedCount, 1);
      assert.deepEqual(preview.changes, [
        { row: 2, what: "D01 previewed", fields: [{ field: "Correct answer", from: "4", to: "2" }] }
      ]);
      const after = await questionsLike("D01 previewed");
      assert.deepEqual(after.map((question) => question.correctAnswer), ["4"]);

      // Going ahead does what the list said: a filled cell wins over the form.
      const saved = await importSheet(sheet(row, added));
      assert.deepEqual(saved.changes, preview.changes);
      assert.deepEqual((await questionsLike("D01 previewed")).map((question) => question.correctAnswer).sort(), ["2", "2"]);
    });

    test("D01: options that changed places take their translation with them", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "geometry", Question: "D01 options moved", A: "one", B: "two", C: "three", "Correct Answer": "A",
        Date: "04.02.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const [first] = await questionsLike("D01 options moved");
      await edit(first, { translations: { ru: { prompt: "Вопрос", options: ["один", "два", "три"] } } });
      await importSheet(sheet({ ...row, A: "three", B: "one", C: "two", "Correct Answer": "B" }));
      const [moved] = await questionsLike("D01 options moved");
      assert.equal(moved.correctAnswer, "one");
      assert.deepEqual(moved.translations.ru?.options, ["три", "один", "два"]);
    });

    test("D02: a question loaded under the seed files' key, or no key, is updated and given the sheet's", async () => {
      const draft = (prompt: string): Parameters<typeof save>[0][number]["draft"] => ({
        subjectId: "math", topicId: "algebra", difficulty: "hard", type: "multiple-choice", prompt, options: ["1", "2", "3", "4", "5"],
        correctAnswer: "2", marks: 1, explanation: "Kept.", imageUrl: null, paperYear: 2025, source: null, translations: {},
        passageId: null, passageOrder: null
      });
      await save([
        { draft: { ...draft("D02 from the seed file"), source: "DİM Grade 9, Russian sector, Variant A, 5 February 2025, Q1" }, status: "ready", subtopic: null, externalRef: "dim-2025-02-05-variant-a:q1" },
        { draft: draft("D02 typed in by hand"), status: "ready", subtopic: null, externalRef: null },
        { draft: draft("D02 of another paper"), status: "ready", subtopic: null, externalRef: "dim-2024-02-05-ru-a:q3" }
      ]);
      const row: Row = {
        Subject: "math", Topic: "algebra", ...choices, "Correct Answer": "B", Date: "05.02.2025", Sector: "RU", Variant: "A"
      };
      const rows = [
        { ...row, "Q#": "1", Question: "D02 from the seed file" },
        { ...row, "Q#": "2", Question: "D02 typed in by hand" },
        { ...row, "Q#": "3", Question: "D02 of another paper" }
      ];
      const result = await importSheet(sheet(...rows));
      assert.equal(result.importedCount, 1, "only the one another paper asks too is new");
      const bank = await questionsLike("D02 ");
      assert.equal(bank.length, 4);
      assert.equal(bank.filter((question) => question.explanation === "Kept." && question.difficulty === "hard").length, 3);

      // They have the sheet's key now, so a corrected text still finds them.
      const corrected = await importSheet(sheet(...rows.map((item) => ({ ...item, Question: `${item.Question}!` }))));
      assert.deepEqual([corrected.importedCount, corrected.updatedCount], [0, 3]);
      assert.equal((await questionsLike("D02 ")).length, 4);
    });

    test("D08: a question waiting for its picture stays out of tests until it has one or needs none", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "geometry", Question: "D08 in the drawing", ...choices, "Correct Answer": "B",
        Image: "picture", Date: "06.02.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      await importSheet(sheet(row));
      const [waiting] = await questionsLike("D08 in the drawing");
      assert.equal(waiting.status, "image-pending");
      const { question: saved } = await edit(waiting, {});
      assert.equal(saved.status, "image-pending");
      assert.equal((await edit(saved, { noPicture: true })).question.status, "ready");
      // Pressed again after the answer got lost: saved already, not "changed elsewhere".
      assert.equal((await edit(saved, { noPicture: true })).question.status, "ready");
      // An older copy left open changes nothing, tick or no tick.
      await assert.rejects(edit(waiting, { prompt: "D08 typed elsewhere", noPicture: true }), /changed-elsewhere/);
    });

    test("M17: a picture the AI cannot read is told of on a written question only", async () => {
      const written: Row = { Subject: "english", Topic: "reading", Type: "open-ended", "Correct Answer": "1 mark: why", Date: "08.02.2025", Sector: "AZ", Variant: "A" };
      const result = await importSheet(
        sheet(
          { ...written, "Q#": "1", Question: "M17 svg", Image: "https://pictures.test/a.svg?size=2" },
          { ...written, "Q#": "2", Question: "M17 png", Image: "https://pictures.test/a.png?from=b.gif" },
          { ...written, "Q#": "3", Question: "M17 choice", Type: "multiple-choice", ...choices, "Correct Answer": "B", Image: "https://pictures.test/a.gif" }
        )
      );
      const told = result.notes.filter(({ message }: { message: string }) => /AI cannot read/.test(message));
      assert.deepEqual(told.map(({ row }: { row: number }) => row), [2], JSON.stringify(result));
    });

    test("D07: a text without a title, or a second text under one title, keeps its question a draft", async () => {
      const row: Row = {
        Subject: "english", Topic: "reading", ...choices, "Correct Answer": "B", Date: "07.02.2025", Sector: "AZ", Variant: "A"
      };
      const csv = sheet(
        { ...row, "Q#": "1", Question: "D07 no title", "Passage Title": "", "Passage Text": "The text of D07." },
        { ...row, "Q#": "2", Question: "D07 first text", "Passage Title": "The fair", "Passage Text": "One day.\nIt rained." },
        { ...row, "Q#": "3", Question: "D07 same text again", "Passage Title": "The fair", "Passage Text": "One day. It rained." },
        { ...row, "Q#": "4", Question: "D07 second text", "Passage Title": "The fair", "Passage Text": "Something else." }
      );
      for (const time of ["first", "second"]) {
        const result = await importSheet(csv);
        assert.equal(result.importedCount, time === "first" ? 4 : 0, time);
        assert.deepEqual(result.draftRows.map((draft: { row: number }) => draft.row), [2, 5], time);
        assert.match(result.draftRows[0].reason, /has a text but no Passage Title or Passage ID/);
        assert.match(result.draftRows[1].reason, /row 3 has a different text under the same Passage Title/);
        const status = Object.fromEntries((await questionsLike("D07 ")).map((question) => [question.prompt, [question.status, question.passageId !== null]]));
        assert.deepEqual(status, {
          "D07 no title": ["draft", false],
          "D07 first text": ["ready", true],
          "D07 same text again": ["ready", true],
          "D07 second text": ["draft", false]
        }, time);
      }
    });

    test("X101: a Passage ID another paper already uses does not replace that paper's text", async () => {
      const paper = (Date: string, text: string, prompt: string): Row[] =>
        [1, 2].map((number) => ({
          "Q#": String(number), Subject: "english", Topic: "reading", Question: `${prompt} ${number}`, ...choices, "Correct Answer": "B",
          Date, Sector: "AZ", Variant: "A", "Passage ID": "X1-P1", "Passage Title": number === 1 ? prompt : "", "Passage Text": number === 1 ? text : ""
        }));
      await importSheet(sheet(...paper("08.02.2025", "The old lighthouse stood alone.", "X101 lighthouse")));
      const second = sheet(...paper("09.02.2025", "The market opened at six.", "X101 market"));
      const result = await importSheet(second);
      assert.deepEqual([result.passagesCreated, result.passagesUpdated], [0, 0]);
      assert.equal(result.draftRows.length, 2);
      assert.match(result.draftRows[0].reason, /Passage ID X1-P1 belongs to another paper/);

      const [text] = (await passages()).filter((passage) => /X101/.test(passage.title));
      assert.equal(text.body, "The old lighthouse stood alone.");
      for (const question of await questionsLike("X101 lighthouse")) assert.equal(question.passageId, text.id);
      for (const question of await questionsLike("X101 market")) assert.deepEqual([question.passageId, question.status], [null, "draft"]);

      // The same for a sheet of texts, which gives no sector.
      const texts = await importSheet("passage_id,title,text,subject,date,variant\nX1-P1,Other,Another text,english,10.02.2025,A");
      assert.deepEqual([texts.passagesUpdated, texts.errors.length], [0, 1]);

      // The first paper's own sheet still corrects its text.
      const own = await importSheet(sheet(...paper("08.02.2025", "The old lighthouse stood all alone.", "X101 lighthouse")));
      assert.equal(own.passagesUpdated, 1);
      assert.equal(own.changes[0].fields[0].field, "Text");
    });

    test("D09: keys written another way still find their question", async () => {
      const ways: Array<[string, Row]> = [
        ["a Russian variant letter", { Date: "11.02.2025", Sector: "RU", Variant: "Б", "Q#": "71" }],
        ["the other variant beside it", { Date: "11.02.2025", Sector: "RU", Variant: "В", "Q#": "71" }],
        ["a sector in Russian", { Date: "12.02.2025", Sector: "РУ", Variant: "A", "Q#": "71" }],
        ["Q in the number", { Date: "13.02.2025", Sector: "RU", Variant: "A", "Q#": "Q71" }],
        ["№ in the number", { Date: "14.02.2025", Sector: "RU", Variant: "A", "Q#": "№ 71" }],
        ["a short year", { Date: "15.02.25", Sector: "RU", Variant: "A", "Q#": "71" }],
        ["a Russian month", { Date: "16 февраля 2025", Sector: "RU", Variant: "A", "Q#": "71" }],
        ["an Azerbaijani month", { Date: "17 fevral 2025", Sector: "RU", Variant: "A", "Q#": "71" }]
      ];
      for (const [index, [way, cells]] of ways.entries()) {
        const prompt = `D09 way ${index}`;
        const row: Row = { Subject: "math", Topic: "algebra", Question: `${prompt} wrong`, ...choices, "Correct Answer": "A", ...cells };
        await importSheet(sheet(row));
        const result = await importSheet(sheet({ ...row, Question: `${prompt} right`, "Correct Answer": "C" }));
        assert.deepEqual([result.importedCount, result.updatedCount], [0, 1], way);
        assert.deepEqual((await questionsLike(prompt)).map((question) => question.correctAnswer), ["3"], way);
      }
    });

    test("D09: a row without a usable key says so, and gets its key once the sheet has one", async () => {
      const row: Row = {
        "Q#": "71", Subject: "math", Topic: "algebra", Question: "D09 no sector", ...choices, "Correct Answer": "A",
        Date: "18.02.2025", Sector: "", Variant: "A"
      };
      const first = await importSheet(sheet(row));
      assert.match(first.notes[0].message, /^Sector is empty/);
      const corrected = await importSheet(sheet({ ...row, "Correct Answer": "C" }));
      assert.deepEqual(corrected.duplicateRows, [2]);
      assert.match(corrected.notes[0].message, /already in the bank with another correct answer \("1"\)/);

      const keyed = await importSheet(sheet({ ...row, Sector: "AZ", "Correct Answer": "C" }));
      assert.deepEqual([keyed.importedCount, keyed.updatedCount], [0, 1]);
      assert.deepEqual((await questionsLike("D09 no sector")).map((question) => question.correctAnswer), ["3"]);
    });

    describe("a sheet whose numbers moved (R3-1)", () => {
      const names = ["one", "two", "three"];
      const row = (paper: string, name: string, number: number, cells: Row = {}): Row => ({
        "Q#": String(number), Subject: "math", Topic: "algebra", Question: `${paper} ${name}: what is it?`, ...choices, A: `${paper} ${name}`,
        "Correct Answer": "B", Date: "22.02.2025", Sector: "AZ", Variant: paper, ...cells
      });
      /** The three questions of a paper, each with a picture, an explanation and a translation of its own. */
      const threeByHand = async (paper: string) => {
        await importSheet(sheet(...names.map((name, index) => row(paper, name, index + 1))));
        for (const question of await questionsLike(`${paper} `)) {
          const name = question.prompt.split(/[ :]/)[1];
          await edit(question, {
            imageUrl: `https://example.test/${name}.png`, explanation: `About ${name}.`,
            translations: { ru: { prompt: `Вопрос ${name}`, options: [`${name}`, "2", "3", "4", "5"] } }
          });
        }
      };
      const check = async (paper: string, places: Record<string, number>) => {
        const bank = await questionsLike(`${paper} `);
        assert.equal(bank.length, Object.keys(places).length);
        for (const question of bank) {
          const name = question.prompt.split(/[ :]/)[1];
          assert.match(question.source ?? "", new RegExp(`Q${places[name]}$`), name);
          const byHand = names.includes(name) ? [`https://example.test/${name}.png`, `About ${name}.`, `Вопрос ${name}`] : [null, "", undefined];
          assert.deepEqual([question.imageUrl, question.explanation, question.translations.ru?.prompt], byHand, name);
        }
      };

      test("a forgotten question put in front takes nothing from the others", async () => {
        await threeByHand("R31SH");
        const moved = sheet(row("R31SH", "zero", 1), ...names.map((name, index) => row("R31SH", name, index + 2)));
        const result = await importSheet(moved);
        assert.deepEqual([result.importedCount, result.updatedCount, result.errors.length], [1, 3, 0]);
        await check("R31SH", { zero: 1, one: 2, two: 3, three: 4 });
        const again = await importSheet(moved);
        assert.deepEqual([again.importedCount, again.updatedCount, again.notes], [0, 0, []]);
      });

      test("two numbers exchanged keep their own pictures and texts", async () => {
        await threeByHand("R31EX");
        await importSheet(sheet(row("R31EX", "two", 1), row("R31EX", "one", 2), row("R31EX", "three", 3)));
        await check("R31EX", { two: 1, one: 2, three: 3 });
      });

      test("a wholly different question under a number gets nothing of the old one, and the list says so", async () => {
        await threeByHand("R31NW");
        const other = sheet(row("R31NW", "one", 1, { Question: "R31NW fresh triangle area with base six", A: "9", B: "18" }));
        const preview = await importSheet(other, { preview: true });
        assert.match(preview.notes[0].message, /another question had this number/);
        assert.ok(preview.changes[0].fields.some((field: { field: string; to: string }) => field.field === "Picture" && field.to === "(empty)"));
        await importSheet(other);
        const [question] = await questionsLike("R31NW fresh");
        assert.deepEqual([question.imageUrl, question.explanation, question.translations, question.correctAnswer], [null, "", {}, "18"]);
      });

      test("a reworded one keeps them, with a note to check", async () => {
        await threeByHand("R31RW");
        const result = await importSheet(sheet(row("R31RW", "one", 1, { Question: "R31RW one: what is it really?" })), { preview: true });
        assert.match(result.notes[0].message, /its picture and explanation stayed: check/);
      });

      test("a number taken by another question of the paper is freed", async () => {
        await threeByHand("R31FR");
        const result = await importSheet(sheet(row("R31FR", "one", 2)));
        assert.match(result.notes[0].message, /taken to be question 1 of this paper/);
        assert.match(result.notes[1].message, /R31FR two.*was not found in this sheet/);
        await importSheet(sheet(row("R31FR", "two", 1)));
        await check("R31FR", { one: 2, two: 1, three: 3 });
      });

      /** Adds these rows and gives each question a picture and an explanation named after its number. */
      const byHand = async (paper: string, ...rows: Row[]) => {
        await importSheet(sheet(...rows));
        for (const question of await questionsLike(`${paper} `)) {
          const number = /Q(\d+)$/.exec(question.source ?? "")?.[1];
          await edit(question, { imageUrl: `https://example.test/${number}.png`, explanation: `About ${number}.` });
        }
      };
      /** Number, picture, explanation and answer of each question of a paper, in order; "-" for a question without a key or a picture. */
      const state = async (paper: string) =>
        (await questionsLike(`${paper} `))
          .map((question) => [
            Number(/Q(\d+)$/.exec(question.source ?? "")?.[1] ?? 0), /(\d+)\.png$/.exec(question.imageUrl ?? "")?.[1] ?? "-", question.correctAnswer
          ])
          .sort((a, b) => Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1])));
      const short: Row = { A: "", B: "", C: "", D: "", E: "" };

      test("S2-1: two questions with the same words keep each its own picture when the numbers move", async () => {
        for (let round = 0; round < 6; round += 1) {
          const paper = `S21M${round}`;
          const same = { Question: `${paper} find the angle x in the picture`, A: "1" };
          const between = { Question: `${paper} a question between them` };
          const [five, nine] = [row(paper, "", 5, { ...same, "Correct Answer": "B" }), row(paper, "", 9, { ...same, "Correct Answer": "D" })];
          await byHand(paper, five, row(paper, "", 6, between), nine);
          const result = await importSheet(
            sheet(row(paper, "forgotten", 1), { ...five, "Q#": "6" }, row(paper, "", 7, between), { ...nine, "Q#": "10" })
          );
          assert.deepEqual([result.importedCount, result.updatedCount, result.notes], [1, 3, []]);
          assert.deepEqual(await state(paper), [[1, "-", "2"], [6, "5", "2"], [7, "6", "2"], [10, "9", "4"]]);
        }
      });

      test("S2-1: so do two next to each other, and two with the same answer", async () => {
        const same = (number: number, answer: string, paper: string) => row(paper, "", number, { Question: `${paper} find the angle x in the picture`, A: "1", "Correct Answer": answer });
        await byHand("S21N", same(5, "B", "S21N"), same(6, "D", "S21N"));
        await importSheet(sheet(row("S21N", "forgotten", 5), same(6, "B", "S21N"), same(7, "D", "S21N")));
        assert.deepEqual(await state("S21N"), [[5, "-", "2"], [6, "5", "2"], [7, "6", "4"]]);

        const other = (number: number) => row("S21A", "", number, { Question: "S21A quite another thing" });
        await byHand("S21A", same(5, "B", "S21A"), same(6, "B", "S21A"), other(7));
        await importSheet(sheet(row("S21A", "forgotten", 5), same(6, "B", "S21A"), same(7, "B", "S21A"), other(8)));
        assert.deepEqual(await state("S21A"), [[5, "-", "2"], [6, "5", "2"], [7, "6", "2"], [8, "7", "2"]]);
      });

      test("S2-1: a second part of the paper with the same words adds a question and leaves the first", async () => {
        const same = (number: number, answer: string) => row("S21P", "", number, { Question: "S21P find the angle x", A: "1", "Correct Answer": answer });
        await byHand("S21P", same(5, "B"));
        const result = await importSheet(sheet(same(12, "D")));
        assert.match(result.notes[0].message, /same text and another answer is already in the bank under .*Q5/);
        assert.deepEqual(await state("S21P"), [[5, "5", "2"], [12, "-", "4"]]);

        const box = (number: number) => row("S21Q", "", number, { ...short, Question: "S21Q find x in the drawing", "Correct Answer": "30" });
        await byHand("S21Q", box(5));
        await importSheet(sheet(box(12)));
        assert.deepEqual(await state("S21Q"), [[5, "5", "30"], [12, "-", "30"]]);
      });

      test("S2-1: with a question taken out, the last one moves down with its picture", async () => {
        await threeByHand("S21D");
        const result = await importSheet(sheet(row("S21D", "one", 1), row("S21D", "three", 2)));
        assert.match(result.notes[0].message, /taken to be question 3 of this paper/);
        assert.equal((await questionsLike("S21D three"))[0].explanation, "About three.");
      });

      test("S2-2: a question corrected while the numbers move is still that question", async () => {
        const words = ["2x + 3 = 7, find x", "how long is the sied in the drawing", "5x = 20, find x"];
        const at = (paper: string, number: number, index: number, cells: Row = {}) =>
          row(paper, "", number, { ...short, Question: `${paper} ${words[index]}`, "Correct Answer": String(index + 11), ...cells });
        const corrections: Array<[paper: string, cells: Row, answer: string]> = [
          ["S22A", { "Correct Answer": "13" }, "13"],
          ["S22T", { Question: "S22T how long is the side in the drawing" }, "12"]
        ];
        for (const [paper, cells, answer] of corrections) {
          await byHand(paper, ...[0, 1, 2].map((index) => at(paper, index + 1, index)));
          await importSheet(
            sheet(row(paper, "", 1, { ...short, Question: `${paper} forgotten subtraction`, "Correct Answer": "8" }), at(paper, 2, 0), at(paper, 3, 1, cells), at(paper, 4, 2))
          );
          assert.deepEqual(await state(paper), [[1, "-", "8"], [2, "1", "11"], [3, "2", answer], [4, "3", "13"]], paper);
        }

        const options = { A: "4", B: "2", C: "3", D: "1", E: "5" };
        await threeByHand("S22O");
        await importSheet(sheet(row("S22O", "zero", 1), row("S22O", "one", 2), row("S22O", "two", 3, options), row("S22O", "three", 4)));
        assert.deepEqual((await questionsLike("S22O two")).map((question) => [question.explanation, question.options[0]]), [["About two.", "4"]]);
      });

      test("S2-2: two neighbours reworded while the numbers move keep each its own picture", async () => {
        const words = ["3x + 1 = 10", "4x - 2 = 14", "5x + 5 = 15", "6x - 6 = 24"].map((sum) => `S22W Solve the equation ${sum}`);
        const at = (number: number, question: string) => row("S22W", "", number, { Question: question, A: "1" });
        await byHand("S22W", ...words.map((question, index) => at(index + 1, question)));
        await importSheet(
          sheet(at(1, "S22W How much is a third of 90"), at(2, words[0]), at(3, `${words[1]}, x is whole`), at(4, `${words[2]}, x is whole`), at(5, words[3]))
        );
        assert.deepEqual((await state("S22W")).map(([number, picture]) => [number, picture]), [[1, "-"], [2, "1"], [3, "2"], [4, "3"], [5, "4"]]);
      });

      test("S2-3: another question with the same options 1 to 5 gets nothing of the old one", async () => {
        const at = (question: string) => row("S23X", "", 3, { Question: question, A: "1", "Correct Answer": "D" });
        await byHand("S23X", at("S23X How many right angles has a rectangle"));
        const result = await importSheet(sheet(at("S23X Which digit stands last in 7 times 6")));
        assert.match(result.notes[0].message, /another question had this number/);
        assert.deepEqual(await state("S23X"), [[3, "-", "4"]]);
      });

      test("S2-3: neither does another equation in the same words", async () => {
        const at = (question: string, answer: string) => row("S23E", "", 3, { Question: question, A: "1", "Correct Answer": answer });
        await byHand("S23E", at("S23E Solve the equation 3x + 1 = 10", "C"));
        await importSheet(sheet(at("S23E Solve the equation 4x - 2 = 14", "D")));
        assert.deepEqual(await state("S23E"), [[3, "-", "4"]]);
      });

      test("S2-3: a translation is not kept for a question with other numbers", async () => {
        const at = (question: string) => row("S23T", "", 3, { Question: question, A: "1" });
        await importSheet(sheet(at("S23T Solve the equation 3x + 1 = 10")));
        const [question] = await questionsLike("S23T ");
        await edit(question, { translations: { ru: { prompt: "S23T Решите уравнение 3x + 1 = 10", options: ["1", "2", "3", "4", "5"] } } });
        const result = await importSheet(sheet(at("S23T Solve the equation 5x + 5 = 15")));
        assert.match(result.notes[0].message, /Russian text has the numbers of the old question/);
        assert.deepEqual((await questionsLike("S23T "))[0].translations, {});
      });

      test("S2-9: a question taken out of the sheet is not replaced by a later one with its number", async () => {
        const [one, two, three] = ["alpha apples red", "bravo bridges wide", "charlie chairs four"].map((text) => ({ Question: `S29 ${text}`, A: "1" }));
        await byHand("S29", row("S29", "", 1, one), row("S29", "", 2, two), row("S29", "", 3, three));
        await importSheet(sheet(row("S29", "", 1, one), row("S29", "", 2, three)));
        const result = await importSheet(sheet(row("S29", "", 1, one), row("S29", "", 2, { Question: "S29 delta dogs bark", A: "1" }), row("S29", "", 3, three)));
        assert.equal(result.importedCount, 1);
        assert.equal((await questionsLike("S29 bravo"))[0].explanation, "About 2.");
        assert.equal((await questionsLike("S29 charlie"))[0].explanation, "About 3.");
      });

      test("S2-10: a guessed kind waits for the admin on a replaced question too", async () => {
        const guide = "The answer must mention two reasons, each one with an example from the text, and one point is given for each.";
        const at = (question: string, answer: string) =>
          row("S210", "", 1, { ...short, Subject: "english", Topic: "grammar", Question: question, "Correct Answer": answer });
        await importSheet(sheet(at("S210 old question about rivers", "Volga")));
        const result = await importSheet(sheet(at("S210 Explain why the hero left his village", guide)));
        assert.equal(result.draftRows.length, 1);
        assert.equal((await questionsLike("S210 Explain"))[0].status, "draft");
      });
    });

    test("S2-6: a kind chosen by hand stays while the picture is still missing", async () => {
      const csv = sheet({
        "Q#": "9", Subject: "english", Topic: "grammar", Question: "S2-6 passive voice", Image: "picture",
        "Correct Answer": "The letter was written by my older sister yesterday evening.", Date: "13.03.2025", Sector: "AZ", Variant: "A"
      });
      await importSheet(csv);
      const [question] = await questionsLike("S2-6 ");
      await edit(question, { type: "short-answer" });
      const result = await importSheet(csv);
      assert.deepEqual(result.changes, []);
      assert.match(result.notes[0].message, /check the kind/);
      assert.deepEqual((await questionsLike("S2-6 ")).map(({ type, status }) => [type, status]), [["short-answer", "image-pending"]]);
    });

    test("S2-7: a second copy of a question without a paper is named", async () => {
      await saved("S2-7 days in a leap year", null, { correctAnswer: "365" });
      const result = await importSheet(
        sheet({ "Q#": "4", Subject: "math", Topic: "algebra", Question: "S2-7 days in a leap year", "Correct Answer": "366", Date: "14.03.2025", Sector: "AZ", Variant: "A" })
      );
      assert.match(result.notes[0].message, /same text and another answer is already in the bank without a paper/);
    });

    test("S2-8: a question deleted while its changes are listed is not added again unasked", async () => {
      const row: Row = { "Q#": "1", Subject: "math", Topic: "algebra", Question: "S2-8 sheet text", ...choices, "Correct Answer": "B", Date: "15.03.2025", Sector: "AZ", Variant: "A" };
      await importSheet(sheet(row));
      const next = sheet({ ...row, "Correct Answer": "A" });
      const preview = await importSheet(next, { preview: true });
      const [question] = await questionsLike("S2-8 ");
      await send("DELETE", `/api/admin/questions/${question.id}`);
      const refused = await importSheet(next, { seen: preview.planned });
      assert.deepEqual([refused.preview, refused.importedCount], [true, 1]);
      assert.equal((await questionsLike("S2-8 ")).length, 0);
      assert.equal((await importSheet(next, { seen: refused.planned })).preview, false);
    });

    test("S2-4: a text is found by its title when the sector or variant is spelled another way", async () => {
      const ways: Array<[Row, Row]> = [
        [{ Variant: "С" }, { Variant: "C" }],
        [{ Sector: "Azerbaijani" }, { Sector: "AZ" }],
        [{ Sector: "AZ" }, { Sector: "Azerbaijani" }]
      ];
      for (const [index, [before, after]] of ways.entries()) {
        const row = (number: number, cells: Row): Row => ({
          "Q#": String(number), Subject: "english", Topic: "reading", Question: `S24W${index} number ${number}`, ...choices, "Correct Answer": "B",
          Date: `${16 + index}.03.2025`, Sector: "AZ", Variant: "C", "Passage Title": `S24W${index} Fair`, "Passage Text": "", ...cells
        });
        await importSheet(sheet(row(1, { ...before, "Passage Text": "It opened at six." }), row(2, before), row(3, before)));
        const result = await importSheet(sheet(row(1, { ...after, "Passage Text": "It opened at seven." }), row(2, after)));
        assert.equal(result.passagesCreated, 0);
        const texts = (await passages()).filter((passage) => passage.title === `S24W${index} Fair`);
        assert.deepEqual(texts.map((text) => text.body), ["It opened at seven."]);
        for (const question of await questionsLike(`S24W${index} `)) assert.equal(question.passageId, texts[0].id);
      }
    });

    test("R3-5: the same question is found when its paper is written another way", async () => {
      const base: Row = { Subject: "math", Topic: "algebra", ...choices, "Correct Answer": "A", Date: "23.02.2025", Sector: "AZ", Variant: "C", "Q#": "8" };
      const ways: Array<[string, Row]> = [
        ["a Russian С", { Variant: "С" }],
        ["a Russian АЗ", { Sector: "АЗ" }],
        ["the sector's name", { Sector: "Azerbaijani" }]
      ];
      for (const [index, [way, cells]] of ways.entries()) {
        const row = { ...base, Question: `R3-5 way ${index}`, Date: `0${index + 1}.03.2025` };
        await importSheet(sheet(row));
        const result = await importSheet(sheet({ ...row, ...cells, "Correct Answer": "C" }));
        assert.deepEqual([result.importedCount, result.updatedCount], [0, 1], way);
        assert.deepEqual((await questionsLike(`R3-5 way ${index}`)).map((question) => question.correctAnswer), ["3"], way);
      }

      const dated = { ...base, Question: "R3-5 date", Date: "05.03.2025" };
      await importSheet(sheet(dated));
      const result = await importSheet(sheet({ ...dated, Date: "06.03.2025" }));
      assert.equal(result.importedCount, 1);
      assert.match(result.notes[0].message, /already in the bank under DİM 05\.03\.2025/);

      await saved("R3-5 seed", "dim-2025-03-07-variant-a:q13", { type: "multiple-choice", options: ["1", "2", "3", "4", "5"], source: "DİM Grade 9, Russian sector, Variant A, 7 March 2025, Q13" });
      const seed = await importSheet(sheet({ ...base, Question: "R3-5 seed", Date: "07.03.2025", Sector: "RU", Variant: "А", "Q#": "13", "Correct Answer": "C" }));
      assert.deepEqual([seed.importedCount, seed.updatedCount], [0, 1]);
    });

    test("R3-8: an earlier key of another variant is left alone", async () => {
      await saved("R3-8 of 1А", "dim-2025-03-08-az-1:q5", { source: "DİM 08.03.2025, AZ sector, Variant 1А, Q5" });
      const result = await importSheet(
        sheet({ "Q#": "5", Subject: "math", Topic: "algebra", Question: "R3-8 of 1Б", "Correct Answer": "2", Date: "08.03.2025", Sector: "AZ", Variant: "1Б" })
      );
      assert.deepEqual([result.importedCount, result.updatedCount], [1, 0]);
      assert.equal((await questionsLike("R3-8 of")).length, 2);
    });

    test("R3-3: the kind an admin chose stays, however often the sheet is sent", async () => {
      const row: Row = { Subject: "english", Topic: "grammar", Date: "09.03.2025", Sector: "AZ", Variant: "A" };
      const csv = sheet(
        { ...row, "Q#": "1", Question: "R3-3 long", "Correct Answer": "The letter was written by my older sister yesterday evening." },
        { ...row, "Q#": "2", Question: "R3-3 letter", "Correct Answer": "C" }
      );
      await importSheet(csv);
      for (const question of await questionsLike("R3-3 ")) {
        assert.equal(question.status, "draft");
        const correctAnswer = question.prompt === "R3-3 letter" ? "C" : question.correctAnswer;
        await edit(question, { type: "short-answer", options: [], correctAnswer });
      }
      const result = await importSheet(csv);
      assert.deepEqual([result.updatedCount, result.changes, result.notes.length], [0, [], 2]);
      assert.match(result.notes[0].message, /check the kind/);
      for (const question of await questionsLike("R3-3 ")) assert.deepEqual([question.type, question.status], ["short-answer", "ready"]);
    });

    test("R3-4: a row without a paper is known again whatever kind was guessed for it", async () => {
      const answer = "The letter was written by my older sister yesterday evening.";
      await saved("R3-4 no paper", null, { subjectId: "english", topicId: "grammar", correctAnswer: answer });
      const result = await importSheet(sheet({ Subject: "english", Topic: "grammar", Question: "R3-4 no paper", "Correct Answer": answer }));
      assert.deepEqual([result.importedCount, result.duplicateRows], [0, [2]]);
      const written = await importSheet(sheet({ Subject: "english", Topic: "grammar", Type: "open-ended", Question: "R3-4 no paper", "Correct Answer": answer }));
      assert.equal(written.importedCount, 1, "a kind the sheet names still tells two questions apart");
    });

    test("R3-6: a text kept under the key of the version before is the same text", async () => {
      const row = (number: number, text: string): Row => ({
        "Q#": String(number), Subject: "russian", Topic: "reading", Question: `R3-6 number ${number}`, ...choices, "Correct Answer": "B",
        Date: "10.03.2025", Sector: "РУ", Variant: "Б", "Passage Title": "Лес", "Passage Text": text
      });
      await importSheet(sheet(row(1, "Старый лес."), row(2, ""), row(3, "")));
      const [text] = (await passages()).filter((passage) => passage.title === "Лес");
      const { giveSheetId, passagesByRef } = await import("../repositories/passageRepository");
      await giveSheetId(text.id, "2025-03-10:лес");
      const result = await importSheet(sheet(row(1, "Старый лес."), row(2, "")));
      assert.deepEqual([result.passagesCreated, result.changes], [0, []]);
      for (const question of await questionsLike("R3-6 number")) assert.equal(question.passageId, text.id);
      assert.equal((await passagesByRef(["2025-03-10-ру-б:лес"])).get("2025-03-10-ру-б:лес")?.id, text.id);
    });

    test("R3-7: a list the bank has moved on from is shown again instead of saved", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "algebra", Question: "R3-7 sheet text", ...choices, "Correct Answer": "B", Date: "11.03.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const next = sheet({ ...row, "Correct Answer": "A" });
      const preview = await importSheet(next, { preview: true });
      const [question] = await questionsLike("R3-7 ");
      await edit(question, { prompt: "R3-7 sheet text, corrected" });

      const refused = await importSheet(next, { seen: preview.planned });
      assert.equal(refused.preview, true);
      assert.deepEqual(refused.changes[0].fields.map((field: { field: string }) => field.field), ["Question", "Correct answer"]);
      assert.deepEqual((await questionsLike("R3-7 ")).map((item) => [item.prompt, item.correctAnswer]), [["R3-7 sheet text, corrected", "2"]]);

      const done = await importSheet(next, { seen: refused.planned });
      assert.deepEqual([done.preview, done.updatedCount], [false, 1]);
    });

    test("R3-9: without drafts a row still corrects a question that has the missing part", async () => {
      const row: Row = {
        "Q#": "1", Subject: "math", Topic: "geometry", Question: "R3-9 in the drawing", ...choices, "Correct Answer": "B", Image: "picture",
        Date: "12.03.2025", Sector: "AZ", Variant: "A"
      };
      await importSheet(sheet(row));
      const [first] = await questionsLike("R3-9 ");
      await edit(first, { imageUrl: "https://example.test/drawing.png" });
      const other = { ...row, "Q#": "2", Question: "R3-9 a new one" };
      const result = await importSheet(sheet({ ...row, "Correct Answer": "C" }, other), { keepDrafts: false });
      assert.deepEqual([result.importedCount, result.updatedCount], [0, 1]);
      assert.deepEqual(result.errors.map((error: { row: number }) => error.row), [3]);
      assert.match(result.errors[0].message, /Leave Image empty/);
      assert.deepEqual((await questionsLike("R3-9 ")).map((question) => [question.correctAnswer, question.status]), [["3", "ready"]]);
    });

    test("D17: a question of another subject under the same number is left alone", async () => {
      const row: Row = { "Q#": "1", ...choices, "Correct Answer": "B", Date: "19.02.2025", Sector: "AZ", Variant: "A" };
      const english = { ...row, Subject: "english", Topic: "grammar", Question: "D17 English" };
      const maths = { ...row, Subject: "math", Topic: "algebra", Question: "D17 Maths" };
      await importSheet(sheet(english));
      const result = await importSheet(sheet(maths));
      assert.deepEqual([result.importedCount, result.updatedCount, result.errors.length], [0, 0, 1]);
      assert.match(result.errors[0].message, /another subject/);
      assert.deepEqual((await questionsLike("D17")).map((question) => question.prompt), ["D17 English"]);
      const together = await importSheet(sheet({ ...english, Date: "20.02.2025" }, { ...maths, Date: "20.02.2025" }));
      assert.match(together.errors[0].message, /Row 2 has the same date, sector, variant and question number for another subject/);
    });

    test("X102: sending some of a text's rows again, or adding one, keeps the order of the numbers", async () => {
      const row = (number: number, cells: Row = {}): Row => ({
        "Q#": String(number), Subject: "english", Topic: "reading", Question: `X102 number ${number}`, ...choices, "Correct Answer": "B",
        Date: "21.02.2025", Sector: "AZ", Variant: "A", "Passage Title": "X102 text", "Passage Text": "A text.", ...cells
      });
      const order = async () =>
        (await questionsLike("X102 number"))
          .sort((a, b) => (a.passageOrder ?? 0) - (b.passageOrder ?? 0))
          .map((question) => [question.passageOrder, question.prompt.slice(12)]);
      await importSheet(sheet(row(31), row(32), row(34), row(35)));
      await importSheet(sheet(row(34, { "Correct Answer": "C" }), row(35, { "Correct Answer": "C" })));
      assert.deepEqual(await order(), [[1, "31"], [2, "32"], [3, "34"], [4, "35"]]);
      await importSheet(sheet(row(33)));
      assert.deepEqual(await order(), [[1, "31"], [2, "32"], [3, "33"], [4, "34"], [5, "35"]]);
    });
  });
}

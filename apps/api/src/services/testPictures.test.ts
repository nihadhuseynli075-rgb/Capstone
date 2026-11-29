import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { StudentTestItem } from "@grade9/shared";
import {
  ownPicturePath,
  ownPicturesIn,
  removeAllPictures,
  STRAY_AFTER_MS,
  tidyPictures,
  type PictureShelf
} from "./testPictures";

/**
 * Pictures students put in the tests they make (BUG-048): which are theirs to
 * delete, and when. The bucket is a list in memory here, so nothing in this
 * file reaches Supabase.
 */

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const PREFIX = "https://project.example/storage/v1/object/public/question-images/";

const link = (path: string) => `${PREFIX}${path}`;

const own = (imageUrl: string | null): StudentTestItem => ({
  kind: "own",
  type: "multiple-choice",
  prompt: "A question?",
  options: ["a", "b"],
  correctAnswer: "a",
  explanation: "",
  imageUrl
});

const bank: StudentTestItem = { kind: "bank", questionId: "33333333-3333-4333-8333-333333333333" };

/** A bucket held in memory: each file's path, and when it was added. */
function shelfWith(files: Record<string, string | null>): PictureShelf & { files: Map<string, string | null>; removals: string[][] } {
  const kept = new Map(Object.entries(files));
  const removals: string[][] = [];
  return {
    files: kept,
    removals,
    async list(folder) {
      return [...kept]
        .filter(([path]) => path.startsWith(`${folder}/`) && !path.slice(folder.length + 1).includes("/"))
        .map(([path, addedAt]) => ({ name: path.slice(folder.length + 1), addedAt }));
    },
    async remove(paths) {
      removals.push(paths);
      for (const path of paths) kept.delete(path);
    }
  };
}

const NOW = Date.parse("2026-11-26T12:00:00Z");
const longAgo = new Date(NOW - STRAY_AFTER_MS - 60_000).toISOString();
const justNow = new Date(NOW - 60_000).toISOString();

describe("which pictures an account may delete", () => {
  test("only a file straight inside its own folder", () => {
    assert.equal(ownPicturePath(link(`${ME}/a.png`), ME, PREFIX), `${ME}/a.png`);
    assert.equal(ownPicturePath(link(`${ME}/a.png?t=1`), ME, PREFIX), `${ME}/a.png`);
  });

  test("not another account's, not a bank question's, not one from anywhere else", () => {
    assert.equal(ownPicturePath(link(`${OTHER}/a.png`), ME, PREFIX), null);
    // The admin's pictures for the bank sit at the top of the bucket, and a
    // test can show one: deleting the test must never delete it.
    assert.equal(ownPicturePath(link("bank-picture.png"), ME, PREFIX), null);
    assert.equal(ownPicturePath("https://elsewhere.example/a.png", ME, PREFIX), null);
    assert.equal(ownPicturePath(null, ME, PREFIX), null);
  });

  test("nothing without a bucket, nothing deeper, nothing that climbs out of the folder", () => {
    assert.equal(ownPicturePath(link(`${ME}/a.png`), ME, null), null);
    assert.equal(ownPicturePath("data:image/png;base64,AAAA", ME, null), null);
    assert.equal(ownPicturePath(link(`${ME}/deeper/a.png`), ME, PREFIX), null);
    assert.equal(ownPicturePath(link(`${ME}/..%2F${OTHER}%2Fa.png`), ME, PREFIX), null);
    assert.equal(ownPicturePath(link(`${ME}/%E0%A4%A.png`), ME, PREFIX), null);
  });

  test("a test's pictures are the account's own that its questions show", () => {
    const items = [own(link(`${ME}/a.png`)), bank, own(null), own(link("bank-picture.png")), own(link(`${ME}/b.webp`))];
    assert.deepEqual([...ownPicturesIn(items, ME, PREFIX)].sort(), [`${ME}/a.png`, `${ME}/b.webp`]);
  });
});

describe("tidying an account's pictures after its tests change", () => {
  test("a picture whose question was taken out of every test goes", async () => {
    const shelf = shelfWith({ [`${ME}/a.png`]: justNow, [`${ME}/b.png`]: justNow });

    const gone = await tidyPictures({
      shelf,
      accountId: ME,
      bucketPrefix: PREFIX,
      removed: [own(link(`${ME}/a.png`))],
      shown: [own(link(`${ME}/b.png`))],
      now: () => NOW
    });

    assert.deepEqual(gone, [`${ME}/a.png`]);
    assert.deepEqual([...shelf.files.keys()], [`${ME}/b.png`]);
  });

  test("a picture another of the account's tests still shows stays", async () => {
    const shelf = shelfWith({ [`${ME}/a.png`]: justNow });

    const gone = await tidyPictures({
      shelf,
      accountId: ME,
      bucketPrefix: PREFIX,
      removed: [own(link(`${ME}/a.png`))],
      shown: [own(link(`${ME}/a.png`))],
      now: () => NOW
    });

    assert.deepEqual(gone, []);
    assert.equal(shelf.files.has(`${ME}/a.png`), true);
    assert.deepEqual(shelf.removals, [], "nothing was asked to be deleted");
  });

  test("never a file that is not in the account's folder, whatever a test says", async () => {
    const shelf = shelfWith({ [`${OTHER}/theirs.png`]: longAgo, "bank-picture.png": longAgo });

    const gone = await tidyPictures({
      shelf,
      accountId: ME,
      bucketPrefix: PREFIX,
      removed: [own(link(`${OTHER}/theirs.png`)), own(link("bank-picture.png"))],
      shown: [],
      now: () => NOW
    });

    assert.deepEqual(gone, []);
    assert.equal(shelf.files.size, 2);
  });

  test("a picture added and never saved goes once it is a day old, and not before", async () => {
    const shelf = shelfWith({ [`${ME}/old.png`]: longAgo, [`${ME}/new.png`]: justNow, [`${ME}/saved.png`]: longAgo, [`${ME}/unknown.png`]: null });

    const gone = await tidyPictures({
      shelf,
      accountId: ME,
      bucketPrefix: PREFIX,
      removed: [],
      shown: [own(link(`${ME}/saved.png`))],
      now: () => NOW
    });

    assert.deepEqual(gone, [`${ME}/old.png`]);
    assert.deepEqual([...shelf.files.keys()].sort(), [`${ME}/new.png`, `${ME}/saved.png`, `${ME}/unknown.png`]);
  });

  test("another account's folder is never swept", async () => {
    const shelf = shelfWith({ [`${OTHER}/old.png`]: longAgo });

    await tidyPictures({ shelf, accountId: ME, bucketPrefix: PREFIX, removed: [], shown: [], now: () => NOW });

    assert.equal(shelf.files.has(`${OTHER}/old.png`), true);
  });

  test("a failure to delete is the caller's to see", async () => {
    const shelf = shelfWith({ [`${ME}/a.png`]: justNow });
    shelf.remove = async () => {
      throw new Error("storage is down");
    };

    await assert.rejects(
      tidyPictures({ shelf, accountId: ME, bucketPrefix: PREFIX, removed: [own(link(`${ME}/a.png`))], shown: [], now: () => NOW }),
      /storage is down/
    );
  });
});

describe("deleting an account's pictures with the account", () => {
  test("every file in its folder goes, and nobody else's", async () => {
    const shelf = shelfWith({
      [`${ME}/a.png`]: justNow,
      [`${ME}/b.png`]: longAgo,
      [`${OTHER}/c.png`]: justNow,
      "bank-picture.png": longAgo
    });

    await removeAllPictures(shelf, ME);

    assert.deepEqual([...shelf.files.keys()].sort(), [`${OTHER}/c.png`, "bank-picture.png"]);
  });

  test("an account with none is not a failure", async () => {
    await removeAllPictures(shelfWith({}), ME);
  });
});

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { FriendPerson } from "@grade9/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * The author on a test's card (R1223-Nihad-S03): a stranger is given only the
 * username, in the place of the name, and it is printed once.
 */

// The words import settings from import.meta.env, which Vite has and Node does not.
registerHooks({
  load: (url, context, nextLoad) => {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    const loaded = nextLoad(url, context);
    if (!/\/apps\/web\/src\/(lib|services)\//.test(url)) return loaded;
    return { ...loaded, source: String(loaded.source).replaceAll("import.meta.env", "({})") };
  }
});
const { PersonLabel } = await import("../src/features/friends/PersonLabel" as string);

const card = (person: FriendPerson) => renderToStaticMarkup(createElement(PersonLabel, { person }));
const times = (html: string, text: string) => html.split(text).length - 1;

test("a stranger's username is printed once, with its letters in the circle", () => {
  const html = card({ id: "1", fullName: "@leyla.testova", username: "leyla.testova", avatarUrl: null });
  assert.equal(times(html, "@leyla.testova"), 1);
  assert.match(html, />LE</);
  assert.doesNotMatch(html, /<img/);
});

test("a friend keeps the name, the photo and the username under it", () => {
  const html = card({ id: "1", fullName: "Leyla Testova", username: "leyla.testova", avatarUrl: "https://example.test/a.jpg" });
  assert.equal(times(html, "Leyla Testova"), 1);
  assert.equal(times(html, "@leyla.testova"), 1);
  assert.match(html, /<img/);
});

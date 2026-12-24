import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { AuthImplicitGrantRedirectError } from "@supabase/supabase-js";

/**
 * Coming back from an email link (features/auth/oauthRedirect), read from the
 * address as the app starts. The module looks at `window` as it loads, so each
 * case sets an address and loads it afresh.
 */

const BASE = "http://app.test";
const store = new Map<string, string>();
const sessionStore = { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };

const fakeWindow = {
  location: new URL(BASE) as URL,
  localStorage: {
    get length() {
      return store.size;
    },
    key: (index: number) => [...store.keys()][index] ?? null
  },
  sessionStorage: sessionStore,
  history: {
    state: null,
    scrollRestoration: "auto",
    replaceState(_state: unknown, _title: string, url?: string) {
      if (url) fakeWindow.location = new URL(url, fakeWindow.location);
    }
  },
  addEventListener: () => undefined,
  dispatchEvent: () => true
};

before(() => {
  Object.assign(globalThis, {
    window: fakeWindow,
    document: { addEventListener: () => undefined },
    HashChangeEvent: class {}
  });
});

let loads = 0;

/** The result of opening `address`, and where the student ends up. */
async function open(
  address: string,
  { signedIn = false, error = null, verifier = false }: { signedIn?: boolean; error?: unknown; verifier?: boolean } = {}
) {
  fakeWindow.location = new URL(address, BASE);
  store.clear();
  if (verifier) store.set("sb-test-auth-token-code-verifier", "x");

  // Named through a variable, so that this file's own type check does not take
  // in the web app's, which needs Vite's types.
  const path = `../src/features/auth/oauthRedirect.ts?load=${(loads += 1)}`;
  const module = await import(path);
  // A code that was swapped is taken out of the address by the client.
  if (signedIn && error === null && verifier) {
    fakeWindow.location.searchParams.delete("code");
  }
  const result = module.finishAuthRedirect({ signedIn, error });
  return { module, result, at: `${fakeWindow.location.search}${fakeWindow.location.hash}` };
}

const expired = () =>
  new AuthImplicitGrantRedirectError("Email link is invalid or has expired", {
    error: "access_denied",
    code: "otp_expired"
  });
const FAILED = "error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid";

describe("a sign-up link", () => {
  test("always says where it leads, the home page too", async () => {
    const { module } = await open("/");
    assert.equal(module.signUpRedirectUrl(), `${BASE}/?next=%2F`);
    assert.equal(module.signUpRedirectUrl("/friends"), `${BASE}/?next=%2Ffriends`);
  });

  test("opened in another browser says that the address is confirmed", async () => {
    const { result, at } = await open("/?next=%2F&code=abc");
    assert.equal(result.notice, "email-confirmed");
    assert.equal(result.error, null);
    assert.equal(at, "#/login");
  });

  test("and keeps the page it leads to, also with an older request waiting there", async () => {
    const error = Object.assign(new Error("bad"), { code: "bad_code_verifier" });
    const { result, at } = await open("/?next=%2Ffriends&code=abc", { error, verifier: true });
    assert.equal(result.notice, "email-confirmed");
    assert.equal(at, "#/login?next=%2Ffriends");
  });

  test("that worked goes on to its page without a word", async () => {
    const { result, at } = await open("/?next=%2Ffriends&code=abc", { signedIn: true, verifier: true });
    assert.equal(result, null);
    assert.equal(at, "#/friends");
  });

  test("that has expired keeps its own message", async () => {
    const { result, at } = await open(`/?next=%2F&${FAILED}#${FAILED}`, { error: expired() });
    assert.equal(result.errorCode, "otp_expired");
    assert.equal(result.notice, undefined);
    assert.equal(at, "#/login");
  });
});

describe("a password reset link", () => {
  test("carries its mark and the page to go on to", async () => {
    const { module } = await open("/");
    assert.equal(module.resetRedirectUrl(), `${BASE}/?reset=1#/reset-password`);
    assert.equal(module.resetRedirectUrl("/friends"), `${BASE}/?reset=1&next=%2Ffriends#/reset-password`);
  });

  test("that has expired opens the page that sends a new one", async () => {
    const { result, at } = await open(`/?reset=1&next=%2Ffriends&${FAILED}#${FAILED}`, { error: expired() });
    assert.equal(result.errorCode, "otp_expired");
    assert.equal(at, "#/reset-password?next=%2Ffriends");
  });

  test("opened in another browser says so, not that an address is confirmed", async () => {
    const { result, at } = await open("/?reset=1&next=%2Ffriends&code=abc#/reset-password");
    assert.equal(result.errorCode, "other-browser");
    assert.equal(at, "#/reset-password?next=%2Ffriends");
  });

  test("that worked stays on the reset page, with a tidy address", async () => {
    const { result, at } = await open("/?reset=1&next=%2Ffriends&code=abc#/reset-password", {
      signedIn: true,
      verifier: true
    });
    assert.equal(result, null);
    assert.equal(at, "#/reset-password?next=%2Ffriends");
  });
});

describe("the first of the two links that change an email address", () => {
  const message = "message=Confirmation+link+accepted.+Please+proceed";

  test("goes to the profile, or to the sign-in page, and says what is next", async () => {
    const there = await open(`/#${message}`, { signedIn: true });
    assert.equal(there.result.notice, "other-link-next");
    assert.equal(there.at, "#/profile");

    const signedOut = await open(`/?${message}#${message}`);
    assert.equal(signedOut.result.notice, "other-link-next");
    assert.equal(signedOut.result.error, null);
    assert.equal(signedOut.at, "#/login");
  });

  test("a page of the app with a query of its own is not one", async () => {
    const { result, at } = await open("/#/build?message=hello");
    assert.equal(result, null);
    assert.equal(at, "#/build?message=hello");
  });
});

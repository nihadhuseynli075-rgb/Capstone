/** Lines written at most in one start: one is all it takes, and anybody can open the address. */
const MOST_LINES = 5;

/**
 * Writes down which addresses the proxies in front of the API passed on, so
 * that TRUST_PROXY can be set to the right number instead of a guessed one.
 * Each proxy adds the address it was called from to x-forwarded-for. For a
 * request that came with none of its own, the first is therefore the
 * visitor's, and going back as many steps as there are addresses finds it.
 *
 * Only for a word of letters and digits, so that the line of one's own request
 * is known from anybody else's.
 */
export function createProxyChainLog(write: (line: string) => void = console.log) {
  let lines = 0;
  return (word: unknown, forwardedFor: string | string[] | undefined): void => {
    if (typeof word !== "string" || !/^[a-z0-9]{1,20}$/i.test(word) || lines >= MOST_LINES) return;
    lines += 1;

    const addresses = String(forwardedFor ?? "").split(",").map((address) => address.trim()).filter(Boolean);
    // The header can hold anything the sender likes: only what an address is made of is written.
    const shown = addresses.slice(0, 10).map((address) => address.replace(/[^\w.:[\]-]/g, "?").slice(0, 50));
    write(
      `[proxy] ${word}: ${addresses.length} address(es) in x-forwarded-for: ${shown.join(", ") || "none"}. ` +
        `The TRUST_PROXY that fits: ${addresses.length}`
    );
  };
}

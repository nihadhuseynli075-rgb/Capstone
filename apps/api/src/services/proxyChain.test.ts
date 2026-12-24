import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import express from "express";
import { createProxyChainLog } from "./proxyChain";

/**
 * The number for TRUST_PROXY as read from the log (Y208 of the 23 Dec 2026
 * hunt), with real small proxies in front of a real server on this computer.
 */

const lines: string[] = [];
const servers: http.Server[] = [];
/** The address the proxy the visitor meets says it was called from. */
const VISITOR = "203.0.113.7";

async function listen(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

/** A proxy as hosts run them: it adds the address it was called from to x-forwarded-for, after what is there already. */
const proxyTo = (port: number, calledFrom: string) =>
  listen((request, response) => {
    const before = request.headers["x-forwarded-for"];
    const headers = { ...request.headers, "x-forwarded-for": before ? `${before}, ${calledFrom}` : calledFrom };
    request.pipe(
      http.request({ port, host: "127.0.0.1", path: request.url, method: request.method, headers }, (back) => {
        response.writeHead(back.statusCode ?? 500, back.headers);
        back.pipe(response);
      })
    );
  });

/** The API with this many proxies in front, as server.ts sets it up. Returns the port the visitor calls. */
async function behind(proxies: number, trustProxy: number): Promise<number> {
  const log = createProxyChainLog((line) => lines.push(line));
  const app = express();
  if (trustProxy > 0) app.set("trust proxy", trustProxy);
  app.get("/health", (request, response) => {
    log(request.query.proxy, request.headers["x-forwarded-for"]);
    response.json({ ip: request.ip });
  });
  let port = await listen(app);
  for (let left = proxies; left > 0; left -= 1) port = await proxyTo(port, left === 1 ? VISITOR : `10.0.0.${left}`);
  return port;
}

const seenBy = async (port: number, forged?: string): Promise<string> => {
  const response = await fetch(`http://127.0.0.1:${port}/health?proxy=mine`, {
    headers: forged === undefined ? {} : { "x-forwarded-for": forged }
  });
  return ((await response.json()) as { ip: string }).ip;
};

before(() => {
  lines.length = 0;
});

after(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

describe("the TRUST_PROXY that the log names", () => {
  for (const proxies of [1, 2, 3]) {
    test(`with ${proxies} in front, the visitor's own address is seen, and a made-up one changes nothing`, async () => {
      lines.length = 0;
      await seenBy(await behind(proxies, 0));
      assert.equal(lines.length, 1);
      assert.match(lines[0], new RegExp(`^\\[proxy\\] mine: ${proxies} address\\(es\\) in x-forwarded-for: ${VISITOR.replaceAll(".", "\\.")}`));
      const number = Number(/TRUST_PROXY that fits: (\d+)$/.exec(lines[0])?.[1]);
      assert.equal(number, proxies);

      const port = await behind(proxies, number);
      assert.equal(await seenBy(port), VISITOR);
      assert.equal(await seenBy(port, "198.51.100.1"), VISITOR);
      assert.equal(await seenBy(port, "198.51.100.1, 198.51.100.2, 198.51.100.3"), VISITOR);
      // One less is a proxy, and one more is what the visitor made up.
      assert.notEqual(await seenBy(await behind(proxies, number - 1)), VISITOR);
      assert.equal(await seenBy(await behind(proxies, number + 1), "198.51.100.1"), "198.51.100.1");
    });
  }

  test("with nothing in front it is 0", () => {
    const written: string[] = [];
    createProxyChainLog((line) => written.push(line))("mine", undefined);
    assert.deepEqual(written, ["[proxy] mine: 0 address(es) in x-forwarded-for: none. The TRUST_PROXY that fits: 0"]);
  });

  test("only a word of letters and digits is answered, at most five times, and only with addresses", () => {
    const written: string[] = [];
    const log = createProxyChainLog((line) => written.push(line));
    for (const word of [undefined, "", "two words", "a\nb", "a".repeat(21), ["a", "b"]]) log(word, "1.2.3.4");
    assert.equal(written.length, 0);

    log("mine", "<b>x</b>\u001b[31m, 2001:db8::1");
    assert.match(written[0], /: \?b\?x\?\?b\?\?\[31m, 2001:db8::1\. /);
    for (let index = 0; index < 9; index += 1) log("mine", "1.2.3.4");
    assert.equal(written.length, 5);
  });
});

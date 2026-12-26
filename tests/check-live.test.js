import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { checkLive, observeLive, parseCheckLiveArguments, runCheckLiveCli } from "../scripts/check-live.mjs";
import { startStaticServer } from "../scripts/serve-site.mjs";

async function servedTree(t, version) {
  const root = await mkdtemp(join(tmpdir(), "bounder-live-check-"));
  await writeFile(join(root, "VERSION"), `${version}\n`);
  await writeFile(join(root, "index.html"), "<!doctype html><title>Bounder</title>\n");
  await writeFile(join(root, "404.html"), "<!doctype html><title>Not found</title>\n");
  const server = await startStaticServer({ root, logger: { log() {}, error() {} } });
  t.after(async () => {
    await new Promise((resolveClose) => server.close(resolveClose));
    await rm(root, { recursive: true, force: true });
  });
  const { port } = server.address();
  return { root, url: `http://127.0.0.1:${port}` };
}

test("live check arguments are exact and refuse ambiguous targets", () => {
  assert.deepEqual(parseCheckLiveArguments(["--url", "https://www.bounder.io", "--apex-url", "https://bounder.io", "--full", "--attempts", "3", "--delay-ms", "0", "--expect-version", "1.2.4", "--json"]), {
    url: "https://www.bounder.io", apexUrl: "https://bounder.io", expectVersion: "1.2.4", attempts: 3, delayMs: 0, json: true, full: true
  });
  assert.throws(() => parseCheckLiveArguments([]), /missing --url/);
  assert.throws(() => parseCheckLiveArguments(["--bad"]), /unknown/);
  assert.throws(() => parseCheckLiveArguments(["--url"]), /requires a value/);
  assert.throws(() => parseCheckLiveArguments(["--url", "not a url"]), /not a URL/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://www.bounder.io", "--apex-url", "ftp://bounder.io"]), /--apex-url must be a plain http/);
  assert.throws(() => parseCheckLiveArguments(["--url", "ftp://example.test"]), /plain http/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://user:secret@example.test"]), /without credentials/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://example.test/?q=1"]), /query/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://example.test", "--attempts", "0"]), /1 through 120/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://example.test", "--delay-ms", "1.5"]), /0 through 600000/);
  assert.throws(() => parseCheckLiveArguments(["--url", "https://example.test", "--expect-version", "v1"]), /release version/);
});

test("live check verifies the served VERSION and homepage from a real local server", async (t) => {
  const { url } = await servedTree(t, "1.2.4");
  const verified = await checkLive({ url, expectedVersion: "1.2.4", delayMs: 0 });
  assert.equal(verified.verified, true);
  assert.equal(verified.observed_version, "1.2.4");
  assert.equal(verified.homepage_status, 200);
  assert.equal(verified.attempts_used, 1);

  const stale = await checkLive({ url: `${url}/`, expectedVersion: "1.2.5", attempts: 2, delayMs: 0 });
  assert.equal(stale.verified, false);
  assert.equal(stale.attempts_used, 2);
  assert.match(stale.failures[0], /served VERSION is "1\.2\.4", expected 1\.2\.5/);
});

test("live check retries until the new bytes appear and reports every failure shape", async () => {
  const served = ["1.2.3", "1.2.3", "1.2.4"];
  const requested = [];
  const fetchImpl = async (target, init) => {
    requested.push({ target, cache: init.cache });
    const isVersion = new URL(target).pathname.endsWith("/VERSION");
    return new Response(isVersion ? `${served.shift()}\n` : "<!doctype html>", { status: 200, headers: { "content-type": isVersion ? "text/plain" : "text/html; charset=utf-8" } });
  };
  const sleeps = [];
  const result = await checkLive({ url: "https://site.test", expectedVersion: "1.2.4", attempts: 5, delayMs: 7, fetchImpl, sleep: async (ms) => { sleeps.push(ms); }, now: () => 42 });
  assert.equal(result.verified, true);
  assert.equal(result.attempts_used, 3);
  assert.deepEqual(sleeps, [7, 7]);
  assert.ok(requested.every(({ cache }) => cache === "no-store"));
  assert.ok(requested.some(({ target }) => target === "https://site.test/VERSION?live-check=42"));

  const status = (versionStatus, homeStatus, homeType = "text/html") => async (target) => (new URL(target).pathname.endsWith("/VERSION")
    ? new Response("1.2.4\n", { status: versionStatus })
    : new Response("x", { status: homeStatus, headers: { "content-type": homeType } }));
  assert.deepEqual((await observeLive({ url: "https://site.test", expectedVersion: "1.2.4", fetchImpl: status(404, 200) })).failures, ["VERSION returned HTTP 404"]);
  assert.deepEqual((await observeLive({ url: "https://site.test", expectedVersion: "1.2.4", fetchImpl: status(200, 503) })).failures, ["homepage returned HTTP 503"]);
  assert.deepEqual((await observeLive({ url: "https://site.test", expectedVersion: "1.2.4", fetchImpl: status(200, 200, "application/json") })).failures, ["homepage content type is application/json"]);
  const offline = await checkLive({ url: "https://site.test", expectedVersion: "1.2.4", fetchImpl: async () => { throw new Error("offline"); } });
  assert.equal(offline.verified, false);
  assert.deepEqual(offline.failures, ["request failed: offline"]);
});

test("live check CLI reads the local VERSION by default and never sets the exit code itself", async (t) => {
  const { root, url } = await servedTree(t, "1.2.4");
  const messages = [];
  const logger = { log: (message) => messages.push(message) };
  const passed = await runCheckLiveCli(["--url", url], logger, { root });
  assert.equal(passed.verified, true);
  assert.match(messages[0], /serves VERSION 1\.2\.4/);
  const failed = await runCheckLiveCli(["--url", url, "--expect-version", "9.9.9", "--delay-ms", "0"], logger, { root });
  assert.equal(failed.verified, false);
  assert.match(messages[1], /^Not verified:/);
  const json = await runCheckLiveCli(["--url", url, "--json"], logger, { root });
  assert.equal(JSON.parse(messages[2]).version, "bounder-live-check/v1");
  assert.equal(json.verified, true);
  assert.equal(process.exitCode, undefined);
  await writeFile(join(root, "VERSION"), "unknown\n");
  await assert.rejects(() => runCheckLiveCli(["--url", url], logger, { root }), /does not hold a release version/);
});

test("full live check verifies canonical metadata, security.txt, simulator.html, custom 404, and apex redirect", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "bounder-live-full-"));
  await mkdir(join(root, ".well-known"), { recursive: true });
  await writeFile(join(root, "VERSION"), "1.2.13\n");
  await writeFile(join(root, "simulator.html"), "<!doctype html><title>Simulator</title>\n");
  await writeFile(join(root, "404.html"), "<!doctype html><title>Not found</title>\n");
  await writeFile(join(root, ".well-known", "security.txt"), "Contact: https://github.com/NellInc/Bounder/security/advisories/new\nCanonical: https://www.bounder.io/.well-known/security.txt\n");
  const server = await startStaticServer({ root, logger: { log() {}, error() {} } });
  t.after(async () => {
    await new Promise((resolveClose) => server.close(resolveClose));
    await rm(root, { recursive: true, force: true });
  });
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/`;
  await writeFile(join(root, "index.html"), `<!doctype html><head><link rel="canonical" href="${base}"><meta property="og:url" content="${base}"></head><title>Bounder</title>\n`);

  const passed = await checkLive({ url: `http://127.0.0.1:${port}`, full: true, expectedVersion: "1.2.13", delayMs: 0 });
  assert.equal(passed.verified, true);
  assert.equal(passed.security_txt_status, 200);
  assert.equal(passed.simulator_status, 200);
  assert.equal(passed.not_found_status, 404);

  // The CLI also holds the homepage to the checkout it runs from, since pages can change without a new VERSION.
  const checkout = await mkdtemp(join(tmpdir(), "bounder-live-checkout-"));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await copyFile(join(root, "VERSION"), join(checkout, "VERSION"));
  await copyFile(join(root, "index.html"), join(checkout, "index.html"));
  const full = (...args) => runCheckLiveCli(["--url", `http://127.0.0.1:${port}`, "--full", ...args], { log() {} }, { root: checkout });
  assert.deepEqual((await full()).failures, []);
  await writeFile(join(checkout, "index.html"), "<!doctype html><title>Changed without a new VERSION</title>\n");
  const unpublished = await full();
  assert.equal(unpublished.verified, false);
  assert.deepEqual(unpublished.failures, ["homepage does not match this checkout's index.html"]);
  assert.deepEqual((await full("--expect-version", "1.2.13")).failures, []);

  const mockFull = (overrides = {}) => async (target) => {
    const parsed = new URL(target);
    if (parsed.origin === "https://bounder.io") {
      const resp = new Response("ok", { status: overrides.apexStatus ?? 200, headers: { "content-type": "text/html" } });
      Object.defineProperty(resp, "url", { value: overrides.apexFinalUrl ?? "https://www.bounder.io/" });
      return resp;
    }
    if (parsed.pathname === "/VERSION") return new Response("1.2.13\n", { status: 200, headers: { "content-type": "text/plain" } });
    if (parsed.pathname === "/.well-known/security.txt") {
      return new Response(overrides.secBody ?? "Contact: https://example.test\nCanonical: https://www.bounder.io/.well-known/security.txt\n", {
        status: overrides.secStatus ?? 200,
        headers: { "content-type": overrides.secType ?? "text/plain; charset=utf-8" }
      });
    }
    if (parsed.pathname === "/simulator.html") {
      return new Response("<!doctype html>", { status: overrides.simStatus ?? 200, headers: { "content-type": overrides.simType ?? "text/html" } });
    }
    if (parsed.pathname.startsWith("/__bounder-live-check-404-")) {
      return new Response("<!doctype html>404", { status: overrides.notFoundStatus ?? 404, headers: { "content-type": overrides.notFoundType ?? "text/html" } });
    }
    return new Response(overrides.homeBody ?? '<link rel="canonical" href="https://www.bounder.io/"><meta property="og:url" content="https://www.bounder.io/">', {
      status: 200,
      headers: { "content-type": "text/html" }
    });
  };

  // Held to a page, only the same bytes pass. /index.html answers for it, because "/" can still be
  // the previous copy just after a deploy.
  const page = "<!doctype html><title>This checkout</title>\n";
  const servingIndex = (body) => async (target) => (new URL(target).pathname === "/index.html"
    ? new Response(body, { status: 200, headers: { "content-type": "text/html" } })
    : mockFull()(target));
  const heldTo = (body) => observeLive({ url: "https://www.bounder.io", full: true, expectedVersion: "1.2.13", expectedHomepage: page, fetchImpl: servingIndex(body) });
  assert.deepEqual((await heldTo(page)).failures, []);
  assert.deepEqual((await heldTo("<!doctype html><title>The previous page</title>\n")).failures, ["homepage does not match this checkout's index.html"]);

  const okApex = await observeLive({ url: "https://www.bounder.io", apexUrl: "https://bounder.io", full: true, expectedVersion: "1.2.13", fetchImpl: mockFull() });
  assert.deepEqual(okApex.failures, []);
  assert.equal(okApex.apex_status, 200);
  assert.equal(okApex.apex_final_origin, "https://www.bounder.io");

  const badApex = await observeLive({ url: "https://www.bounder.io", apexUrl: "https://bounder.io", full: true, expectedVersion: "1.2.13", fetchImpl: mockFull({ apexFinalUrl: "https://bounder.io/" }) });
  assert.match(badApex.failures[0], /resolved to https:\/\/bounder\.io, expected https:\/\/www\.bounder\.io/);

  const badMeta = await observeLive({
    url: "https://www.bounder.io",
    apexUrl: "https://bounder.io",
    full: true,
    expectedVersion: "1.2.13",
    fetchImpl: mockFull({ homeBody: "<title>No meta</title>", secBody: "Incomplete", simStatus: 404, notFoundStatus: 200, apexStatus: 502 })
  });
  assert.ok(badMeta.failures.some((m) => /canonical/.test(m)));
  assert.ok(badMeta.failures.some((m) => /og:url/.test(m)));
  assert.ok(badMeta.failures.some((m) => /Contact or Canonical/.test(m)));
  assert.ok(badMeta.failures.some((m) => /simulator\.html returned HTTP 404/.test(m)));
  assert.ok(badMeta.failures.some((m) => /custom 404 probe returned HTTP 200/.test(m)));
  assert.ok(badMeta.failures.some((m) => /apex .* returned HTTP 502/.test(m)));
});

const deployFiles = {
  VERSION: "1.2.4\n",
  "index.html": '<link rel="canonical" href="https://site.test/"><meta property="og:url" content="https://site.test/">',
  "simulator.html": "<title>Simulator</title>",
  ".well-known/security.txt": "Contact: https://site.test/contact\nCanonical: https://site.test/.well-known/security.txt\n",
  "404.html": "<title>Page missing</title>",
  "runtime/check.js": "export const version = 2;",
  "assets/a b.bin": Buffer.from([0xff, 0, 0xfe, 1]),
  CNAME: "site.test\n"
};
const inventory = {
  files: Object.entries(deployFiles).map(([path, data]) => ({
    path, bytes: Buffer.byteLength(data), sha256: createHash("sha256").update(data).digest("hex")
  }))
};

function fakePages(serve) {
  return async (target, init) => {
    assert.equal(init.method, "GET");
    const route = new URL(target);
    const path = decodeURIComponent(route.pathname.slice(1)) || "index.html";
    const missing = path.startsWith("__bounder-live-check-404-");
    const body = deployFiles[missing ? "404.html" : path];
    const response = serve(route, body);
    if (response instanceof Response) return response;
    const type = path.endsWith(".html") || missing ? "text/html" : "text/plain";
    return new Response(response ?? body, { status: missing ? 404 : 200, headers: { "content-type": type } });
  };
}

test("parity rejects stale same-length runtime bytes despite a current homepage and full smoke pass", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "bounder-live-inventory-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = join(root, "inventory.json");
  await writeFile(manifest, JSON.stringify(inventory));
  await writeFile(join(root, "index.html"), deployFiles["index.html"]);
  await writeFile(join(root, "VERSION"), deployFiles.VERSION);
  const messages = [];
  const run = (...args) => runCheckLiveCli(["--url", "https://site.test", "--full", ...args], {
    log: (line) => messages.push(line)
  }, { root, fetchImpl: fakePages(({ pathname }) => pathname === "/runtime/check.js" ? "export const version = 1;" : undefined) });
  assert.equal((await run()).verified, true);
  const stale = await run("--parity", manifest);
  assert.equal(stale.verified, false);
  assert.equal(stale.parity.pending, 1);
  assert.equal(stale.parity.matched, inventory.files.length - 2);
  assert.match(stale.failures[0], /^runtime\/check\.js: SHA-256/);
  assert.ok(messages.some((line) => line.startsWith("Excluded CNAME:")));
  assert.ok(messages.some((line) => line.startsWith("Parity not verified")));
});

test("parity retries only mismatches after smoke succeeds, including binary files and Pages metadata accounting", async () => {
  const requests = [];
  const waits = [];
  const result = await checkLive({
    url: "https://site.test/", expectedVersion: "1.2.4", parity: inventory, attempts: 2, delayMs: 10,
    sleep: async (ms) => waits.push(ms),
    fetchImpl: fakePages(({ pathname }, body) => {
      const first = !requests.includes(pathname);
      requests.push(pathname);
      if (pathname === "/" && first) return "stale root page";
      if (pathname === "/runtime/check.js" && first) return new Response("wait", { status: 503 });
      if (pathname === "/assets/a%20b.bin" && first) return Buffer.from([0xfe, 0, 0xff, 1]);
      return body;
    })
  });
  assert.equal(result.verified, true);
  assert.equal(result.attempts_used, 2);
  assert.equal(result.parity.attempts_used, 2);
  assert.equal(result.parity.matched, inventory.files.length - 1);
  assert.equal(result.parity.pending, 0);
  assert.deepEqual(result.parity.excluded.map(({ path }) => path), ["CNAME"]);
  assert.deepEqual(waits, [10, 10]);
  assert.equal(requests.includes("/CNAME"), false);
  assert.equal(requests.filter((path) => path === "/index.html").length, 1);
  assert.deepEqual(requests.slice(-2).sort(), ["/assets/a%20b.bin", "/runtime/check.js"]);
});

test("parity names oversized and truncated files, and defers downloads while the root page is stale", async () => {
  const options = { url: "https://site.test", expectedVersion: "1.2.4", parity: inventory };
  const stale = await checkLive({ ...options, fetchImpl: fakePages(({ pathname }) => pathname === "/" ? "old" : undefined) });
  assert.equal(stale.verified, false);
  assert.equal(stale.parity.attempts_used, 0);
  assert.match(stale.failures[0], /homepage at .* does not match/);
  const sizes = await checkLive({ ...options, fetchImpl: fakePages(({ pathname }) => {
    if (pathname === "/runtime/check.js") return "short";
    if (pathname === "/assets/a%20b.bin") return "too long";
  }) });
  assert.equal(sizes.verified, false);
  assert.equal(sizes.parity.pending, 2);
  assert.match(sizes.failures[0], /^assets\/a b.bin: exceeds expected 4 bytes/);
  assert.match(sizes.failures[1], /^runtime\/check.js: received 5 bytes/);
});

test("invalid or ambiguous parity inventories fail before any requests", async () => {
  const entry = inventory.files[0];
  for (const files of [null, [], [entry, entry], [{ ...entry, path: "../VERSION" }], [{ ...entry, bytes: -1 }], [{ ...entry, sha256: "unknown" }]]) {
    await assert.rejects(checkLive({
      url: "https://site.test", parity: { files }, fetchImpl: () => assert.fail("unexpected fetch")
    }), /parity/);
  }
});

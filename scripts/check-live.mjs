import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { isMainModule, repositoryRoot } from "./lib/cli-helpers.mjs";

// Read-only post-deployment observation: verifies that the site at --url serves this checkout's
// VERSION and an HTML homepage, and (with --full / --apex-url) that the homepage is this checkout's
// index.html, its canonical metadata, the custom 404 page, /simulator.html, /.well-known/security.txt,
// and the apex redirect to the canonical origin. It sends GET requests only and writes nothing,
// turning "deployed" into "verified in the served bytes".
// It checks publication only; it says nothing about the continuity feed, whose own /health
// endpoint reports freshness.

export const DEFAULT_ATTEMPTS = 1;
export const DEFAULT_DELAY_MS = 20_000;
export const REQUEST_TIMEOUT_MS = 15_000;
export const MAX_LIVE_RESPONSE_BYTES = 2 * 1024 * 1024;
const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u;

function parsePlainHttpUrl(raw, flagName) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${flagName} is not a URL: ${raw}`);
  }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`${flagName} must be a plain http(s) origin or path without credentials, query or fragment`);
  }
  return parsed;
}

export function parseCheckLiveArguments(args) {
  const options = { url: "", apexUrl: "", expectVersion: "", attempts: DEFAULT_ATTEMPTS, delayMs: DEFAULT_DELAY_MS, json: false, full: false };
  for (let index = 0; index < args.length; index += 1) {
    const name = args[index];
    if (name === "--json") {
      options.json = true;
      continue;
    }
    if (name === "--full") {
      options.full = true;
      continue;
    }
    if (!["--url", "--apex-url", "--expect-version", "--attempts", "--delay-ms"].includes(name)) throw new Error(`unknown check:live argument: ${name}`);
    const value = args[index += 1];
    if (!value) throw new Error(`${name} requires a value`);
    if (name === "--url") options.url = value;
    else if (name === "--apex-url") options.apexUrl = value;
    else if (name === "--expect-version") options.expectVersion = value;
    else {
      const number = Number(value);
      const [key, min, max] = name === "--attempts" ? ["attempts", 1, 120] : ["delayMs", 0, 600_000];
      if (!Number.isSafeInteger(number) || number < min || number > max) throw new Error(`${name} must be an integer from ${min} through ${max}`);
      options[key] = number;
    }
  }
  if (!options.url) throw new Error("missing --url");
  parsePlainHttpUrl(options.url, "--url");
  if (options.apexUrl) parsePlainHttpUrl(options.apexUrl, "--apex-url");
  if (options.expectVersion && !VERSION_PATTERN.test(options.expectVersion)) throw new Error("--expect-version must be a release version such as 1.2.4");
  return options;
}

async function readBoundedText(response, maxBytes = MAX_LIVE_RESPONSE_BYTES) {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`response exceeds ${maxBytes}-byte limit`);
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new Error(`response exceeds ${maxBytes}-byte limit`);
    }
    return new TextDecoder("utf-8").decode(buffer);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`response exceeds ${maxBytes}-byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8").decode(combined);
}

async function fetchText(fetchImpl, url, timeoutMs, { maxBytes = MAX_LIVE_RESPONSE_BYTES, allowedOrigins } = {}) {
  const origins = allowedOrigins || [new URL(url).origin];
  const response = await fetchImpl(url, {
    method: "GET",
    redirect: "follow",
    cache: "no-store",
    headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(timeoutMs)
  });
  let finalOrigin = null;
  if (response.url) {
    finalOrigin = new URL(response.url).origin;
    if (!origins.includes(finalOrigin)) {
      await response.body?.cancel?.();
      throw new Error(`redirected across origins from ${origins[0]} to ${finalOrigin}`);
    }
  }
  return {
    status: response.status,
    finalOrigin,
    contentType: response.headers.get("content-type") || "",
    body: await readBoundedText(response, maxBytes)
  };
}

function extractMetaUrls(html, tagName, keyAttr, keyValue, valueAttr) {
  const tagPattern = tagName === "link" ? /<link\b[^>]*>/giu : /<meta\b[^>]*>/giu;
  const keyPattern = keyAttr === "rel" ? /\brel=(?:"([^"]*)"|'([^']*)')/iu : /\bproperty=(?:"([^"]*)"|'([^']*)')/iu;
  const valPattern = valueAttr === "href" ? /\bhref=(?:"([^"]*)"|'([^']*)')/iu : /\bcontent=(?:"([^"]*)"|'([^']*)')/iu;
  const matches = [];
  for (const [tag] of html.matchAll(tagPattern)) {
    const keyMatch = keyPattern.exec(tag);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    if (key !== keyValue) continue;
    const valMatch = valPattern.exec(tag);
    const value = valMatch?.[1] ?? valMatch?.[2];
    if (value !== undefined) matches.push(value);
  }
  return matches;
}

export async function observeLive({ url, apexUrl = "", full = false, expectedVersion, expectedHomepage = null, fetchImpl = fetch, timeoutMs = REQUEST_TIMEOUT_MS, now = () => Date.now() }) {
  const base = url.endsWith("/") ? url : `${url}/`;
  const canonicalOrigin = new URL(base).origin;
  const stamp = now();
  // A unique query string asks any CDN in front of the site for a fresh copy of VERSION.
  const versionUrl = new URL(`VERSION?live-check=${stamp}`, base).href;
  const [version, home] = await Promise.all([fetchText(fetchImpl, versionUrl, timeoutMs), fetchText(fetchImpl, base, timeoutMs)]);
  const observedVersion = version.status === 200 ? version.body.trim() : null;
  const failures = [];
  if (version.status !== 200) failures.push(`VERSION returned HTTP ${version.status}`);
  else if (observedVersion !== expectedVersion) failures.push(`served VERSION is ${JSON.stringify(observedVersion.slice(0, 40))}, expected ${expectedVersion}`);
  if (home.status !== 200) failures.push(`homepage returned HTTP ${home.status}`);
  else if (!/^text\/html\b/iu.test(home.contentType)) failures.push(`homepage content type is ${home.contentType || "missing"}`);

  const extra = {};
  if (full) {
    if (home.status === 200) {
      if (!extractMetaUrls(home.body, "link", "rel", "canonical", "href").includes(base)) {
        failures.push(`homepage missing canonical link for ${base}`);
      }
      if (!extractMetaUrls(home.body, "meta", "property", "og:url", "content").includes(base)) {
        failures.push(`homepage missing og:url metadata for ${base}`);
      }
    }
    const [secTxt, simulator, notFound, published] = await Promise.all([
      fetchText(fetchImpl, new URL(`.well-known/security.txt?live-check=${stamp}`, base).href, timeoutMs),
      fetchText(fetchImpl, new URL(`simulator.html?live-check=${stamp}`, base).href, timeoutMs),
      fetchText(fetchImpl, new URL(`__bounder-live-check-404-${stamp}__`, base).href, timeoutMs),
      // Visitors keep "/" in the cache in front of the site, and GitHub's ignores query strings, so
      // just after a deploy "/" can still be the old page. The same file under its own name is
      // seldom cached.
      expectedHomepage === null ? null : fetchText(fetchImpl, new URL(`index.html?live-check=${stamp}`, base).href, timeoutMs)
    ]);
    if (published && (published.status !== 200 || published.body !== expectedHomepage)) {
      failures.push("homepage does not match this checkout's index.html");
    }
    extra.security_txt_status = secTxt.status;
    extra.simulator_status = simulator.status;
    extra.not_found_status = notFound.status;
    if (secTxt.status !== 200) failures.push(`/.well-known/security.txt returned HTTP ${secTxt.status}`);
    else if (!/^text\/plain\b/iu.test(secTxt.contentType)) failures.push(`/.well-known/security.txt content type is ${secTxt.contentType || "missing"}`);
    else if (!/^Contact:\s+\S+/imu.test(secTxt.body) || !/^Canonical:\s+\S+/imu.test(secTxt.body)) {
      failures.push("/.well-known/security.txt missing required Contact or Canonical field");
    }
    if (simulator.status !== 200) failures.push(`/simulator.html returned HTTP ${simulator.status}`);
    else if (!/^text\/html\b/iu.test(simulator.contentType)) failures.push(`/simulator.html content type is ${simulator.contentType || "missing"}`);
    if (notFound.status !== 404) failures.push(`custom 404 probe returned HTTP ${notFound.status}, expected 404`);
    else if (!/^text\/html\b/iu.test(notFound.contentType)) failures.push(`custom 404 content type is ${notFound.contentType || "missing"}`);
  }

  if (apexUrl) {
    const apexTarget = apexUrl.endsWith("/") ? apexUrl : `${apexUrl}/`;
    const apexOrigin = new URL(apexTarget).origin;
    const apex = await fetchText(fetchImpl, apexTarget, timeoutMs, { allowedOrigins: [canonicalOrigin, apexOrigin] });
    extra.apex_status = apex.status;
    extra.apex_final_origin = apex.finalOrigin;
    if (apex.status !== 200) failures.push(`apex ${apexTarget} returned HTTP ${apex.status}`);
    else if (apex.finalOrigin && apex.finalOrigin !== canonicalOrigin) {
      failures.push(`apex ${apexTarget} resolved to ${apex.finalOrigin}, expected ${canonicalOrigin}`);
    }
  }

  return { observed_version: observedVersion, homepage_status: home.status, ...extra, failures };
}

export async function checkLive({
  url,
  apexUrl = "",
  full = false,
  expectedVersion,
  expectedHomepage = null,
  attempts = DEFAULT_ATTEMPTS,
  delayMs = DEFAULT_DELAY_MS,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((resolveSleep) => setTimeout(resolveSleep, ms)),
  now = () => Date.now()
}) {
  let last = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      last = await observeLive({ url, apexUrl, full, expectedVersion, expectedHomepage, fetchImpl, now });
    } catch (error) {
      last = { observed_version: null, homepage_status: null, failures: [`request failed: ${error.message}`] };
    }
    if (last.failures.length === 0) {
      return Object.freeze({ version: "bounder-live-check/v1", url, expected_version: expectedVersion, verified: true, attempts_used: attempt, ...last });
    }
    if (attempt < attempts) await sleep(delayMs);
  }
  return Object.freeze({ version: "bounder-live-check/v1", url, expected_version: expectedVersion, verified: false, attempts_used: attempts, ...last });
}

export async function runCheckLiveCli(args = process.argv.slice(2), logger = console, overrides = {}) {
  const options = parseCheckLiveArguments(args);
  const root = overrides.root || repositoryRoot;
  const expectedVersion = options.expectVersion || (await readFile(join(root, "VERSION"), "utf8")).trim();
  if (!VERSION_PATTERN.test(expectedVersion)) throw new Error("the local VERSION file does not hold a release version");
  // Pages can change without a new VERSION, so a full check compares the homepage as well. With
  // --expect-version the site is being held to some other publication than this checkout.
  const expectedHomepage = options.full && !options.expectVersion
    ? new TextDecoder("utf-8").decode(await readFile(join(root, "index.html")))
    : null;
  const result = await checkLive({
    url: options.url,
    apexUrl: options.apexUrl,
    full: options.full,
    expectedVersion,
    expectedHomepage,
    attempts: options.attempts,
    delayMs: options.delayMs,
    ...overrides
  });
  if (options.json) logger.log(JSON.stringify(result, null, 2));
  else if (result.verified) logger.log(`Live: ${options.url} serves VERSION ${expectedVersion} (attempt ${result.attempts_used}).`);
  else logger.log(`Not verified: ${options.url} after ${result.attempts_used} attempt(s): ${result.failures.join("; ")}`);
  return result;
}

/* c8 ignore start -- direct-entry failure plumbing is covered through the exported command API. */
if (isMainModule(import.meta.url)) {
  runCheckLiveCli().then((result) => {
    if (!result.verified) process.exitCode = 1;
  }, (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
/* c8 ignore stop */

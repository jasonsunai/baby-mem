const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const cachePath = path.resolve(__dirname, "../src/miniprogram/services/dataCache.ts");
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (parent?.filename === cachePath && request === "./logger") {
    return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const cache = require(cachePath);
Module._load = originalLoad;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

test.beforeEach(() => {
  cache.invalidateCacheByPrefix("");
});

test("fresh cache hit returns the stored value without loading again", async () => {
  let calls = 0;
  const loader = async () => ++calls;

  assert.equal(await cache.getCached("fresh", 1000, loader), 1);
  assert.equal(await cache.getCached("fresh", 1000, loader), 1);
  assert.equal(calls, 1);
});

test("expired value inside the SWR window returns stale immediately and refreshes in background", async () => {
  await cache.getCached("swr", 1000, async () => "old");
  cache.entries.swr.expiresAt = Date.now() - 1;
  const refresh = deferred();
  let revalidated = "";

  const result = await cache.getCached("swr", 1000, () => refresh.promise, {
    staleWhileRevalidateMs: 60_000,
    onRevalidated: (value) => { revalidated = value; }
  });

  assert.equal(result, "old");
  assert.ok(cache.entries.swr.inflight);
  refresh.resolve("new");
  await flushPromises();
  assert.equal(cache.entries.swr.value, "new");
  assert.equal(revalidated, "new");
});

test("concurrent SWR hits share one background loader", async () => {
  await cache.getCached("single-flight", 1000, async () => "old");
  cache.entries["single-flight"].expiresAt = Date.now() - 1;
  const refresh = deferred();
  let calls = 0;
  const loader = () => {
    calls += 1;
    return refresh.promise;
  };

  assert.equal(await cache.getCached("single-flight", 1000, loader, { staleWhileRevalidateMs: 60_000 }), "old");
  assert.equal(await cache.getCached("single-flight", 1000, loader, { staleWhileRevalidateMs: 60_000 }), "old");
  assert.equal(calls, 1);
  refresh.resolve("new");
  await flushPromises();
});

test("invalidating a key rejects its older in-flight result", async () => {
  const first = deferred();
  const firstCompletion = cache.getCached("summary:a", 1000, () => first.promise);
  cache.invalidateCache("summary:a");
  first.resolve("old");
  await assert.rejects(firstCompletion, (error) => error.code === "STALE_CACHE_RESULT");
  assert.equal(cache.getCachedEntry("summary:a"), undefined);

  assert.equal(await cache.getCached("summary:a", 1000, async () => "new"), "new");
  assert.equal(cache.getCachedEntry("summary:a").value, "new");
});

test("superseded in-flight requests adopt the newer request for the same key", async () => {
  const first = deferred();
  const second = deferred();
  const firstCompletion = cache.getCached("summary:adopt", 1000, () => first.promise);
  await flushPromises();
  cache.invalidateCache("summary:adopt");
  const secondCompletion = cache.getCached("summary:adopt", 1000, () => second.promise);
  await flushPromises();

  first.resolve("old");
  second.resolve("new");

  assert.equal(await firstCompletion, "new");
  assert.equal(await secondCompletion, "new");
  assert.equal(cache.getCachedEntry("summary:adopt").value, "new");
});

test("invalidating an unrelated key does not discard another key's in-flight result", async () => {
  await cache.getCached("summary:a", 1000, async () => "summary");
  const records = deferred();
  const completion = cache.getCached("records:b", 1000, () => records.promise);

  cache.invalidateCache("summary:a");
  records.resolve("records");

  assert.equal(await completion, "records");
  assert.equal(cache.getCachedEntry("records:b").value, "records");
});

test("background refresh errors keep stale data and invoke the opt-in error callback", async () => {
  await cache.getCached("error", 1000, async () => "old");
  cache.entries.error.expiresAt = Date.now() - 1;
  const refresh = deferred();
  let receivedError;

  assert.equal(await cache.getCached("error", 1000, () => refresh.promise, {
    staleWhileRevalidateMs: 60_000,
    onRevalidateError: (error) => { receivedError = error; }
  }), "old");
  const expected = new Error("offline");
  refresh.reject(expected);
  await flushPromises();

  assert.equal(cache.getCachedEntry("error").value, "old");
  assert.equal(receivedError, expected);
});

test("invalidated background refresh cannot invoke its stale error callback", async () => {
  await cache.getCached("stale-error", 1000, async () => "old");
  cache.entries["stale-error"].expiresAt = Date.now() - 1;
  const refresh = deferred();
  let errorCallbackCalls = 0;

  assert.equal(await cache.getCached("stale-error", 1000, () => refresh.promise, {
    staleWhileRevalidateMs: 60_000,
    onRevalidateError: () => { errorCallbackCalls += 1; }
  }), "old");
  cache.invalidateCache("stale-error");
  refresh.reject(new Error("obsolete permission failure"));
  await flushPromises();

  assert.equal(errorCallbackCalls, 0);
  assert.equal(cache.getCachedEntry("stale-error"), undefined);
});

test("force refresh bypasses fresh data and waits for the new value", async () => {
  await cache.getCached("force", 1000, async () => "old");
  const refresh = deferred();
  let settled = false;
  const completion = cache.getCached("force", 1000, () => refresh.promise, { forceRefresh: true }).then((value) => {
    settled = true;
    return value;
  });
  await flushPromises();
  assert.equal(settled, false);
  refresh.resolve("new");
  assert.equal(await completion, "new");
});

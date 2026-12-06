const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const {
  createPostWriteRefreshCoordinator,
  resetPostWriteRefreshCoordinator,
  schedulePostWriteRefresh
} = require(path.resolve(__dirname, "../src/miniprogram/utils/postWriteRefreshCoordinator.ts"));

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise; });
  return { promise, resolve };
}

async function flushTimers() {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setImmediate(resolve));
}

function handlers(calls, pending) {
  return {
    refreshDates: async (babySpaceId, dates) => {
      calls.push(["dates", babySpaceId, dates]);
      if (pending) await pending.promise;
    },
    refreshHome: async (babySpaceId) => {
      calls.push(["home", babySpaceId]);
      if (pending) await pending.promise;
    }
  };
}

test("writes inside the merge window produce one date batch and one home refresh", async () => {
  const coordinator = createPostWriteRefreshCoordinator({ delayMs: 0 });
  const calls = [];
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-15"], handlers(calls));
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-16", "2026-07-15"], handlers(calls));

  await flushTimers();

  assert.deepEqual(calls, [
    ["dates", "baby-a", ["2026-07-15", "2026-07-16"]],
    ["home", "baby-a"]
  ]);
});

test("writes during an in-flight batch collapse into one trailing refresh", async () => {
  const coordinator = createPostWriteRefreshCoordinator({ delayMs: 0 });
  const calls = [];
  const first = deferred();
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-14"], handlers(calls, first));
  await flushTimers();

  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-15"], handlers(calls));
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-16"], handlers(calls));
  first.resolve();
  await flushTimers();
  await flushTimers();

  assert.equal(calls.filter(([kind]) => kind === "home").length, 2);
  assert.deepEqual(calls.filter(([kind]) => kind === "dates").at(-1), ["dates", "baby-a", ["2026-07-15", "2026-07-16"]]);
});

test("different baby spaces keep independent merge and in-flight state", async () => {
  const coordinator = createPostWriteRefreshCoordinator({ delayMs: 0 });
  const calls = [];
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-15"], handlers(calls));
  schedulePostWriteRefresh(coordinator, "baby-b", ["2026-07-16"], handlers(calls));

  await flushTimers();

  assert.equal(calls.filter(([kind]) => kind === "home").length, 2);
  assert.deepEqual(new Set(calls.filter(([kind]) => kind === "home").map(([, babySpaceId]) => babySpaceId)), new Set(["baby-a", "baby-b"]));
});

test("reset cancels pending work and prevents an old in-flight tail", async () => {
  const coordinator = createPostWriteRefreshCoordinator({ delayMs: 0 });
  const calls = [];
  schedulePostWriteRefresh(coordinator, "baby-a", ["2026-07-15"], handlers(calls));
  resetPostWriteRefreshCoordinator(coordinator);

  await flushTimers();

  assert.deepEqual(calls, []);
});

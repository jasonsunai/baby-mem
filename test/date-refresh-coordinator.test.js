const assert = require("node:assert/strict");
const test = require("node:test");
const {
  beginDateRefresh,
  createDateRefreshCoordinator,
  currentDateRefreshDates,
  resetDateRefreshCoordinator
} = require("../src/miniprogram/utils/dateRefreshCoordinator.ts");

test("same-date later refresh supersedes only overlapping dates", () => {
  const coordinator = createDateRefreshCoordinator();
  resetDateRefreshCoordinator(coordinator, "baby-1");
  const first = beginDateRefresh(coordinator, "baby-1", ["2026-01-01", "2026-01-02"]);
  const second = beginDateRefresh(coordinator, "baby-1", ["2026-01-02"]);

  assert.deepEqual(currentDateRefreshDates(coordinator, first), ["2026-01-01"]);
  assert.deepEqual(currentDateRefreshDates(coordinator, second), ["2026-01-02"]);
});

test("runtime reset invalidates previous generation and clears date ownership", () => {
  const coordinator = createDateRefreshCoordinator();
  resetDateRefreshCoordinator(coordinator, "baby-a");
  const babyA = beginDateRefresh(coordinator, "baby-a", ["2026-01-02"]);

  resetDateRefreshCoordinator(coordinator, "baby-b");

  assert.deepEqual(currentDateRefreshDates(coordinator, babyA), []);
  assert.equal(coordinator.latestSeqByDate.size, 0);
});

test("beginning a refresh cannot change the runtime baby ownership", () => {
  const coordinator = createDateRefreshCoordinator();
  resetDateRefreshCoordinator(coordinator, "baby-b");

  const staleBabyA = beginDateRefresh(coordinator, "baby-a", ["2026-01-02"]);

  assert.deepEqual(currentDateRefreshDates(coordinator, staleBabyA), []);
  assert.equal(coordinator.babySpaceId, "baby-b");
});

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  beginHomeRequest,
  createHomeRequestCoordinator,
  invalidateHomeRequests,
  settleHomeRequest
} = require("../src/miniprogram/utils/homeRequestCoordinator.ts");

test("background inherits loading cleanup when it supersedes a foreground request", () => {
  const coordinator = createHomeRequestCoordinator();
  const retry = beginHomeRequest(coordinator, { babySpaceId: "baby-1", kind: "retry", ownsLoading: true });
  const background = beginHomeRequest(coordinator, { babySpaceId: "baby-1", kind: "background", ownsLoading: false });

  assert.equal(background.ownsLoading, true);
  assert.deepEqual(settleHomeRequest(coordinator, retry), { current: false, ownsLoading: false });
  assert.deepEqual(settleHomeRequest(coordinator, background), { current: true, ownsLoading: true });
});

test("latest same-baby request wins and a settled token cannot finish twice", () => {
  const coordinator = createHomeRequestCoordinator();
  const first = beginHomeRequest(coordinator, { babySpaceId: "baby-1", kind: "background", ownsLoading: false });
  const second = beginHomeRequest(coordinator, { babySpaceId: "baby-1", kind: "retry", ownsLoading: true });

  assert.deepEqual(settleHomeRequest(coordinator, first), { current: false, ownsLoading: false });
  assert.deepEqual(settleHomeRequest(coordinator, second), { current: true, ownsLoading: true });
  assert.deepEqual(settleHomeRequest(coordinator, second), { current: false, ownsLoading: false });
});

test("invalidation rejects requests from the previous baby", () => {
  const coordinator = createHomeRequestCoordinator();
  const babyA = beginHomeRequest(coordinator, { babySpaceId: "baby-a", kind: "retry", ownsLoading: true });

  invalidateHomeRequests(coordinator, "baby-b");

  assert.deepEqual(settleHomeRequest(coordinator, babyA), { current: false, ownsLoading: false });
});

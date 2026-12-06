const assert = require("node:assert/strict");
const test = require("node:test");
const { roundBreastDurationMinutes } = require("../src/miniprogram/utils/breastFeedDuration.ts");

test("亲喂计时不足1分钟记1分钟，超过1分钟满30秒向上取整", () => {
  assert.equal(roundBreastDurationMinutes(10), 1);
  assert.equal(roundBreastDurationMinutes(40), 1);
  assert.equal(roundBreastDurationMinutes(29), 1);
  assert.equal(roundBreastDurationMinutes(30), 1);
  assert.equal(roundBreastDurationMinutes(11 * 60 + 20), 11);
  assert.equal(roundBreastDurationMinutes(12 * 60 + 40), 13);
});

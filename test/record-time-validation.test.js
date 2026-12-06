const assert = require("node:assert/strict");
const test = require("node:test");

const {
  hasFutureRecordTime,
  recordHasOccurred,
  recordTimeErrorMessage
} = require("../src/miniprogram/utils/recordTimeValidation.ts");

const now = Date.parse("2026-08-02T08:00:00.000Z");

test("all record types detect a future start or end time", () => {
  const future = "2026-08-02T08:01:00.000Z";
  const past = "2026-08-02T07:59:00.000Z";

  for (const type of ["breastFeed", "bottleFeed", "diaper", "sleep", "weight", "height", "headCircumference", "other"]) {
    assert.equal(hasFutureRecordTime({ type, startTime: future }, now), true, type);
    assert.equal(hasFutureRecordTime({ type, startTime: past }, now), false, type);
  }
  assert.equal(hasFutureRecordTime({ type: "sleep", startTime: past, endTime: future }, now), true);
});

test("future and invalid interval records have not occurred", () => {
  assert.equal(recordHasOccurred({ startTime: "2026-08-02T08:01:00.000Z" }, now), false);
  assert.equal(recordHasOccurred({ startTime: "2026-08-02T07:00:00.000Z", endTime: null }, now), true);
  assert.equal(recordHasOccurred({ startTime: "2026-08-02T07:00:00.000Z", endTime: "2026-08-02T08:01:00.000Z" }, now), false);
  assert.equal(recordHasOccurred({ startTime: "2032-07-29T12:10:00.000Z", endTime: "2026-07-29T13:48:03.155Z" }, now), false);
  assert.equal(recordHasOccurred({ startTime: "bad" }, now), false);
});

test("record time cloud errors map to actionable messages", () => {
  assert.equal(recordTimeErrorMessage({ code: "INVALID_RECORD_TIME" }), "记录时间无效，请重新选择");
  assert.equal(recordTimeErrorMessage({ code: "INVALID_RECORD_TIME_RANGE" }), "结束时间不能早于开始时间");
  assert.equal(recordTimeErrorMessage({ code: "OTHER" }), "");
});

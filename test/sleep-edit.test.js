const assert = require("node:assert/strict");
const test = require("node:test");

const { buildSleepEditPatch, prepareSleepEdit } = require("../src/miniprogram/utils/sleepEdit.ts");

test("ongoing sleep edit defaults the end picker to the time the editor opens", () => {
  const now = Date.parse("2026-08-02T06:30:00.000Z");

  assert.deepEqual(
    prepareSleepEdit({ type: "sleep", startTime: "2026-08-02T05:30:00.000Z", endTime: null }, now),
    { ongoing: true, endTimestamp: now }
  );
});

test("continue timing saves the edited start and keeps the sleep open", () => {
  assert.deepEqual(buildSleepEditPatch({
    action: "continue",
    ongoing: true,
    startTimestamp: Date.parse("2026-08-02T05:30:00.000Z"),
    endTimestamp: Date.parse("2026-08-02T06:30:00.000Z"),
    note: "夜间睡眠"
  }), {
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: null,
    durationMinutes: 0,
    note: "夜间睡眠"
  });
});

test("finish and save uses the edited start and end times", () => {
  assert.deepEqual(buildSleepEditPatch({
    action: "finish",
    ongoing: true,
    startTimestamp: Date.parse("2026-08-02T05:30:00.000Z"),
    endTimestamp: Date.parse("2026-08-02T06:30:00.000Z"),
    note: "夜间睡眠"
  }), {
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: "2026-08-02T06:30:00.000Z",
    note: "夜间睡眠"
  });
});

test("completed sleep edit keeps its stored end time", () => {
  const endTimestamp = Date.parse("2026-08-02T06:30:00.000Z");

  assert.deepEqual(prepareSleepEdit({
    type: "sleep",
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: "2026-08-02T06:30:00.000Z"
  }, Date.parse("2026-08-02T08:00:00.000Z")), {
    ongoing: false,
    endTimestamp
  });
});

test("finishing sleep rejects an end time before the edited start time", () => {
  assert.throws(() => buildSleepEditPatch({
    action: "finish",
    ongoing: true,
    startTimestamp: Date.parse("2026-08-02T06:30:00.000Z"),
    endTimestamp: Date.parse("2026-08-02T05:30:00.000Z"),
    note: ""
  }), /结束时间不能早于开始时间/);
});

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  formatRecordRelativeTime,
  isFinishedDisplayRecord
} = require("../src/miniprogram/utils/displayTime.ts");

test("relative time for breast feed is based on feed end time", () => {
  const now = new Date("2026-07-02T13:00:00.000Z").getTime();

  assert.equal(
    formatRecordRelativeTime(
      {
        type: "breastFeed",
        startTime: "2026-07-02T12:00:00.000Z",
        breastLeftDurationMinutes: 10,
        breastRightDurationMinutes: 20
      },
      now
    ),
    "30 分钟前"
  );
});

test("real breast feed end time wins over active duration fallback", () => {
  const now = new Date("2026-07-02T13:00:00.000Z").getTime();

  assert.equal(
    formatRecordRelativeTime(
      {
        type: "breastFeed",
        startTime: "2026-07-02T12:00:00.000Z",
        endTime: "2026-07-02T12:35:00.000Z",
        breastLeftDurationMinutes: 10,
        breastRightDurationMinutes: 5
      },
      now
    ),
    "25 分钟前"
  );
});

test("relative time for ended sleep is based on sleep end time", () => {
  const now = new Date("2026-07-02T13:00:00.000Z").getTime();

  assert.equal(
    formatRecordRelativeTime(
      {
        type: "sleep",
        startTime: "2026-07-02T11:00:00.000Z",
        endTime: "2026-07-02T12:30:00.000Z",
        durationMinutes: 90
      },
      now
    ),
    "30 分钟前"
  );
});

test("instant records still use start time as their finished time", () => {
  const now = new Date("2026-07-02T13:00:00.000Z").getTime();

  assert.equal(
    formatRecordRelativeTime(
      {
        type: "diaper",
        startTime: "2026-07-02T12:15:00.000Z",
        diaperType: "pee"
      },
      now
    ),
    "45 分钟前"
  );
});

test("display record list excludes ongoing sleep", () => {
  assert.equal(isFinishedDisplayRecord({ type: "sleep", startTime: "2026-07-02T12:00:00.000Z", endTime: null }), false);
  assert.equal(isFinishedDisplayRecord({ type: "sleep", startTime: "2026-07-02T12:00:00.000Z", endTime: "2026-07-02T12:30:00.000Z" }), true);
  assert.equal(isFinishedDisplayRecord({ type: "breastFeed", startTime: "2026-07-02T12:00:00.000Z", durationMinutes: 20 }), true);
});

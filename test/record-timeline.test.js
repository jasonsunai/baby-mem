const assert = require("node:assert/strict");
const test = require("node:test");
const {
  beginHistoryLoad,
  buildRecordDayGroups,
  collectAffectedDates,
  formatDateTitle,
  formatMonthDayAge,
  invalidateHistoryLoad,
  isHistoryLoadCurrent,
  rebuildDayGroupTitles,
  recordTypeClass
} = require("../src/miniprogram/utils/recordTimeline.ts");

function deferred() {
  let resolve;
  const promise = new Promise((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

test("record timeline always creates today and yesterday but skips older empty days", () => {
  const records = [
    { id: "r1", type: "bottleFeed", startTime: "2026-07-09T23:30:00.000Z", amountMl: 90 }
  ];
  const groups = buildRecordDayGroups(records, {
    birthday: "2026-06-13",
    today: "2026-07-12",
    requiredDates: ["2026-07-12", "2026-07-11"]
  });
  assert.deepEqual(groups.map((group) => group.date), ["2026-07-12", "2026-07-11", "2026-07-10"]);
  assert.equal(groups[0].title, "7月12日·周日·0月29天·今天");
  assert.equal(groups[1].title.endsWith("·昨天"), true);
  assert.equal(groups[2].summary.bottleAmountMl, 90);
});

test("record timeline separates care summary and keeps sleep segment source id", () => {
  const groups = buildRecordDayGroups([
    { id: "b1", type: "breastFeed", startTime: "2026-07-11T16:10:00.000Z", durationMinutes: 20 },
    { id: "f1", type: "bottleFeed", startTime: "2026-07-11T17:00:00.000Z", amountMl: 80 },
    { id: "d1", type: "diaper", startTime: "2026-07-11T18:00:00.000Z", diaperType: "both" },
    { id: "s1", displayId: "s1:sleep:2026-07-12", sourceRecordId: "s1", type: "sleep", startTime: "2026-07-11T18:30:00.000Z", durationMinutes: 60 }
  ], { birthday: "2026-06-13", today: "2026-07-12", requiredDates: [] });
  assert.deepEqual(groups[0].summary, {
    breastFeedCount: 1,
    breastFeedMinutes: 20,
    bottleFeedCount: 1,
    bottleAmountMl: 80,
    sleepCount: 1,
    sleepMinutes: 60,
    peeCount: 1,
    poopCount: 1
  });
  assert.equal(groups[0].records[0].sourceRecordId, "s1");
});

test("historical month age uses the group date", () => {
  assert.equal(formatMonthDayAge("2026-01-31", "2026-02-28"), "1月0天");
  assert.equal(formatMonthDayAge("2024-02-29", "2024-03-29"), "1月0天");
  assert.equal(formatDateTitle("2026-07-10", "2026-06-13", "2026-07-12"), "7月10日·周五·0月27天");
});

test("affected dates include both ends of an edited cross-day sleep", () => {
  assert.deepEqual(
    collectAffectedDates(
      { type: "sleep", startTime: "2026-07-10T15:30:00.000Z", endTime: "2026-07-11T01:00:00.000Z" },
      { type: "sleep", startTime: "2026-07-11T15:30:00.000Z", endTime: "2026-07-12T01:00:00.000Z" }
    ),
    ["2026-07-10", "2026-07-11", "2026-07-12"]
  );
});

test("record display model maps every type to the main timeline class", () => {
  assert.equal(recordTypeClass({ type: "headCircumference" }), "record-head-circumference");
  assert.equal(recordTypeClass({ type: "height" }), "record-height");
  assert.equal(recordTypeClass({ type: "diaper", diaperType: "both" }), "record-both");
  assert.equal(recordTypeClass({ type: "other" }), "record-other");
  assert.equal(recordTypeClass({ type: "supplement" }), "record-supplement");
});

test("initial refresh rejects a deferred history result and clears loading state", async () => {
  const gate = { historySeq: 0, historyLoading: false };
  const request = deferred();
  const requestSeq = beginHistoryLoad(gate);
  const appended = [];
  const completion = request.promise.then((records) => {
    if (isHistoryLoadCurrent(gate, requestSeq)) appended.push(...records);
  });

  invalidateHistoryLoad(gate);
  request.resolve([{ id: "old-history" }]);
  await completion;

  assert.deepEqual(appended, []);
  assert.equal(gate.historyLoading, false);
});

test("home retry rebuilds existing day titles with the recovered birthday", () => {
  const groups = [{ date: "2026-07-12", title: "7月12日·周日·月龄未知·今天", records: [] }];

  const rebuilt = rebuildDayGroupTitles(groups, "2026-06-13", "2026-07-12");

  assert.equal(rebuilt[0].title, "7月12日·周日·0月29天·今天");
  assert.deepEqual(rebuilt[0].records, []);
});

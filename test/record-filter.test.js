const assert = require("node:assert/strict");
const test = require("node:test");
const {
  RECORD_FILTER_OPTIONS,
  deriveFilteredDayGroups,
  filterRecords,
  isFilterSelected,
  toggleRecordFilter
} = require("../src/miniprogram/utils/recordFilter.ts");

test("record filter defaults to all and toggles concrete options", () => {
  assert.deepEqual(toggleRecordFilter([], "breastFeed"), ["breastFeed"]);
  assert.equal(isFilterSelected(["breastFeed"], "all"), false);
  assert.equal(isFilterSelected(["breastFeed"], "breastFeed"), true);
  assert.deepEqual(toggleRecordFilter(["breastFeed"], "breastFeed"), []);
  assert.deepEqual(toggleRecordFilter(["breastFeed", "supplement"], "all"), []);
  assert.equal(RECORD_FILTER_OPTIONS.find((option) => option.key === "other").label, "简记");
  assert.equal(RECORD_FILTER_OPTIONS.at(-1).key, "supplement");
});

test("diaper both matches pee and poop without duplicate records", () => {
  const records = [
    { id: "pee", type: "diaper", diaperType: "pee" },
    { id: "poop", type: "diaper", diaperType: "poop" },
    { id: "both", type: "diaper", diaperType: "both" },
    { id: "supplement", type: "supplement", supplementType: "d3" }
  ];

  assert.deepEqual(filterRecords(records, ["pee"]).map((record) => record.id), ["pee", "both"]);
  assert.deepEqual(filterRecords(records, ["poop"]).map((record) => record.id), ["poop", "both"]);
  assert.deepEqual(filterRecords(records, ["pee", "poop"]).map((record) => record.id), ["pee", "poop", "both"]);
  assert.deepEqual(filterRecords(records, ["supplement"]).map((record) => record.id), ["supplement"]);
});

test("filtered day groups keep today and yesterday but hide older empty groups", () => {
  const groups = [
    { date: "2026-08-22", records: [{ id: "today", type: "other" }], summaryMetrics: [] },
    { date: "2026-08-21", records: [], summaryMetrics: [] },
    { date: "2026-08-20", records: [{ id: "bottle", type: "bottleFeed" }], summaryMetrics: [] }
  ];

  const result = deriveFilteredDayGroups(groups, ["supplement"], ["2026-08-22", "2026-08-21"]);
  assert.deepEqual(result.map((group) => group.date), ["2026-08-22", "2026-08-21"]);
  assert.deepEqual(result.map((group) => group.records), [[], []]);
});

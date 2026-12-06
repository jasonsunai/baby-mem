const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  areAllLayersOff,
  baseStepAxisRange,
  businessDate,
  buildDailyMilkStats,
  buildFeedIntervals,
  buildGrowthSeries,
  continuousMonthAge,
  isSleepOnly,
  normalizeFeedingDays,
  recentBusinessDates,
  sleepAxisRange,
  toggleLayerState
} = require("../src/miniprogram/shared/domain/chartData");

test("chart data contains only record and feeding utilities after reference migration", () => {
  const chartData = require("../src/miniprogram/shared/domain/chartData");
  for (const exportName of ["legacyLmsReference", "standardCurves", "percentileInterval"]) {
    assert.equal(Object.hasOwn(chartData, exportName), false);
  }
  assert.equal(fs.existsSync(path.join(__dirname, "../src/miniprogram/data/growthStandards.js")), false);
});

test("recent seven business days include today and use UTC+8 boundary", () => {
  assert.equal(businessDate("2026-07-22T15:59:59.999Z", 480), "2026-07-22");
  assert.equal(businessDate("2026-07-22T16:00:00.000Z", 480), "2026-07-23");
  assert.deepEqual(recentBusinessDates("2026-07-23T04:00:00.000Z", 480, 7), [
    "2026-07-17", "2026-07-18", "2026-07-19", "2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"
  ]);
});

test("feeding normalization clips cross-day and open sleep and merges overlaps", () => {
  const dates = ["2026-07-17", "2026-07-18", "2026-07-19", "2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"];
  const result = normalizeFeedingDays([
    { type: "sleep", startTime: "2026-07-21T14:00:00.000Z", endTime: "2026-07-21T18:00:00.000Z" },
    { type: "sleep", startTime: "2026-07-21T17:00:00.000Z", endTime: "2026-07-21T19:00:00.000Z" },
    { type: "sleep", startTime: "2026-07-22T18:00:00.000Z", endTime: null }
  ], "2026-07-23T04:00:00.000Z", 480, dates);

  const july21 = result.days.find((day) => day.date === "2026-07-21");
  const july22 = result.days.find((day) => day.date === "2026-07-22");
  const july23 = result.days.find((day) => day.date === "2026-07-23");
  assert.deepEqual(july21.sleep, [{ start: 1320, end: 1440 }]);
  assert.deepEqual(july22.sleep, [{ start: 0, end: 180 }]);
  assert.deepEqual(july23.sleep, [{ start: 120, end: 720 }]);
  assert.equal(july21.sleepMinutes, 120);
  assert.equal(july22.sleepMinutes, 180);
  assert.equal(july23.sleepMinutes, 600);
});

test("feeding records preserve breast intervals, bottle points and diaper semantics", () => {
  const dates = ["2026-07-17", "2026-07-18", "2026-07-19", "2026-07-20", "2026-07-21", "2026-07-22", "2026-07-23"];
  const result = normalizeFeedingDays([
    { type: "breastFeed", startTime: "2026-07-23T00:00:00.000Z", endTime: "2026-07-23T00:20:00.000Z", durationMinutes: 99 },
    { type: "breastFeed", startTime: "2026-07-23T01:00:00.000Z", durationMinutes: 15 },
    { type: "bottleFeed", startTime: "2026-07-23T02:00:00.000Z", amountMl: 90 },
    { type: "bottleFeed", startTime: "2026-07-23T02:30:00.000Z", amountMl: 30 },
    { type: "diaper", startTime: "2026-07-23T03:00:00.000Z", diaperType: "pee" },
    { type: "diaper", startTime: "2026-07-23T04:00:00.000Z", diaperType: "poop" },
    { type: "diaper", startTime: "2026-07-23T05:00:00.000Z", diaperType: "both" },
    { type: "sleep", startTime: "bad", endTime: "bad" }
  ], "2026-07-23T08:00:00.000Z", 480, dates);
  const day = result.days[6];

  assert.deepEqual(day.breast, [
    { start: 480, end: 500, durationMinutes: 20 },
    { start: 540, end: 555, durationMinutes: 15 }
  ]);
  assert.deepEqual(day.bottle, [{ minute: 600, amountMl: 90 }, { minute: 630, amountMl: 30 }]);
  assert.deepEqual(day.diapers.map((item) => item.type), ["pee", "poop", "both"]);
  assert.equal(day.breastMinutes, 35);
  assert.equal(day.bottleMl, 120);
  assert.equal(day.feedCount, 4);
  assert.equal(day.diaperCount, 3);
  assert.equal(result.summary.feedCount, 4 / 7);
  assert.equal(result.summary.diaperCount, 3 / 7);
  assert.equal(result.invalidCount, 1);
});

test("feed intervals stay within each natural day and assign the whole night to its starting date", () => {
  const days = [
    {
      date: "2026-07-22",
      dateLabel: "7/22",
      breast: [{ start: 540 }, { start: 1260 }],
      bottle: [{ minute: 720 }, { minute: 1380 }]
    },
    {
      date: "2026-07-23",
      dateLabel: "7/23",
      breast: [{ start: 120 }, { start: 600 }],
      bottle: [{ minute: 240 }]
    },
    { date: "2026-07-24", dateLabel: "7/24", breast: [], bottle: [] }
  ];
  const dayWindow = { startMinute: 480, endMinute: 1200 };

  const all = buildFeedIntervals(days, "all", dayWindow);
  assert.deepEqual(all[1], {
    date: "2026-07-23",
    dateLabel: "7/23",
    count: 2,
    minMinutes: 120,
    maxMinutes: 360,
    avgMinutes: 240
  });

  const daytime = buildFeedIntervals(days, "day", dayWindow);
  assert.deepEqual(daytime[0], {
    date: "2026-07-22",
    dateLabel: "7/22",
    count: 1,
    minMinutes: 180,
    maxMinutes: 180,
    avgMinutes: 180
  });

  const night = buildFeedIntervals(days, "night", dayWindow);
  assert.deepEqual(night[0], {
    date: "2026-07-22",
    dateLabel: "7/22",
    count: 3,
    minMinutes: 120,
    maxMinutes: 180,
    avgMinutes: 140
  });
  assert.equal(night[1].count, 0);
  assert.equal(night[1].avgMinutes, null);
});

test("daily milk stats summarize each feed and ignore missing or non-positive values", () => {
  const stats = buildDailyMilkStats([{
    date: "2026-07-23",
    dateLabel: "7/23",
    breast: [{ durationMinutes: 10 }, { durationMinutes: 20 }, { durationMinutes: 0 }, { durationMinutes: null }],
    bottle: [{ amountMl: 60 }, { amountMl: 120 }, { amountMl: null }]
  }]);

  assert.deepEqual(stats[0].breast, { count: 2, min: 10, max: 20, avg: 15 });
  assert.deepEqual(stats[0].bottle, { count: 2, min: 60, max: 120, avg: 90 });
  assert.deepEqual(buildDailyMilkStats([{ date: "2026-07-24", breast: [], bottle: [] }])[0].breast, {
    count: 0,
    min: null,
    max: null,
    avg: null
  });
});

test("BMI pairs only latest height and weight from same business day", () => {
  const series = buildGrowthSeries([
    { _id: "w1", type: "weight", startTime: "2026-07-20T00:00:00.000Z", weightKg: 7 },
    { _id: "w2", type: "weight", startTime: "2026-07-20T01:00:00.000Z", weightKg: 7.2 },
    { _id: "h1", type: "height", startTime: "2026-07-20T02:00:00.000Z", heightCm: 65 },
    { _id: "h2", type: "height", startTime: "2026-07-21T02:00:00.000Z", heightCm: 66 },
    { _id: "invalid", type: "weight", startTime: "bad", weightKg: -1 }
  ], "2026-01-20", 480);

  assert.equal(series.bmi.length, 1);
  assert.equal(series.bmi[0].date, "2026-07-20");
  assert.ok(Math.abs(series.bmi[0].value - 7.2 / .65 ** 2) < 1e-9);
  assert.equal(series.weight.length, 2);
});

test("month age rejects future birthday and keeps continuous calendar age", () => {
  assert.equal(continuousMonthAge("2026-08-01", "2026-07-23T04:00:00.000Z", 480), null);
  assert.equal(continuousMonthAge("2026-01-23", "2026-07-23T04:00:00.000Z", 480), 6);
});

test("sleep right axis always spans 0 to 24 hours with hourly steps", () => {
  assert.deepEqual(sleepAxisRange([{ sleepMinutes: 17 * 60 }, { sleepMinutes: 8 * 60 }]), {
    min: 0,
    max: 24,
    step: 1
  });
});

test("feeding layer state remains independent", () => {
  let layers = { sleep: true, feed: true, diaper: true };
  layers = toggleLayerState(layers, "feed");
  layers = toggleLayerState(layers, "diaper");
  assert.equal(isSleepOnly(layers), true);
  layers = toggleLayerState(layers, "sleep");
  assert.equal(areAllLayersOff(layers), true);
  layers = toggleLayerState(layers, "feed");
  assert.equal(isSleepOnly(layers), false);
});

test("baseStepAxisRange keeps 100ml per cell for daily bottle totals", () => {
  assert.deepEqual(baseStepAxisRange([0, 0, 0], 100, 6), { min: 0, max: 600, step: 100 });
  assert.deepEqual(baseStepAxisRange([320, 500, 410], 100, 6), { min: 0, max: 600, step: 100 });
  assert.deepEqual(baseStepAxisRange([700], 100, 6), { min: 0, max: 1200, step: 200 });
  assert.deepEqual(baseStepAxisRange([601], 100, 6), { min: 0, max: 1200, step: 200 });
  assert.deepEqual(baseStepAxisRange([], 100, 6), { min: 0, max: 600, step: 100 });
});

test("feeding chart maps 24 hours to the top and uses positive interval heights", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/miniprogram/components/feeding-chart/index.ts"), "utf8");
  assert.match(source, /top \+ \(1440 - minute\) \/ 1440 \* plotHeight/);
  assert.match(source, /Math\.min\(startY, endY\)/);
  assert.match(source, /Math\.abs\(endY - startY\)/);
});

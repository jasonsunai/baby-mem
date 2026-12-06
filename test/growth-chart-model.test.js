const assert = require("node:assert/strict");
const test = require("node:test");
const { buildGrowthSeries } = require("../src/miniprogram/shared/domain/chartData");
const { addCalendarMonths, addDays } = require("../src/miniprogram/shared/domain/growthAge");
const { DISCLAIMER, buildPretermGrowthChartModel } = require("../src/miniprogram/shared/domain/growthChartModel");

const baby = { id: "b1", name: "安安", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224 };

test("preterm chart model combines five Fenton and seven post-50-week curves without joining sources", () => {
  const model = buildPretermGrowthChartModel({
    baby,
    metric: "weight",
    points: [{ id: "p1", date: "2024-01-01", startTime: "2023-12-31T16:00:00.000Z", value: 1.5 }],
    standardKey: "who2006"
  });
  assert.equal(model.userSeries[0].axisPositionDays, 0);
  assert.equal(model.standardSegments.filter((curve) => curve.source === "fenton2025").length, 5);
  assert.equal(model.standardSegments.filter((curve) => curve.source === "who2006").length, 7);
  assert.ok(model.standardSegments.every((curve) => new Set(curve.points.map((point) => point.axisPositionDays)).size > 0));
  assert.deepEqual(model.xAxis.ticks.slice(0, 3).map((tick) => tick.label), ["PMA 8月", "PMA 9月", "0月"]);
  assert.ok(model.boundaries.some((item) => item.type === "reference-switch"));
  assert.ok(model.notes.includes("PMA≤50周采用Fenton 2025数据"));
  assert.ok(model.notes.includes(DISCLAIMER));
  assert.match(model.latestPercentile.text, /^约P/);
});

test("PMA 50-week boundary uses Fenton through the boundary and starts selected standard the next day", () => {
  const atBoundary = buildPretermGrowthChartModel({
    baby,
    metric: "weight",
    points: [{ id: "p50", date: addDays(baby.birthday, 126), value: 4 }],
    standardKey: "who2006"
  });
  const fentonLastDays = atBoundary.standardSegments
    .filter((curve) => curve.source === "fenton2025")
    .flatMap((curve) => curve.points.map((point) => point.axisPositionDays));
  const whoFirstDays = atBoundary.standardSegments
    .filter((curve) => curve.source === "who2006")
    .flatMap((curve) => curve.points.map((point) => point.axisPositionDays));
  assert.equal(Math.max(...fentonLastDays), 126);
  assert.equal(Math.min(...whoFirstDays), 127);
  assert.equal(Object.hasOwn(atBoundary.latestPercentile, "approximate"), true);

  const afterBoundary = buildPretermGrowthChartModel({
    baby,
    metric: "weight",
    points: [{ id: "p50-next", date: addDays(baby.birthday, 127), value: 4 }],
    standardKey: "who2006"
  });
  assert.equal(Object.hasOwn(afterBoundary.latestPercentile, "approximate"), false);
});

test("preterm BMI has no Fenton segment but resumes selected standard after PMA 50 weeks", () => {
  const model = buildPretermGrowthChartModel({ baby, metric: "bmi", points: [], standardKey: "nhc" });
  assert.equal(model.standardSegments.some((curve) => curve.source === "fenton2025"), false);
  assert.equal(model.standardSegments.filter((curve) => curve.source === "nhc2025").length, 7);
  assert.equal(model.latestPercentile.text, "--");
  assert.ok(model.notes.includes("PMA≤50周暂无Fenton BMI标准，仅显示宝宝数据"));
});

test("unknown sex never guesses a standard and pre-birth points are removed", () => {
  const model = buildPretermGrowthChartModel({
    baby: { ...baby, gender: "unknown" },
    metric: "head",
    points: [{ id: "bad", date: "2023-12-31", value: 29 }],
    standardKey: "who2006"
  });
  assert.equal(model.userSeries.length, 0);
  assert.equal(model.standardSegments.length, 0);
  assert.equal(model.genderHint, "请先完善宝宝性别以查看标准曲线");
});

test("chart splits corrected and chronological reference segments at corrected 24 months", () => {
  const estimatedTermDate = addDays(baby.birthday, 56);
  const corrected24Date = addCalendarMonths(estimatedTermDate, 24);
  const model = buildPretermGrowthChartModel({
    baby,
    metric: "height",
    points: [{ id: "late", date: addCalendarMonths(corrected24Date, 3), value: 90 }],
    standardKey: "nhc"
  });
  const postFenton = model.standardSegments.filter((curve) => curve.source === "nhc2025");
  assert.ok(postFenton.some((curve) => curve.ageMode === "corrected"));
  assert.ok(postFenton.some((curve) => curve.ageMode === "chronological"));
  assert.ok(model.boundaries.some((item) => item.type === "age-mode-switch" && item.label === "改用实际年龄"));
});

test("both standards and all metrics keep corrected and chronological segments internally ordered after 24 months", () => {
  const estimatedTermDate = addDays(baby.birthday, 56);
  const lateDate = addCalendarMonths(estimatedTermDate, 27);
  const values = { weight: 10, height: 90, head: 47, bmi: 15 };
  for (const standardKey of ["who2006", "nhc"]) {
    for (const metric of ["weight", "height", "head", "bmi"]) {
      const model = buildPretermGrowthChartModel({
        baby,
        metric,
        points: [{ id: `${standardKey}-${metric}`, date: lateDate, value: values[metric] }],
        standardKey
      });
      assert.equal(model.standardSegments.filter((curve) => curve.ageMode === "corrected").length, 7);
      assert.equal(model.standardSegments.filter((curve) => curve.ageMode === "chronological").length, 7);
      for (const curve of model.standardSegments) {
        assert.ok(curve.points.every((point, index) => index === 0 || point.axisPositionDays > curve.points[index - 1].axisPositionDays));
      }
    }
  }
});

test("both selected standards produce valid 5-to-7-line segments for every growth metric", () => {
  for (const standardKey of ["who2006", "nhc"]) {
    for (const metric of ["weight", "height", "head", "bmi"]) {
      const model = buildPretermGrowthChartModel({ baby, metric, points: [], standardKey });
      const fenton = model.standardSegments.filter((curve) => curve.source === "fenton2025");
      const later = model.standardSegments.filter((curve) => curve.source !== "fenton2025");
      assert.equal(fenton.length, metric === "bmi" ? 0 : 5, `${standardKey}/${metric} Fenton count`);
      assert.equal(later.length, 7, `${standardKey}/${metric} later count`);
      for (const curve of model.standardSegments) {
        assert.ok(curve.points.length > 0);
        assert.ok(curve.points.every((point, index) => Number.isFinite(point.value) && point.axisPositionDays >= 0 && (index === 0 || point.axisPositionDays > curve.points[index - 1].axisPositionDays)));
      }
    }
  }
});

test("day-axis conversion deduplicates WHO 13-week and 3-month points instead of drawing a vertical jump", () => {
  const model = buildPretermGrowthChartModel({ baby, metric: "weight", points: [], standardKey: "who2006" });
  const curve = model.standardSegments.find((item) => item.key === "who2006-corrected-p159");
  const pointsAtTransition = curve.points.filter((point) => point.axisPositionDays === 146);
  assert.deepEqual(pointsAtTransition, [{ axisPositionDays: 146, value: 5.2 }]);
});

test("empty, single, multiple and repeated-date growth records remain valid and time ordered", () => {
  const empty = buildPretermGrowthChartModel({ baby, metric: "weight", points: [], standardKey: "who2006" });
  assert.equal(empty.userSeries.length, 0);

  const raw = [
    { _id: "later-same-day", type: "weight", startTime: "2024-01-15T08:00:00.000Z", weightKg: 1.8 },
    { _id: "birth", type: "weight", startTime: "2024-01-01T08:00:00.000Z", weightKg: 1.5 },
    { _id: "earlier-same-day", type: "weight", startTime: "2024-01-15T07:00:00.000Z", weightKg: 1.7 }
  ];
  const points = buildGrowthSeries(raw, baby.birthday).weight;
  const model = buildPretermGrowthChartModel({ baby, metric: "weight", points, standardKey: "who2006" });
  assert.deepEqual(model.userSeries.map((point) => point.value), [1.5, 1.7, 1.8]);
  assert.deepEqual(model.userSeries.map((point) => point.axisPositionDays), [0, 14, 14]);
  assert.equal(model.latestPercentile.text.length > 0, true);
});

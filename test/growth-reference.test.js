const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  buildPercentileCurves,
  getGrowthReference,
  interpolateReferenceRow,
  measurementPercentile,
  referenceSourceOptions
} = require("../src/miniprogram/shared/domain/growthReference");

test("growth reference avoids Array.prototype.at for older WebViews", () => {
  const source = fs.readFileSync(path.join(__dirname, "../src/miniprogram/shared/domain/growthReference.js"), "utf8");
  assert.doesNotMatch(source, /\.at\(/);
});

test("reference lookup selects source metric and baby gender", () => {
  const reference = getGrowthReference("nhc", "head", "female");
  assert.equal(reference.sourceLabel, "卫健委2022年儿童生长标准");
  assert.equal(reference.maxMonth, 36);
  assert.equal(getGrowthReference("nhc", "head", "unknown"), null);
});

test("source options change only the NHC head label", () => {
  assert.deepEqual(referenceSourceOptions("weight").map((item) => item.label), [
    "世卫组织2006年儿童生长标准",
    "卫健委2025年喂养评估指南"
  ]);
  assert.equal(referenceSourceOptions("head")[1].label, "卫健委2022年儿童生长标准");
});

test("curves preserve supplied values and stop at the source age range", () => {
  const reference = getGrowthReference("nhc", "weight", "male");
  const curves = buildPercentileCurves(reference, 48);
  assert.deepEqual(curves.map((curve) => curve.label), [
    "P0.1", "P2.3", "P15.9", "P50", "P84.1", "P97.7", "P99.9"
  ]);
  assert.equal(curves[3].points.at(-1).monthAge, 36);
  assert.equal(curves[3].points.at(-1).value, 14.3);
});

test("sparse head rows add an interpolated endpoint at the visible month", () => {
  const reference = getGrowthReference("nhc", "head", "male");
  const curves = buildPercentileCurves(reference, 25);
  assert.equal(curves[3].points.at(-1).monthAge, 25);
});

test("height and BMI curves retain both ordered 24-month boundary endpoints", () => {
  const cases = [
    ["who2006", "height", "female", 86.4, 85.7],
    ["who2006", "bmi", "male", 15.7, 16],
    ["nhc", "height", "female", 86.4, 85.7],
    ["nhc", "bmi", "male", 15.7, 16]
  ];

  for (const [standard, metric, gender, lying, standing] of cases) {
    const median = buildPercentileCurves(getGrowthReference(standard, metric, gender), 25)[3].points;
    assert.deepEqual(
      median.filter((point) => point.monthAge === 24),
      [{ monthAge: 24, value: lying }, { monthAge: 24, value: standing }],
      `${standard} ${metric} retains lying then standing values at 24 months`
    );
  }
});

test("weight and head curves retain a single 24-month endpoint", () => {
  for (const [standard, metric, gender] of [["who2006", "weight", "male"], ["nhc", "head", "female"]]) {
    const median = buildPercentileCurves(getGrowthReference(standard, metric, gender), 25)[3].points;
    assert.equal(median.filter((point) => point.monthAge === 24).length, 1, `${standard} ${metric} has one 24-month point`);
  }
});

test("height and BMI retain lying data before 24 months then switch exactly at 24 months", () => {
  const cases = [
    ["who2006", "height", "female", 85.95, 85.7],
    ["who2006", "bmi", "male", 15.75, 16],
    ["nhc", "height", "female", 85.95, 85.7],
    ["nhc", "bmi", "male", 15.75, 16]
  ];

  for (const [standard, metric, gender, before24, at24] of cases) {
    const reference = getGrowthReference(standard, metric, gender);
    assert.equal(interpolateReferenceRow(reference, 23.5)[7], before24, `${standard} ${metric} uses lying data at 23.5 months`);
    assert.equal(interpolateReferenceRow(reference, 24)[7], at24, `${standard} ${metric} uses standing data at 24 months`);
  }
});

test("weight and head retain their unchanged interpolation around 24 months", () => {
  assert.equal(interpolateReferenceRow(getGrowthReference("who2006", "weight", "male"), 23.5)[7], 12.1);
  assert.equal(interpolateReferenceRow(getGrowthReference("nhc", "head", "female"), 23.5)[7], 47.25);
});

test("WHO LMS median returns P50 and tails retain decimal precision", () => {
  const reference = getGrowthReference("who2006", "weight", "male");
  const [, l, m, s] = reference.rows[0];
  const atMinus3 = m * Math.pow(1 + l * s * -3, 1 / l);
  assert.equal(measurementPercentile(reference, 0, 3.3464).text, "约 P50");
  assert.equal(measurementPercentile(reference, 0, atMinus3).text, "约 P0.1");
});

test("WHO LMS theoretical plus and minus three SD remain on percentile boundaries", () => {
  const reference = getGrowthReference("who2006", "weight", "female");
  const [, l, m, s] = reference.rows[0];
  const atMinus3 = m * Math.pow(1 + l * s * -3, 1 / l);
  const atPlus3 = m * Math.pow(1 + l * s * 3, 1 / l);
  assert.equal(measurementPercentile(reference, 0, atMinus3).text, "约 P0.1");
  assert.equal(measurementPercentile(reference, 0, atPlus3).text, "约 P99.9");
});

test("NHC interpolation returns an approximate percentile between SD curves", () => {
  const reference = getGrowthReference("nhc", "weight", "male");
  const result = measurementPercentile(reference, 6, (7.9 + 8.8) / 2);
  assert.equal(result.text, "约 P69");
  assert.ok(result.z > 0 && result.z < 1);
});

test("percentile calculation rejects overflow and does not extrapolate beyond three SD", () => {
  const reference = getGrowthReference("nhc", "weight", "male");
  assert.equal(measurementPercentile(reference, 6, 5).text, "低于 P0.1");
  assert.equal(measurementPercentile(reference, 6, 12).text, "高于 P99.9");
  assert.equal(measurementPercentile(reference, 37, 14).text, "超出标准年龄范围");
  assert.equal(measurementPercentile(null, 6, 8).text, "--");
});

const assert = require("node:assert/strict");
const test = require("node:test");
const runtimeData = require("../src/miniprogram/data/fenton2025GrowthReference");
const {
  buildFentonCurves,
  fentonMeasurementPercentile,
  fentonValuesAt,
  getFentonReference,
  interpolateRows
} = require("../src/miniprogram/shared/domain/fentonGrowthReference");

test("Fenton runtime data carries its dataset version and source checksum", () => {
  assert.equal(runtimeData.metadata.datasetId, "qibaoji_fenton2025_v1");
  assert.equal(runtimeData.metadata.version, "1.0.0");
  assert.match(runtimeData.metadata.sourceSha256, /^[a-f0-9]{64}$/);
  assert.equal(runtimeData.metadata.logicalRows, 270);
  assert.equal(runtimeData.metadata.measurementPoints, 810);
  assert.deepEqual(runtimeData.percentiles.map((item) => item.id), ["P3", "P10", "P50", "P90", "P97"]);
});

test("Fenton runtime data covers both sexes, three metrics and every week from PMA 24 through 50", () => {
  for (const gender of ["male", "female"]) {
    for (const metric of ["weight", "length", "head_circumference"]) {
      const curves = runtimeData.curves[gender][metric];
      assert.deepEqual(Object.keys(curves), ["P3", "P10", "P50", "P90", "P97"]);
      for (const rows of Object.values(curves)) {
        assert.equal(rows.length, 27);
        assert.deepEqual(rows.map((row) => row[0]), Array.from({ length: 27 }, (_, index) => 24 + index));
      }
    }
  }
});

test("male and female references remain distinct and selected by gender", () => {
  for (const metric of ["weight", "height", "head"]) {
    const male = getFentonReference("male", metric);
    const female = getFentonReference("female", metric);
    const maleMedian = fentonValuesAt(male, 32)[2].value;
    const femaleMedian = fentonValuesAt(female, 32)[2].value;
    assert.notEqual(maleMedian, femaleMedian, metric);
  }
});

test("Fenton reference maps height to length and interpolates exact days", () => {
  const height = getFentonReference("female", "height");
  assert.equal(height.metric, "length");
  assert.equal(height.unit, "cm");
  const rows = height.curves.P50;
  assert.equal(interpolateRows(rows, 24), 30.2);
  assert.equal(interpolateRows(rows, 24.5), (rows[0][1] + rows[1][1]) / 2);
  assert.equal(getFentonReference("unknown", "height"), null);
  assert.equal(getFentonReference("male", "bmi"), null);
});

test("Fenton curves start at birth GA and stop at PMA 50 weeks", () => {
  const reference = getFentonReference("male", "weight");
  const curves = buildFentonCurves(reference, 32 * 7 + 3, 200);
  assert.equal(curves.length, 5);
  assert.ok(curves.every((curve) => curve.points[0].axisPositionDays === 0));
  assert.ok(curves.every((curve) => curve.points.at(-1).axisPositionDays === 350 - (32 * 7 + 3)));
  assert.deepEqual(curves.map((curve) => curve.label), ["P3", "P10", "P50", "P90", "P97"]);
});

test("Fenton clipping is exact for every supported preterm gestational day", () => {
  const reference = getFentonReference("female", "head");
  for (let gestationalAgeDays = 28 * 7; gestationalAgeDays < 37 * 7; gestationalAgeDays += 1) {
    const curves = buildFentonCurves(reference, gestationalAgeDays, 500);
    assert.equal(curves.length, 5);
    assert.ok(curves.every((curve) => curve.points[0].axisPositionDays === 0));
    assert.ok(curves.every((curve) => curve.points[curve.points.length - 1].axisPositionDays === 350 - gestationalAgeDays));
  }
});

test("daily Fenton interpolation stays finite and percentile ordered across the full source range", () => {
  for (const gender of ["male", "female"]) {
    for (const metric of ["weight", "height", "head"]) {
      const reference = getFentonReference(gender, metric);
      for (let pmaDays = 24 * 7; pmaDays <= 50 * 7; pmaDays += 1) {
        const values = fentonValuesAt(reference, pmaDays / 7).map((item) => item.value);
        assert.ok(values.every(Number.isFinite));
        assert.ok(values.every((value, index) => index === 0 || value >= values[index - 1]));
      }
    }
  }
});

test("Fenton percentile is bounded and clearly approximate", () => {
  const reference = getFentonReference("female", "weight");
  const values = fentonValuesAt(reference, 32);
  assert.equal(fentonMeasurementPercentile(reference, 32, values[0].value - 0.01).text, "≤P3");
  assert.equal(fentonMeasurementPercentile(reference, 32, values[4].value + 0.01).text, "≥P97");
  const median = fentonMeasurementPercentile(reference, 32, values[2].value);
  assert.equal(median.text, "约P50");
  assert.equal(median.approximate, true);
  assert.ok(Math.abs(median.z) < 1e-12);
});

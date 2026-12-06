const assert = require("node:assert/strict");
const test = require("node:test");
const { curveDefinitions, standards } = require("../src/miniprogram/data/growthReferenceStandards");

const labels = ["P0.1", "P2.3", "P15.9", "P50", "P84.1", "P97.7", "P99.9"];

function rowAt(reference, ageMonths) {
  return reference.rows.find((row) => row[0] === ageMonths);
}

test("growth standards expose the unified seven percentile curves", () => {
  assert.deepEqual(curveDefinitions.map((item) => item.label), labels);
  assert.deepEqual(curveDefinitions.map((item) => item.z), [-3, -2, -1, 0, 1, 2, 3]);
});

test("WHO 2006 data preserve weekly rows, LMS values and source SD columns", () => {
  const maleWeight = standards.who2006.metrics.weight.male;
  assert.equal(standards.who2006.defaultLabel, "世卫组织2006年儿童生长标准");
  assert.equal(maleWeight.maxMonth, 60);
  assert.deepEqual(rowAt(maleWeight, 0), [
    0, 0.3487, 3.3464, 0.14602, 2.1, 2.5, 2.9, 3.3, 3.9, 4.4, 5
  ]);
  assert.ok(maleWeight.rows.some((row) => row[0] === 7 / 30.4375));
  assert.ok(maleWeight.rows.every((row, index, rows) => index === 0 || row[0] > rows[index - 1][0]));
});

test("WHO height switches to standing-height data at 24 months", () => {
  const femaleHeight = standards.who2006.metrics.height.female;
  assert.deepEqual(rowAt(femaleHeight, 24).slice(4), [76, 79.3, 82.5, 85.7, 88.9, 92.2, 95.4]);
});

test("NHC 2025 data cover weight height and BMI through 36 months", () => {
  const metrics = standards.nhc.metrics;
  assert.equal(metrics.weight.sourceLabel, "卫健委2025年喂养评估指南");
  assert.equal(metrics.height.sourceLabel, "卫健委2025年喂养评估指南");
  assert.equal(metrics.bmi.sourceLabel, "卫健委2025年喂养评估指南");
  assert.deepEqual(rowAt(metrics.weight.male, 36).slice(4), [10, 11.3, 12.7, 14.3, 16.2, 18.3, 20.7]);
  assert.equal(metrics.weight.male.maxMonth, 36);
});

test("NHC head data use the 2022 B.11 and B.12 tables", () => {
  const head = standards.nhc.metrics.head;
  assert.equal(head.sourceLabel, "卫健委2022年儿童生长标准");
  assert.deepEqual(rowAt(head.male, 0).slice(4), [30.4, 31.7, 33, 34.3, 35.6, 36.9, 38.3]);
  assert.deepEqual(head.male.rows.filter((row) => row[0] > 24).map((row) => row[0]), [27, 30, 33, 36]);
});

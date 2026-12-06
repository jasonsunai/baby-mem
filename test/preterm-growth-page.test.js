const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, "..", relativePath), "utf8");
}

test("baby profile creation and editors expose week-day gestational age controls", () => {
  const onboardingTs = read("src/miniprogram/pages/onboarding/index.ts");
  const onboardingWxml = read("src/miniprogram/pages/onboarding/index.wxml");
  const babyListTs = read("src/miniprogram/pages/babyList/index.ts");
  const babyListWxml = read("src/miniprogram/pages/babyList/index.wxml");
  const mineTs = read("src/miniprogram/pages/mine/index.ts");
  const mineWxml = read("src/miniprogram/pages/mine/index.wxml");

  assert.match(onboardingTs, /gestationalAgeDays: data\.gestationalAgeWeeks \* 7 \+ data\.gestationalAgeExtraDays/);
  assert.match(onboardingWxml, /出生胎龄/);
  assert.match(onboardingWxml, /data-type="term"/);
  assert.match(onboardingWxml, /data-type="preterm"/);
  assert.doesNotMatch(onboardingWxml, /<picker\b/);

  for (const source of [babyListTs, mineTs]) {
    assert.match(source, /修改出生胎龄会重新计算全部历史成长曲线/);
    assert.match(source, /gestationalAgeDays/);
    assert.match(source, /胎龄待补充/);
  }
  assert.match(babyListWxml, /editGestationalAgeColumns/);
  assert.match(mineWxml, /editGestationalAgeColumns/);
});

test("growth page selects independent preterm model and passes day-axis model to canvas", () => {
  const pageTs = read("src/miniprogram/pages/charts/index.ts");
  const pageWxml = read("src/miniprogram/pages/charts/index.wxml");
  const componentTs = read("src/miniprogram/components/growth-chart/index.ts");

  assert.match(pageTs, /isPretermGestationalAge\(baby\.gestationalAgeDays\)/);
  assert.match(pageTs, /buildPretermGrowthChartModel/);
  assert.match(pageTs, /profileKey/);
  assert.match(pageTs, /growthRecords/);
  assert.match(pageWxml, /x-mode="\{\{growthXMode\}\}"/);
  assert.match(pageWxml, /x-ticks="\{\{growthXTicks\}\}"/);
  assert.match(pageWxml, /boundaries="\{\{growthBoundaries\}\}"/);
  assert.match(pageWxml, /growthNotes/);
  assert.match(componentTs, /axisPositionDays/);
  assert.match(componentTs, /this\.data\.xMode === "days"/);
  assert.match(componentTs, /setLineDash\(\[3, 3\]\)/);
});

test("all growth curves include the fixed medical disclaimer", () => {
  const model = read("src/miniprogram/shared/domain/growthChartModel.js");
  const pageWxml = read("src/miniprogram/pages/charts/index.wxml");
  assert.match(model, /成长曲线仅供日常记录和趋势参考，不作为医学诊断依据；如需专业生长评估，请咨询儿科医生。/);
  assert.match(pageWxml, /growth-note/);
});

test("cloud profile surfaces preserve nullable legacy GA while writes validate it", () => {
  const babySpace = read("src/cloudfunctions/babySpace/handler.js");
  const auth = read("src/cloudfunctions/auth/handler.js");
  const summary = read("src/cloudfunctions/summary/handler.js");
  assert.match(babySpace, /GESTATIONAL_AGE_REQUIRED/);
  assert.match(babySpace, /INVALID_GESTATIONAL_AGE/);
  assert.match(babySpace, /gestationalAgeUpdatedAt/);
  assert.match(auth, /gestationalAgeDays/);
  assert.match(summary, /gestationalAgeDays/);
});

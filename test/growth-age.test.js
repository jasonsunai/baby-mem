const assert = require("node:assert/strict");
const test = require("node:test");
const {
  addCalendarMonths,
  addDays,
  buildAgeContext,
  buildPretermAxis,
  calendarMonthAge,
  daysBetween,
  isPretermGestationalAge,
  profileKey
} = require("../src/miniprogram/shared/domain/growthAge");

test("growth age uses natural days across leap dates", () => {
  assert.equal(addDays("2024-02-28", 1), "2024-02-29");
  assert.equal(addDays("2024-02-28", 2), "2024-03-01");
  assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2);
  assert.equal(addCalendarMonths("2024-01-31", 1), "2024-02-29");
  assert.equal(calendarMonthAge("2024-01-31", "2024-02-29"), 1);
});

test("preterm age context separates physical, display and reference ages", () => {
  const birth = buildAgeContext({ birthday: "2024-01-01", observedDate: "2024-01-01", gestationalAgeDays: 224 });
  assert.equal(birth.chronologicalAgeDays, 0);
  assert.equal(birth.axisPositionDays, 0);
  assert.equal(birth.pmaDays, 224);
  assert.equal(birth.correctedAgeDays, -56);
  assert.equal(birth.ageMode, "pma");
  assert.equal(birth.displayLabel, "PMA 32周0天");

  const term = buildAgeContext({ birthday: "2024-01-01", observedDate: "2024-02-26", gestationalAgeDays: 224 });
  assert.equal(term.pmaDays, 280);
  assert.equal(term.ageMode, "corrected");
  assert.equal(term.referenceAge.value, 0);
  assert.equal(term.displayLabel, "矫正年龄 0月0天");

  const corrected24Date = addCalendarMonths("2024-02-26", 24);
  const corrected24 = buildAgeContext({ birthday: "2024-01-01", observedDate: corrected24Date, gestationalAgeDays: 224 });
  assert.equal(corrected24.ageMode, "corrected");
  assert.equal(corrected24.referenceAge.value, 24);
  const nextDay = buildAgeContext({ birthday: "2024-01-01", observedDate: addDays(corrected24Date, 1), gestationalAgeDays: 224 });
  assert.equal(nextDay.ageMode, "chronological");
  assert.ok(nextDay.referenceAge.value > 25);
});

test("birth-day age identities cover 28+0, 32+3, 36+6 and 40+0", () => {
  for (const gestationalAgeDays of [196, 227, 258, 280]) {
    const age = buildAgeContext({ birthday: "2024-03-10", observedDate: "2024-03-10", gestationalAgeDays });
    assert.equal(age.chronologicalAgeDays, 0);
    assert.equal(age.pmaDays, gestationalAgeDays);
    assert.equal(age.correctedAgeDays, gestationalAgeDays - 280);
    assert.equal(age.axisPositionDays, 0);
  }
  assert.equal(daysBetween("2024-03-10", "2024-03-11"), 1);
});

test("preterm axis is nonnegative and marks PMA and age-mode boundaries", () => {
  const axis = buildPretermAxis({ birthday: "2024-01-01", gestationalAgeDays: 224, maxDays: 900 });
  assert.deepEqual(axis.ticks.slice(0, 5).map((tick) => tick.label), ["PMA 8月", "PMA 9月", "0月", "1月", "2月"]);
  assert.deepEqual(axis.ticks.slice(0, 3).map((tick) => tick.axisPositionDays), [0, 28, 56]);
  assert.ok(axis.ticks.every((tick) => tick.axisPositionDays >= 0));
  assert.ok(axis.ticks.every((tick, index) => index === 0 || tick.axisPositionDays > axis.ticks[index - 1].axisPositionDays));
  assert.deepEqual(axis.ticks.filter((tick) => tick.mode === "corrected").map((tick) => tick.label), Array.from({ length: 25 }, (_, month) => `${month}月`));
  assert.equal(axis.boundaries.find((item) => item.type === "reference-switch").axisPositionDays, 126);
  assert.ok(axis.boundaries.some((item) => item.type === "age-mode-switch" && item.label === "改用实际年龄"));
});

test("36+6 preterm axis starts at birth and never creates a negative PMA tick", () => {
  const axis = buildPretermAxis({ birthday: "2024-01-01", gestationalAgeDays: 258, maxDays: 100 });
  assert.deepEqual(axis.ticks.slice(0, 2).map((tick) => tick.label), ["出生", "0月"]);
  assert.deepEqual(axis.ticks.slice(0, 2).map((tick) => tick.axisPositionDays), [0, 22]);
  assert.ok(axis.ticks.every((tick) => tick.axisPositionDays >= 0));
});

test("every supported preterm gestational day produces ordered nonnegative ticks and exact boundaries", () => {
  for (let gestationalAgeDays = 28 * 7; gestationalAgeDays < 37 * 7; gestationalAgeDays += 1) {
    const axis = buildPretermAxis({ birthday: "2024-01-31", gestationalAgeDays, maxDays: 1000 });
    assert.equal(axis.minDays, 0);
    assert.equal(axis.maxDays, 1000);
    assert.ok(axis.ticks.length > 0);
    assert.ok(axis.ticks.every((tick, index) => tick.axisPositionDays >= 0 && (index === 0 || tick.axisPositionDays > axis.ticks[index - 1].axisPositionDays)));
    assert.equal(axis.boundaries.find((item) => item.type === "reference-switch").axisPositionDays, 350 - gestationalAgeDays);

    const birth = buildAgeContext({ birthday: "2024-01-31", observedDate: "2024-01-31", gestationalAgeDays });
    const termDate = addDays("2024-01-31", 280 - gestationalAgeDays);
    const term = buildAgeContext({ birthday: "2024-01-31", observedDate: termDate, gestationalAgeDays });
    assert.equal(birth.axisPositionDays, 0);
    assert.equal(birth.pmaDays, gestationalAgeDays);
    assert.equal(term.pmaDays, 280);
    assert.equal(term.ageMode, "corrected");
    assert.equal(term.referenceAge.value, 0);
  }
});

test("invalid or pre-birth age data is rejected and profile key covers interpretation fields", () => {
  assert.equal(buildAgeContext({ birthday: "2024-01-02", observedDate: "2024-01-01", gestationalAgeDays: 224 }), null);
  assert.equal(buildAgeContext({ birthday: "2024-01-01", observedDate: "2024-01-01", gestationalAgeDays: 195 }), null);
  assert.equal(isPretermGestationalAge(258), true);
  assert.equal(isPretermGestationalAge(259), false);
  assert.equal(profileKey({ id: "b", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224 }), "b:2024-01-01:female:224");
  assert.equal(profileKey({ id: "b", birthday: "2024-01-01", gender: "female", gestationalAgeDays: null }), "b:2024-01-01:female:missing");
  const base = profileKey({ id: "b", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224 });
  assert.notEqual(profileKey({ id: "b", birthday: "2024-01-02", gender: "female", gestationalAgeDays: 224 }), base);
  assert.notEqual(profileKey({ id: "b", birthday: "2024-01-01", gender: "male", gestationalAgeDays: 224 }), base);
  assert.notEqual(profileKey({ id: "b", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 225 }), base);
});

const DAY_MS = 24 * 60 * 60 * 1000;
const TERM_GESTATIONAL_AGE_DAYS = 40 * 7;
const PRETERM_LIMIT_DAYS = 37 * 7;
const FENTON_END_PMA_DAYS = 50 * 7;

function dateParts(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  if (!match) return null;
  const parts = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
  const timestamp = Date.UTC(parts.year, parts.month - 1, parts.day);
  const checked = new Date(timestamp);
  if (checked.getUTCFullYear() !== parts.year || checked.getUTCMonth() + 1 !== parts.month || checked.getUTCDate() !== parts.day) return null;
  return parts;
}

function dateSerial(date) {
  const parts = dateParts(date);
  return parts ? Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / DAY_MS) : null;
}

function serialDate(serial) {
  if (!Number.isInteger(serial)) return "";
  return new Date(serial * DAY_MS).toISOString().slice(0, 10);
}

function addDays(date, days) {
  const serial = dateSerial(date);
  return serial === null || !Number.isInteger(days) ? "" : serialDate(serial + days);
}

function daysBetween(startDate, endDate) {
  const start = dateSerial(startDate);
  const end = dateSerial(endDate);
  return start === null || end === null ? null : end - start;
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addCalendarMonths(date, months) {
  const parts = dateParts(date);
  if (!parts || !Number.isInteger(months)) return "";
  const targetIndex = parts.year * 12 + parts.month - 1 + months;
  const year = Math.floor(targetIndex / 12);
  const month = targetIndex - year * 12 + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function calendarMonthAge(anchorDate, observedDate) {
  const anchor = dateParts(anchorDate);
  const observed = dateParts(observedDate);
  if (!anchor || !observed || observedDate < anchorDate) return null;
  let completed = (observed.year - anchor.year) * 12 + observed.month - anchor.month;
  if (observedDate < addCalendarMonths(anchorDate, completed)) completed -= 1;
  completed = Math.max(0, completed);
  const currentAnchor = addCalendarMonths(anchorDate, completed);
  const nextAnchor = addCalendarMonths(anchorDate, completed + 1);
  const elapsed = daysBetween(currentAnchor, observedDate);
  const span = daysBetween(currentAnchor, nextAnchor);
  if (elapsed === null || span === null || span <= 0) return completed;
  return completed + Math.max(0, Math.min(1, elapsed / span));
}

function calendarMonthDayAge(anchorDate, observedDate) {
  const monthAge = calendarMonthAge(anchorDate, observedDate);
  if (monthAge === null) return null;
  const months = Math.floor(monthAge + 1e-10);
  const monthAnchor = addCalendarMonths(anchorDate, months);
  return { months, days: Math.max(0, daysBetween(monthAnchor, observedDate) || 0) };
}

function dateAtCalendarMonthAge(anchorDate, monthAge) {
  if (!Number.isFinite(monthAge) || monthAge < 0) return "";
  const completed = Math.floor(monthAge);
  const currentAnchor = addCalendarMonths(anchorDate, completed);
  const nextAnchor = addCalendarMonths(anchorDate, completed + 1);
  const span = daysBetween(currentAnchor, nextAnchor);
  if (!currentAnchor || span === null || span <= 0) return "";
  return addDays(currentAnchor, Math.round((monthAge - completed) * span));
}

function isValidGestationalAgeDays(value) {
  return Number.isInteger(value) && value >= 28 * 7 && value <= 42 * 7 + 6;
}

function isPretermGestationalAge(value) {
  return isValidGestationalAgeDays(value) && value < PRETERM_LIMIT_DAYS;
}

function buildAgeContext({ birthday, observedDate, gestationalAgeDays }) {
  if (!isValidGestationalAgeDays(gestationalAgeDays)) return null;
  const chronologicalAgeDays = daysBetween(birthday, observedDate);
  if (chronologicalAgeDays === null || chronologicalAgeDays < 0) return null;
  const pmaDays = gestationalAgeDays + chronologicalAgeDays;
  const correctedAgeDays = pmaDays - TERM_GESTATIONAL_AGE_DAYS;
  const estimatedTermDate = addDays(birthday, TERM_GESTATIONAL_AGE_DAYS - gestationalAgeDays);
  const corrected24MonthDate = addCalendarMonths(estimatedTermDate, 24);

  let ageMode;
  let referenceAge;
  let displayLabel;
  if (pmaDays < TERM_GESTATIONAL_AGE_DAYS) {
    const weeks = Math.floor(pmaDays / 7);
    const days = pmaDays % 7;
    ageMode = "pma";
    referenceAge = { unit: "week", value: pmaDays / 7 };
    displayLabel = `PMA ${weeks}周${days}天`;
  } else if (observedDate <= corrected24MonthDate) {
    const age = calendarMonthDayAge(estimatedTermDate, observedDate);
    ageMode = "corrected";
    referenceAge = { unit: "month", value: calendarMonthAge(estimatedTermDate, observedDate) };
    displayLabel = `矫正年龄 ${age.months}月${age.days}天`;
  } else {
    const age = calendarMonthDayAge(birthday, observedDate);
    ageMode = "chronological";
    referenceAge = { unit: "month", value: calendarMonthAge(birthday, observedDate) };
    displayLabel = `实际年龄 ${age.months}月${age.days}天`;
  }

  return {
    chronologicalAgeDays,
    pmaDays,
    correctedAgeDays,
    axisPositionDays: chronologicalAgeDays,
    ageMode,
    referenceAge,
    displayLabel,
    estimatedTermDate,
    corrected24MonthDate
  };
}

function buildPretermAxis({ birthday, gestationalAgeDays, maxDays }) {
  if (!isPretermGestationalAge(gestationalAgeDays) || !Number.isFinite(maxDays) || maxDays < 0) {
    return { minDays: 0, maxDays: Math.max(0, Number(maxDays) || 0), ticks: [], boundaries: [] };
  }
  const safeMaxDays = Math.ceil(maxDays);
  const ticks = [];
  const firstPmaMonthDays = Math.ceil(gestationalAgeDays / 28) * 28;
  for (let pmaDays = firstPmaMonthDays; pmaDays < TERM_GESTATIONAL_AGE_DAYS; pmaDays += 28) {
    const axisPositionDays = pmaDays - gestationalAgeDays;
    if (axisPositionDays <= safeMaxDays) ticks.push({ axisPositionDays, label: `PMA ${pmaDays / 28}月`, mode: "pma" });
  }
  if (!ticks.some((tick) => tick.axisPositionDays === 0)) {
    ticks.unshift({ axisPositionDays: 0, label: "出生", mode: "pma" });
  }

  const estimatedTermDate = addDays(birthday, TERM_GESTATIONAL_AGE_DAYS - gestationalAgeDays);
  const termAxisDays = TERM_GESTATIONAL_AGE_DAYS - gestationalAgeDays;
  if (termAxisDays <= safeMaxDays) ticks.push({ axisPositionDays: termAxisDays, label: "0月", mode: "corrected" });
  for (let month = 1; month <= 24; month += 1) {
    const tickDate = addCalendarMonths(estimatedTermDate, month);
    const axisPositionDays = daysBetween(birthday, tickDate);
    if (axisPositionDays > safeMaxDays) break;
    ticks.push({ axisPositionDays, label: `${month}月`, mode: "corrected" });
  }

  const corrected24MonthDate = addCalendarMonths(estimatedTermDate, 24);
  const corrected24AxisDays = daysBetween(birthday, corrected24MonthDate);
  if (corrected24AxisDays !== null && corrected24AxisDays < safeMaxDays) {
    const actualAtBoundary = calendarMonthAge(birthday, corrected24MonthDate);
    for (let month = Math.floor(actualAtBoundary) + 1; ; month += 1) {
      const tickDate = addCalendarMonths(birthday, month);
      const axisPositionDays = daysBetween(birthday, tickDate);
      if (axisPositionDays === null || axisPositionDays > safeMaxDays) break;
      if (axisPositionDays > corrected24AxisDays) ticks.push({ axisPositionDays, label: `${month}月`, mode: "chronological" });
    }
  }

  const boundaries = [];
  const referenceSwitchDays = FENTON_END_PMA_DAYS - gestationalAgeDays;
  if (referenceSwitchDays >= 0 && referenceSwitchDays <= safeMaxDays) {
    boundaries.push({ axisPositionDays: referenceSwitchDays, type: "reference-switch", label: "PMA 50周" });
  }
  if (corrected24AxisDays !== null && corrected24AxisDays >= 0 && corrected24AxisDays <= safeMaxDays) {
    boundaries.push({ axisPositionDays: corrected24AxisDays, type: "age-mode-switch", label: "改用实际年龄" });
  }

  return {
    minDays: 0,
    maxDays: safeMaxDays,
    ticks: ticks.sort((left, right) => left.axisPositionDays - right.axisPositionDays),
    boundaries
  };
}

function profileKey(baby) {
  if (!baby) return "";
  return [baby.id || "", baby.birthday || "", baby.gender || "unknown", baby.gestationalAgeDays ?? "missing"].join(":");
}

module.exports = {
  FENTON_END_PMA_DAYS,
  PRETERM_LIMIT_DAYS,
  TERM_GESTATIONAL_AGE_DAYS,
  addCalendarMonths,
  addDays,
  buildAgeContext,
  buildPretermAxis,
  calendarMonthAge,
  calendarMonthDayAge,
  dateAtCalendarMonthAge,
  daysBetween,
  isPretermGestationalAge,
  isValidGestationalAgeDays,
  profileKey
};

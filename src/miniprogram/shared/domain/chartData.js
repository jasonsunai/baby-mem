const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DEFAULT_TIMEZONE_OFFSET_MINUTES = 480;
const DEFAULT_DAY_WINDOW = { startMinute: 480, endMinute: 1200 };
const HOUR_OPTIONS = Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:00`);
const GROWTH_METRICS = {
  weight: { type: "weight", field: "weightKg", unit: "kg", digits: 2, label: "体重" },
  height: { type: "height", field: "heightCm", unit: "cm", digits: 1, label: "身高" },
  head: { type: "headCircumference", field: "headCircumferenceCm", unit: "cm", digits: 1, label: "头围" },
  bmi: { type: "bmi", field: "value", unit: "kg/m²", digits: 1, label: "BMI" }
};

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validTimestamp(value) {
  const timestamp = new Date(value || "").getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function businessDate(isoTime, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES) {
  const timestamp = validTimestamp(isoTime);
  if (timestamp === null) return "";
  return new Date(timestamp + timezoneOffsetMinutes * MINUTE_MS).toISOString().slice(0, 10);
}

function dayBounds(date, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES) {
  const utcMidnight = validTimestamp(`${date}T00:00:00.000Z`);
  if (utcMidnight === null) return null;
  const start = utcMidnight - timezoneOffsetMinutes * MINUTE_MS;
  return { start, end: start + DAY_MS };
}

function addBusinessDays(date, days) {
  const timestamp = validTimestamp(`${date}T00:00:00.000Z`);
  if (timestamp === null) return "";
  return new Date(timestamp + Number(days || 0) * DAY_MS).toISOString().slice(0, 10);
}

function recentBusinessDates(nowIso, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES, count = 7) {
  const today = businessDate(nowIso, timezoneOffsetMinutes);
  if (!today || count <= 0) return [];
  return Array.from({ length: count }, (_, index) => addBusinessDays(today, index - count + 1));
}

function dateParts(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addCalendarMonths(date, months) {
  const parts = dateParts(date);
  if (!parts) return "";
  const targetMonthIndex = parts.year * 12 + parts.month - 1 + months;
  const year = Math.floor(targetMonthIndex / 12);
  const month = targetMonthIndex - year * 12 + 1;
  const day = Math.min(parts.day, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function continuousMonthAge(birthday, isoTime, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES) {
  const birth = dateParts(birthday);
  const observedDate = businessDate(isoTime, timezoneOffsetMinutes);
  const observed = dateParts(observedDate);
  if (!birth || !observed || observedDate < birthday) return null;

  let completed = (observed.year - birth.year) * 12 + observed.month - birth.month;
  if (observedDate < addCalendarMonths(birthday, completed)) completed -= 1;
  completed = Math.max(0, completed);
  const anchor = addCalendarMonths(birthday, completed);
  const next = addCalendarMonths(birthday, completed + 1);
  const anchorTime = validTimestamp(`${anchor}T00:00:00.000Z`);
  const nextTime = validTimestamp(`${next}T00:00:00.000Z`);
  const observedTime = validTimestamp(`${observedDate}T00:00:00.000Z`);
  if (anchorTime === null || nextTime === null || observedTime === null || nextTime <= anchorTime) return completed;
  return completed + Math.max(0, Math.min(1, (observedTime - anchorTime) / (nextTime - anchorTime)));
}

function monthAgeText(birthday, nowIso, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES) {
  const age = continuousMonthAge(birthday, nowIso, timezoneOffsetMinutes);
  if (age === null) return "";
  const months = Math.floor(age);
  const anchor = addCalendarMonths(birthday, months);
  const today = businessDate(nowIso, timezoneOffsetMinutes);
  const anchorTime = validTimestamp(`${anchor}T00:00:00.000Z`);
  const todayTime = validTimestamp(`${today}T00:00:00.000Z`);
  const days = anchorTime === null || todayTime === null ? 0 : Math.max(0, Math.floor((todayTime - anchorTime) / DAY_MS));
  return `${months}月${days}天`;
}

function sortByTime(records) {
  return [...(records || [])].sort((left, right) => {
    const leftTime = validTimestamp(left.startTime);
    const rightTime = validTimestamp(right.startTime);
    return (leftTime === null ? Infinity : leftTime) - (rightTime === null ? Infinity : rightTime);
  });
}

function validGrowthPoint(record, metric, birthday, timezoneOffsetMinutes) {
  const config = GROWTH_METRICS[metric];
  const value = config ? finiteNumber(record && record[config.field]) : null;
  const timestamp = validTimestamp(record && record.startTime);
  const monthAge = continuousMonthAge(birthday, record && record.startTime, timezoneOffsetMinutes);
  if (!config || record.type !== config.type || value === null || value <= 0 || timestamp === null || monthAge === null) return null;
  return {
    id: record.id || record._id || "",
    date: businessDate(record.startTime, timezoneOffsetMinutes),
    startTime: record.startTime,
    monthAge,
    value,
    creatorRelationLabel: record.creatorRelationLabel || "未填写身份"
  };
}

function buildBmiPoints(records, birthday, timezoneOffsetMinutes) {
  const byDate = new Map();
  for (const record of sortByTime(records)) {
    const date = businessDate(record.startTime, timezoneOffsetMinutes);
    const timestamp = validTimestamp(record.startTime);
    if (!date || timestamp === null) continue;
    const current = byDate.get(date) || {};
    if (record.type === "weight") {
      const value = finiteNumber(record.weightKg);
      if (value !== null && value > 0) current.weight = { value, timestamp, startTime: record.startTime };
    }
    if (record.type === "height") {
      const value = finiteNumber(record.heightCm);
      if (value !== null && value > 0) current.height = { value, timestamp, startTime: record.startTime };
    }
    byDate.set(date, current);
  }

  const points = [];
  for (const [date, pair] of byDate.entries()) {
    if (!pair.weight || !pair.height) continue;
    const observedTime = pair.weight.timestamp >= pair.height.timestamp ? pair.weight.startTime : pair.height.startTime;
    const monthAge = continuousMonthAge(birthday, observedTime, timezoneOffsetMinutes);
    if (monthAge === null) continue;
    const metres = pair.height.value / 100;
    const value = pair.weight.value / (metres * metres);
    if (!Number.isFinite(value) || value <= 0) continue;
    points.push({ id: `bmi:${date}`, date, startTime: observedTime, monthAge, value });
  }
  return points.sort((left, right) => left.monthAge - right.monthAge);
}

function buildGrowthSeries(records, birthday, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES) {
  const visible = (records || []).filter((record) => record && !record.deletedAt);
  const result = {};
  for (const metric of ["weight", "height", "head"]) {
    result[metric] = sortByTime(visible)
      .map((record) => validGrowthPoint(record, metric, birthday, timezoneOffsetMinutes))
      .filter(Boolean);
  }
  result.bmi = buildBmiPoints(visible, birthday, timezoneOffsetMinutes);
  return result;
}

function mergeIntervals(intervals) {
  const sorted = (intervals || [])
    .filter((item) => Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
    .sort((left, right) => left.start - right.start);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (!last || interval.start > last.end) {
      merged.push({ start: interval.start, end: interval.end });
    } else {
      last.end = Math.max(last.end, interval.end);
    }
  }
  return merged;
}

function recordEnd(record, nowTimestamp) {
  const start = validTimestamp(record.startTime);
  if (start === null) return null;
  const explicitEnd = validTimestamp(record.endTime);
  if (explicitEnd !== null) return explicitEnd;
  const duration = finiteNumber(record.durationMinutes);
  if (duration !== null && duration > 0) return start + duration * MINUTE_MS;
  if (record.type === "sleep") return nowTimestamp;
  return null;
}

function minutesIntoDay(timestamp, bounds) {
  return Math.max(0, Math.min(1440, (timestamp - bounds.start) / MINUTE_MS));
}

function createFeedingDay(date) {
  return {
    date,
    dateLabel: `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`,
    sleep: [],
    breast: [],
    bottle: [],
    diapers: [],
    sleepMinutes: 0,
    breastMinutes: 0,
    bottleMl: 0,
    feedCount: 0,
    diaperCount: 0
  };
}

function normalizeFeedingDays(records, nowIso, timezoneOffsetMinutes = DEFAULT_TIMEZONE_OFFSET_MINUTES, explicitDates) {
  const nowTimestamp = validTimestamp(nowIso);
  const safeNow = nowTimestamp === null ? Date.now() : nowTimestamp;
  const dates = explicitDates || recentBusinessDates(new Date(safeNow).toISOString(), timezoneOffsetMinutes, 7);
  const days = dates.map(createFeedingDay);
  const dayByDate = new Map(days.map((day) => [day.date, day]));
  let invalidCount = 0;

  for (const record of records || []) {
    if (!record || record.deletedAt) continue;
    const start = validTimestamp(record.startTime);
    if (start === null) {
      invalidCount += 1;
      continue;
    }

    if (record.type === "sleep") {
      const end = recordEnd(record, safeNow);
      if (end === null || end <= start) {
        invalidCount += 1;
        continue;
      }
      for (const day of days) {
        const bounds = dayBounds(day.date, timezoneOffsetMinutes);
        const clippedStart = Math.max(start, bounds.start);
        const clippedEnd = Math.min(end, bounds.end, safeNow);
        if (clippedEnd > clippedStart) day.sleep.push({ start: minutesIntoDay(clippedStart, bounds), end: minutesIntoDay(clippedEnd, bounds) });
      }
      continue;
    }

    const date = businessDate(record.startTime, timezoneOffsetMinutes);
    const day = dayByDate.get(date);
    if (!day) continue;
    const bounds = dayBounds(date, timezoneOffsetMinutes);
    const startMinute = minutesIntoDay(start, bounds);
    if (record.type === "breastFeed") {
      const end = recordEnd(record, safeNow);
      if (end === null || end <= start) {
        invalidCount += 1;
        continue;
      }
      const durationMinutes = Math.max(0, (end - start) / MINUTE_MS);
      day.breast.push({ start: startMinute, end: minutesIntoDay(Math.min(end, bounds.end), bounds), durationMinutes });
      day.breastMinutes += durationMinutes;
      day.feedCount += 1;
    } else if (record.type === "bottleFeed") {
      const amountMl = finiteNumber(record.amountMl);
      day.bottle.push({ minute: startMinute, amountMl });
      if (amountMl !== null && amountMl > 0) day.bottleMl += amountMl;
      day.feedCount += 1;
    } else if (record.type === "diaper" && ["pee", "poop", "both"].includes(record.diaperType)) {
      day.diapers.push({ minute: startMinute, type: record.diaperType });
      day.diaperCount += 1;
    }
  }

  for (const day of days) {
    day.sleep = mergeIntervals(day.sleep);
    day.sleepMinutes = day.sleep.reduce((total, segment) => total + segment.end - segment.start, 0);
  }

  const totals = days.reduce((summary, day) => {
    summary.sleepMinutes += day.sleepMinutes;
    summary.feedCount += day.feedCount;
    summary.diaperCount += day.diaperCount;
    return summary;
  }, { sleepMinutes: 0, feedCount: 0, diaperCount: 0 });
  const divisor = days.length || 7;

  return {
    days,
    invalidCount,
    hasRecords: days.some((day) => day.sleep.length || day.breast.length || day.bottle.length || day.diapers.length),
    summary: {
      sleepHours: totals.sleepMinutes / divisor / 60,
      feedCount: totals.feedCount / divisor,
      diaperCount: totals.diaperCount / divisor
    }
  };
}

function sleepAxisRange() {
  return { min: 0, max: 24, step: 1 };
}

function normalizeDayWindow(dayWindow) {
  const start = finiteNumber(dayWindow && dayWindow.startMinute);
  const end = finiteNumber(dayWindow && dayWindow.endMinute);
  if (start === null || end === null || start < 0 || end > 1440 || start >= end) {
    return { startMinute: DEFAULT_DAY_WINDOW.startMinute, endMinute: DEFAULT_DAY_WINDOW.endMinute };
  }
  return { startMinute: Math.floor(start), endMinute: Math.floor(end) };
}

function summarizeValues(values) {
  const list = (values || []).filter((value) => Number.isFinite(value) && value > 0);
  if (!list.length) return { count: 0, min: null, max: null, avg: null };
  return {
    count: list.length,
    min: Math.min(...list),
    max: Math.max(...list),
    avg: list.reduce((total, value) => total + value, 0) / list.length
  };
}

function feedTimesOfDay(day) {
  const times = [];
  for (const item of day.breast || []) times.push(Number(item.start));
  for (const item of day.bottle || []) times.push(Number(item.minute));
  return times.filter((minute) => Number.isFinite(minute)).sort((left, right) => left - right);
}

function summarizeIntervals(times) {
  const intervals = [];
  for (let index = 1; index < times.length; index += 1) {
    const gap = times[index] - times[index - 1];
    if (gap > 0) intervals.push(gap);
  }
  const summary = summarizeValues(intervals);
  return { count: summary.count, minMinutes: summary.min, maxMinutes: summary.max, avgMinutes: summary.avg };
}

function buildFeedIntervals(days, mode = "all", dayWindow) {
  const window = normalizeDayWindow(dayWindow);
  const timesByDay = (days || []).map(feedTimesOfDay);
  return (days || []).map((day, index) => {
    let times = timesByDay[index];
    if (mode === "day") {
      times = times.filter((minute) => minute >= window.startMinute && minute < window.endMinute);
    } else if (mode === "night") {
      const evening = timesByDay[index].filter((minute) => minute >= window.endMinute);
      const nextMorning = index + 1 < timesByDay.length
        ? timesByDay[index + 1].filter((minute) => minute < window.startMinute).map((minute) => minute + 1440)
        : [];
      times = [...evening, ...nextMorning].sort((left, right) => left - right);
    }
    return { date: day.date, dateLabel: day.dateLabel, ...summarizeIntervals(times) };
  });
}

function buildDailyMilkStats(days) {
  return (days || []).map((day) => ({
    date: day.date,
    dateLabel: day.dateLabel,
    breast: summarizeValues((day.breast || []).map((item) => item.durationMinutes)),
    bottle: summarizeValues((day.bottle || []).map((item) => item.amountMl))
  }));
}

function niceStepCeil(target) {
  if (!(target > 0)) return 1;
  const magnitude = Math.pow(10, Math.floor(Math.log10(target)));
  const ratio = target / magnitude;
  const nice = ratio <= 1 ? 1 : ratio <= 2 ? 2 : ratio <= 5 ? 5 : 10;
  return nice * magnitude;
}

function valueAxisRange(values, divisions = 4) {
  const finite = (values || []).filter((value) => Number.isFinite(value) && value >= 0);
  const dataMax = finite.length ? Math.max(...finite) : 0;
  if (!(dataMax > 0)) return { min: 0, max: divisions, step: 1 };
  const step = niceStepCeil(dataMax / divisions);
  return { min: 0, max: step * divisions, step };
}

function baseStepAxisRange(values, baseStep, divisions) {
  const finite = (values || []).filter((value) => Number.isFinite(value) && value >= 0);
  const dataMax = finite.length ? Math.max(...finite) : 0;
  if (!(dataMax > 0)) return { min: 0, max: baseStep * divisions, step: baseStep };
  const step = baseStep * Math.ceil(dataMax / (baseStep * divisions));
  return { min: 0, max: step * divisions, step };
}

function toggleLayerState(layers, layer) {
  const next = {
    sleep: Boolean(layers && layers.sleep),
    feed: Boolean(layers && layers.feed),
    diaper: Boolean(layers && layers.diaper)
  };
  if (Object.prototype.hasOwnProperty.call(next, layer)) next[layer] = !next[layer];
  return next;
}

function isSleepOnly(layers) {
  return Boolean(layers && layers.sleep && !layers.feed && !layers.diaper);
}

function areAllLayersOff(layers) {
  return Boolean(layers && !layers.sleep && !layers.feed && !layers.diaper);
}

module.exports = {
  DEFAULT_DAY_WINDOW,
  DEFAULT_TIMEZONE_OFFSET_MINUTES,
  GROWTH_METRICS,
  HOUR_OPTIONS,
  addBusinessDays,
  areAllLayersOff,
  baseStepAxisRange,
  buildDailyMilkStats,
  buildFeedIntervals,
  buildGrowthSeries,
  businessDate,
  continuousMonthAge,
  dayBounds,
  isSleepOnly,
  mergeIntervals,
  monthAgeText,
  normalizeFeedingDays,
  recentBusinessDates,
  sleepAxisRange,
  toggleLayerState,
  valueAxisRange
};

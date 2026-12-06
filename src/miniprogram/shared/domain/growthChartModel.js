const { curveDefinitions } = require("../../data/growthReferenceStandards");
const {
  buildPercentileCurves,
  getGrowthReference,
  interpolateReferenceRow,
  measurementPercentile,
  referenceSourceOptions
} = require("./growthReference");
const {
  addCalendarMonths,
  addDays,
  buildAgeContext,
  buildPretermAxis,
  calendarMonthAge,
  dateAtCalendarMonthAge,
  daysBetween
} = require("./growthAge");
const {
  buildFentonCurves,
  fentonMeasurementPercentile,
  getFentonReference
} = require("./fentonGrowthReference");

const DISCLAIMER = "成长曲线仅供日常记录和趋势参考，不作为医学诊断依据；如需专业生长评估，请咨询儿科医生。";

function finitePointValue(point) {
  const value = Number(point && point.value);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function buildPretermUserSeries(points, baby) {
  return (points || []).map((point) => {
    const value = finitePointValue(point);
    const ageContext = buildAgeContext({
      birthday: baby.birthday,
      observedDate: point.date,
      gestationalAgeDays: baby.gestationalAgeDays
    });
    if (value === null || !ageContext) return null;
    return { ...point, value, axisPositionDays: ageContext.axisPositionDays, ageContext };
  }).filter(Boolean).sort((left, right) => left.axisPositionDays - right.axisPositionDays);
}

function visibleMaxDays(birthday, userSeries) {
  const latest = userSeries[userSeries.length - 1];
  const latestMonthAge = latest ? calendarMonthAge(birthday, latest.date) : 0;
  const maxMonth = Math.max(6, Math.ceil(latestMonthAge || 0));
  const endDate = addCalendarMonths(birthday, maxMonth);
  return Math.max(1, daysBetween(birthday, endDate) || maxMonth * 30);
}

function pointFromReference(reference, monthAge, curveIndex, axisPositionDays) {
  const row = interpolateReferenceRow(reference, monthAge);
  const value = row && row[4 + curveIndex];
  return Number.isFinite(value) ? { axisPositionDays, value } : null;
}

function uniqueOrderedPoints(points) {
  const ordered = points.filter(Boolean).sort((left, right) => left.axisPositionDays - right.axisPositionDays);
  return ordered.reduce((unique, point) => {
    const last = unique[unique.length - 1];
    if (last && last.axisPositionDays === point.axisPositionDays) {
      unique[unique.length - 1] = point;
    } else {
      unique.push(point);
    }
    return unique;
  }, []);
}

function mapReferenceSegment({ reference, birthday, ageAnchorDate, minAxisDays, maxAxisDays, ageMode, source, maxReferenceMonth }) {
  if (!reference || maxAxisDays < minAxisDays || maxReferenceMonth < 0) return [];
  const startDate = addDays(birthday, minAxisDays);
  const startReferenceMonth = calendarMonthAge(ageAnchorDate, startDate);
  if (startReferenceMonth === null || startReferenceMonth > reference.maxMonth) return [];
  const cappedMaxReferenceMonth = Math.min(reference.maxMonth, Math.max(startReferenceMonth, maxReferenceMonth));
  const sourceCurves = buildPercentileCurves(reference, cappedMaxReferenceMonth);

  return sourceCurves.map((curve, curveIndex) => {
    const start = pointFromReference(reference, startReferenceMonth, curveIndex, minAxisDays);
    const points = [start];
    for (const point of curve.points) {
      if (point.monthAge <= startReferenceMonth + 1e-9 || point.monthAge > cappedMaxReferenceMonth + 1e-9) continue;
      const pointDate = dateAtCalendarMonthAge(ageAnchorDate, point.monthAge);
      const axisPositionDays = daysBetween(birthday, pointDate);
      if (axisPositionDays === null || axisPositionDays < minAxisDays || axisPositionDays > maxAxisDays) continue;
      points.push({ axisPositionDays, value: point.value });
    }
    const endDate = addDays(birthday, maxAxisDays);
    const endReferenceMonth = calendarMonthAge(ageAnchorDate, endDate);
    if (endReferenceMonth !== null && endReferenceMonth <= reference.maxMonth) {
      const end = pointFromReference(reference, endReferenceMonth, curveIndex, maxAxisDays);
      const last = points[points.length - 1];
      if (end && (!last || last.axisPositionDays < maxAxisDays)) points.push(end);
    }
    return {
      ...curveDefinitions[curveIndex],
      key: `${source}-${ageMode}-${curveDefinitions[curveIndex].key}`,
      source,
      ageMode,
      points: uniqueOrderedPoints(points)
    };
  }).filter((curve) => curve.points.length > 0);
}

function buildPostFentonSegments({ baby, metric, standardKey, maxDays }) {
  const reference = getGrowthReference(standardKey, metric, baby.gender);
  if (!reference) return [];
  const estimatedTermDate = addDays(baby.birthday, 280 - baby.gestationalAgeDays);
  const corrected24MonthDate = addCalendarMonths(estimatedTermDate, 24);
  const corrected24AxisDays = daysBetween(baby.birthday, corrected24MonthDate);
  const firstPostFentonAxisDays = 350 - baby.gestationalAgeDays + 1;
  const source = standardKey === "nhc" ? "nhc2025" : "who2006";
  const segments = [];

  const correctedEndDays = Math.min(maxDays, corrected24AxisDays === null ? maxDays : corrected24AxisDays);
  if (correctedEndDays >= firstPostFentonAxisDays) {
    const correctedEndDate = addDays(baby.birthday, correctedEndDays);
    segments.push(...mapReferenceSegment({
      reference,
      birthday: baby.birthday,
      ageAnchorDate: estimatedTermDate,
      minAxisDays: firstPostFentonAxisDays,
      maxAxisDays: correctedEndDays,
      ageMode: "corrected",
      source,
      maxReferenceMonth: calendarMonthAge(estimatedTermDate, correctedEndDate) || 0
    }));
  }

  if (corrected24AxisDays !== null && maxDays > corrected24AxisDays) {
    const actualStartDays = corrected24AxisDays + 1;
    const actualEndDate = addDays(baby.birthday, maxDays);
    segments.push(...mapReferenceSegment({
      reference,
      birthday: baby.birthday,
      ageAnchorDate: baby.birthday,
      minAxisDays: actualStartDays,
      maxAxisDays: maxDays,
      ageMode: "chronological",
      source,
      maxReferenceMonth: calendarMonthAge(baby.birthday, actualEndDate) || 0
    }));
  }

  return segments;
}

function legendGroups(standardSegments, sourceLabel) {
  const groups = [];
  const append = (source, label) => {
    const items = [];
    for (const curve of standardSegments.filter((item) => item.source === source)) {
      if (items.some((item) => item.label === curve.label)) continue;
      items.push({ label: curve.label, color: curve.color, median: curve.z === 0 });
    }
    if (items.length) groups.push({ source: label, items });
  };
  append("fenton2025", "Fenton 2025");
  append("who2006", sourceLabel);
  append("nhc2025", sourceLabel);
  return groups;
}

function latestPercentile({ latest, baby, metric, standardKey }) {
  if (!latest || metric === "bmi" || baby.gender === "unknown") return { text: "--", approximate: false };
  if (latest.ageContext.pmaDays <= 350) {
    const reference = getFentonReference(baby.gender, metric);
    return fentonMeasurementPercentile(reference, latest.ageContext.pmaDays / 7, latest.value);
  }
  const reference = getGrowthReference(standardKey, metric, baby.gender);
  return measurementPercentile(reference, latest.ageContext.referenceAge.value, latest.value);
}

function buildPretermGrowthChartModel({ baby, metric, points, standardKey }) {
  const userSeries = buildPretermUserSeries(points, baby);
  const maxDays = visibleMaxDays(baby.birthday, userSeries);
  const axis = buildPretermAxis({ birthday: baby.birthday, gestationalAgeDays: baby.gestationalAgeDays, maxDays });
  const fentonReference = getFentonReference(baby.gender, metric);
  const fentonSegments = metric === "bmi" ? [] : buildFentonCurves(fentonReference, baby.gestationalAgeDays, maxDays);
  const postFentonSegments = buildPostFentonSegments({ baby, metric, standardKey, maxDays });
  const standardSegments = [...fentonSegments, ...postFentonSegments];
  const options = referenceSourceOptions(metric);
  const selectedIndex = standardKey === "nhc" ? 1 : 0;
  const sourceLabel = options[selectedIndex].label;
  const percentile = latestPercentile({ latest: userSeries[userSeries.length - 1], baby, metric, standardKey });
  const notes = [];
  if (metric === "bmi") notes.push("PMA≤50周暂无Fenton BMI标准，仅显示宝宝数据");
  else notes.push("PMA≤50周采用Fenton 2025数据");
  if (axis.ticks.some((tick) => tick.mode === "pma")) notes.push("PMA月按4周计算");
  if (percentile.approximate) notes.push("百分位基于相邻Fenton曲线估算");
  notes.push(DISCLAIMER);

  return {
    userSeries,
    standardSegments,
    xAxis: { minDays: axis.minDays, maxDays: axis.maxDays, ticks: axis.ticks },
    boundaries: axis.boundaries,
    legendGroups: legendGroups(standardSegments, sourceLabel),
    notes,
    latestPercentile: percentile,
    sourceOptions: options,
    sourceLabel,
    sourceIndex: selectedIndex,
    genderHint: baby.gender === "unknown" ? "请先完善宝宝性别以查看标准曲线" : ""
  };
}

module.exports = {
  DISCLAIMER,
  buildPostFentonSegments,
  buildPretermGrowthChartModel,
  buildPretermUserSeries,
  visibleMaxDays
};

const data = require("../../data/fenton2025GrowthReference");
const { percentileFromZ } = require("./growthReference");

const FENTON_METRICS = { weight: "weight", height: "length", head: "head_circumference" };
const CURVE_COLORS = { P3: "#F45B69", P10: "#F2B93E", P50: "#F59A3D", P90: "#F2B93E", P97: "#F45B69" };

function getFentonReference(gender, metric) {
  const sourceMetric = FENTON_METRICS[metric];
  if (!["male", "female"].includes(gender) || !sourceMetric) return null;
  const curves = data.curves?.[gender]?.[sourceMetric];
  return curves ? {
    curves,
    metric: sourceMetric,
    unit: data.metrics[sourceMetric].unit,
    percentiles: data.percentiles,
    sourceLabel: "Fenton 2025早产儿生长标准",
    minPmaWeeks: data.metadata.pmaWeeks.min,
    maxPmaWeeks: data.metadata.pmaWeeks.max
  } : null;
}

function interpolateRows(rows, pmaWeeks) {
  if (!Array.isArray(rows) || !Number.isFinite(pmaWeeks) || pmaWeeks < rows[0][0] || pmaWeeks > rows[rows.length - 1][0]) return null;
  const exact = rows.find((row) => Math.abs(row[0] - pmaWeeks) < 1e-9);
  if (exact) return exact[1];
  const upperIndex = rows.findIndex((row) => row[0] > pmaWeeks);
  if (upperIndex <= 0) return null;
  const lower = rows[upperIndex - 1];
  const upper = rows[upperIndex];
  const ratio = (pmaWeeks - lower[0]) / (upper[0] - lower[0]);
  return lower[1] + (upper[1] - lower[1]) * ratio;
}

function fentonValuesAt(reference, pmaWeeks) {
  if (!reference) return null;
  const values = reference.percentiles.map((definition) => ({
    ...definition,
    value: interpolateRows(reference.curves[definition.id], pmaWeeks)
  }));
  return values.every((item) => Number.isFinite(item.value)) ? values : null;
}

function buildFentonCurves(reference, gestationalAgeDays, maxAxisDays) {
  if (!reference || !Number.isInteger(gestationalAgeDays) || !Number.isFinite(maxAxisDays)) return [];
  const firstPmaDays = Math.max(gestationalAgeDays, reference.minPmaWeeks * 7);
  const lastPmaDays = Math.min(50 * 7, gestationalAgeDays + Math.max(0, maxAxisDays));
  if (firstPmaDays > lastPmaDays) return [];
  const pmaDays = [firstPmaDays];
  for (let week = Math.ceil(firstPmaDays / 7); week <= Math.floor(lastPmaDays / 7); week += 1) {
    const days = week * 7;
    if (days > firstPmaDays && days < lastPmaDays) pmaDays.push(days);
  }
  if (lastPmaDays > firstPmaDays) pmaDays.push(lastPmaDays);

  return reference.percentiles.map((definition) => ({
    key: `fenton-${definition.id.toLowerCase()}`,
    label: definition.id,
    z: definition.targetZ,
    color: CURVE_COLORS[definition.id],
    source: "fenton2025",
    points: pmaDays.map((days) => ({
      axisPositionDays: days - gestationalAgeDays,
      value: interpolateRows(reference.curves[definition.id], days / 7)
    })).filter((point) => Number.isFinite(point.value))
  }));
}

function fentonMeasurementPercentile(reference, pmaWeeks, value) {
  if (!reference || !Number.isFinite(value) || value <= 0) return { text: "--", z: null, percentile: null, approximate: false };
  const values = fentonValuesAt(reference, pmaWeeks);
  if (!values) return { text: "超出Fenton标准周龄范围", z: null, percentile: null, approximate: false };
  if (value < values[0].value) return { text: "≤P3", z: -Infinity, percentile: null, approximate: false };
  if (value > values[values.length - 1].value) return { text: "≥P97", z: Infinity, percentile: null, approximate: false };
  for (let index = 0; index < values.length - 1; index += 1) {
    const lower = values[index];
    const upper = values[index + 1];
    if (value > upper.value) continue;
    const span = upper.value - lower.value;
    const ratio = span > 0 ? (value - lower.value) / span : 0;
    const z = lower.targetZ + (upper.targetZ - lower.targetZ) * ratio;
    const percentile = percentileFromZ(z);
    return {
      text: `约P${percentile.toFixed(percentile < 10 || percentile > 90 ? 1 : 0).replace(/\.0$/, "")}`,
      z,
      percentile,
      approximate: true
    };
  }
  const last = values[values.length - 1];
  return { text: "约P97", z: last.targetZ, percentile: 97, approximate: true };
}

module.exports = {
  FENTON_METRICS,
  buildFentonCurves,
  fentonMeasurementPercentile,
  fentonValuesAt,
  getFentonReference,
  interpolateRows
};

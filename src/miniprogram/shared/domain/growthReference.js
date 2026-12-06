const { curveDefinitions, standards } = require("../../data/growthReferenceStandards");

const STANDARD_KEYS = ["who2006", "nhc"];
const Z_BOUNDARY_EPSILON = 1e-9;

function getGrowthReference(standardKey, metric, gender) {
  if (!STANDARD_KEYS.includes(standardKey) || !["male", "female"].includes(gender)) return null;
  const metricReference = standards[standardKey]?.metrics?.[metric];
  const genderReference = metricReference?.[gender];
  return genderReference ? { ...genderReference, sourceLabel: metricReference.sourceLabel } : null;
}

function referenceSourceOptions(metric) {
  return STANDARD_KEYS.map((key) => ({
    key,
    label: standards[key].metrics[metric].sourceLabel
  }));
}

function interpolateReferenceRow(reference, monthAge) {
  if (!reference || !Number.isFinite(monthAge) || monthAge < 0 || monthAge > reference.maxMonth) return null;
  const rows = monthAge < 24 && reference.pre24Rows ? reference.pre24Rows : reference.rows;
  const exact = rows.find((row) => Math.abs(row[0] - monthAge) < 1e-9);
  if (exact) return [...exact];
  const upperIndex = rows.findIndex((row) => row[0] > monthAge);
  if (upperIndex <= 0) return null;
  const lower = rows[upperIndex - 1];
  const upper = rows[upperIndex];
  const ratio = (monthAge - lower[0]) / (upper[0] - lower[0]);
  return lower.map((value, index) => {
    if (index === 0) return monthAge;
    if (value === null || upper[index] === null) return null;
    return value + (upper[index] - value) * ratio;
  });
}

function buildPercentileCurves(reference, maxMonth) {
  if (!reference) return [];
  const cappedMax = Math.min(Math.max(6, Math.ceil(Number(maxMonth) || 6)), reference.maxMonth);
  const endpoint = interpolateReferenceRow(reference, cappedMax);
  const sourceRows = reference.pre24Rows
    ? [
        ...reference.pre24Rows.filter((row) => row[0] <= Math.min(24, cappedMax)),
        ...reference.rows.filter((row) => row[0] >= 24 && row[0] <= cappedMax)
      ]
    : reference.rows.filter((row) => row[0] <= cappedMax);
  return curveDefinitions.map((definition, curveIndex) => {
    const points = sourceRows.map((row) => ({ monthAge: row[0], value: row[4 + curveIndex] }));
    const lastPoint = points[points.length - 1];
    if (endpoint && lastPoint?.monthAge < cappedMax) {
      points.push({ monthAge: cappedMax, value: endpoint[4 + curveIndex] });
    }
    return { ...definition, points };
  });
}

function zScoreFromLms(row, value) {
  const [, l, m, s] = row;
  if (![l, m, s, value].every(Number.isFinite) || value <= 0) return null;
  if (Math.abs(l) < 1e-9) return Math.log(value / m) / s;
  return (Math.pow(value / m, l) - 1) / (l * s);
}

function zScoreFromCurves(row, value) {
  const values = row.slice(4);
  if (value < values[0]) return -Infinity;
  if (value > values[6]) return Infinity;
  for (let index = 0; index < 6; index += 1) {
    if (value > values[index + 1]) continue;
    const span = values[index + 1] - values[index];
    const ratio = span > 0 ? (value - values[index]) / span : 0;
    return -3 + index + ratio;
  }
  return 3;
}

function erf(value) {
  const sign = value < 0 ? -1 : 1;
  const x = Math.abs(value);
  const t = 1 / (1 + 0.3275911 * x);
  const polynomial = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - polynomial * Math.exp(-x * x));
}

function percentileFromZ(z) {
  return 50 * (1 + erf(z / Math.sqrt(2)));
}

function percentileText(percentile) {
  const digits = percentile < 1 || percentile > 99 ? 1 : 0;
  return `约 P${percentile.toFixed(digits).replace(/\.0$/, "")}`;
}

function measurementPercentile(reference, monthAge, value) {
  if (!reference || !Number.isFinite(value) || value <= 0) return { text: "--", z: null, percentile: null };
  if (monthAge < 0 || monthAge > reference.maxMonth) return { text: "超出标准年龄范围", z: null, percentile: null };
  const row = interpolateReferenceRow(reference, monthAge);
  if (!row) return { text: "--", z: null, percentile: null };
  const z = reference.calculation === "lms" ? zScoreFromLms(row, value) : zScoreFromCurves(row, value);
  if (z === -Infinity || z < -3 - Z_BOUNDARY_EPSILON) return { text: "低于 P0.1", z, percentile: null };
  if (z === Infinity || z > 3 + Z_BOUNDARY_EPSILON) return { text: "高于 P99.9", z, percentile: null };
  if (!Number.isFinite(z)) return { text: "--", z: null, percentile: null };
  const percentile = percentileFromZ(z);
  return { text: percentileText(percentile), z, percentile };
}

module.exports = {
  STANDARD_KEYS,
  Z_BOUNDARY_EPSILON,
  buildPercentileCurves,
  getGrowthReference,
  interpolateReferenceRow,
  measurementPercentile,
  percentileFromZ,
  referenceSourceOptions
};

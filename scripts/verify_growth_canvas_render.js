#!/usr/bin/env node

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { performance } = require("node:perf_hooks");

const root = path.resolve(__dirname, "..");
const compilerCandidates = [
  path.join(root, "node_modules/typescript/lib/typescript.js"),
  "/Applications/wechatwebdevtools.app/Contents/Resources/vsextensions/node_modules/typescript/lib/typescript.js"
];
const compilerPath = compilerCandidates.find((candidate) => fs.existsSync(candidate));
if (!compilerPath) {
  throw new Error("TYPESCRIPT_COMPILER_NOT_FOUND: install TypeScript or WeChat DevTools");
}

const ts = require(compilerPath);
const componentPath = path.join(root, "src/miniprogram/components/growth-chart/index.ts");
const compiled = ts.transpileModule(fs.readFileSync(componentPath, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  fileName: componentPath,
  reportDiagnostics: true
});
const errors = (compiled.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
assert.deepEqual(errors, []);

let componentDefinition = null;
vm.runInNewContext(compiled.outputText, {
  Component(definition) {
    componentDefinition = definition;
  }
}, { filename: componentPath });
assert.ok(componentDefinition && componentDefinition.methods && componentDefinition.methods.drawChart);

function fakeContext() {
  const calls = [];
  const context = { calls };
  for (const method of [
    "arc", "beginPath", "clearRect", "closePath", "fill", "lineTo", "moveTo", "quadraticCurveTo",
    "restore", "rotate", "save", "setLineDash", "stroke", "translate"
  ]) {
    context[method] = (...args) => {
      assert.ok(args.every((value) => typeof value !== "number" || Number.isFinite(value)), `${method} received a non-finite coordinate`);
      calls.push([method, ...args]);
    };
  }
  context.fillText = (label, x, y) => {
    assert.equal(typeof label, "string");
    assert.ok(Number.isFinite(x) && Number.isFinite(y), "fillText received a non-finite coordinate");
    calls.push(["fillText", label, x, y]);
  };
  context.measureText = (label) => ({ width: String(label).length * 6 });
  return context;
}

function render(data, width) {
  const context = fakeContext();
  const instance = { data, ...componentDefinition.methods };
  instance.drawChart(context, width, 300);
  assert.ok(context.calls.some((call) => call[0] === "stroke"), "chart produced no stroke calls");
  assert.ok(context.calls.some((call) => call[0] === "fillText"), "chart produced no text calls");
  return context.calls.length;
}

const { buildGrowthSeries } = require(path.join(root, "src/miniprogram/shared/domain/chartData"));
const { buildPretermGrowthChartModel } = require(path.join(root, "src/miniprogram/shared/domain/growthChartModel"));
const { buildPercentileCurves, getGrowthReference } = require(path.join(root, "src/miniprogram/shared/domain/growthReference"));

const fullTermPoints = buildGrowthSeries([
  { _id: "w1", type: "weight", startTime: "2024-01-01T08:00:00.000Z", weightKg: 3.2 },
  { _id: "w2", type: "weight", startTime: "2024-04-01T08:00:00.000Z", weightKg: 6.1 }
], "2024-01-01").weight;
const fullTermData = {
  points: fullTermPoints,
  standards: buildPercentileCurves(getGrowthReference("who2006", "weight", "female"), 6),
  maxMonth: 6,
  xMode: "month",
  maxDays: 0,
  xTicks: [],
  boundaries: [],
  unit: "kg"
};

const pretermModel = buildPretermGrowthChartModel({
  baby: { id: "preterm", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224 },
  metric: "weight",
  points: fullTermPoints,
  standardKey: "who2006"
});
const pretermData = {
  points: pretermModel.userSeries,
  standards: pretermModel.standardSegments,
  maxMonth: 6,
  xMode: "days",
  maxDays: pretermModel.xAxis.maxDays,
  xTicks: pretermModel.xAxis.ticks,
  boundaries: pretermModel.boundaries,
  unit: "kg"
};

const widths = [320, 375, 430];
const commandCounts = {};
for (const width of widths) {
  commandCounts[`fullTerm${width}`] = render(fullTermData, width);
  commandCounts[`preterm${width}`] = render(pretermData, width);
}

const timings = [];
for (let index = 0; index < 200; index += 1) {
  const startedAt = performance.now();
  render(index % 2 ? fullTermData : pretermData, 375);
  timings.push(performance.now() - startedAt);
}
timings.sort((left, right) => left - right);
const percentile = (ratio) => timings[Math.min(timings.length - 1, Math.ceil(timings.length * ratio) - 1)];

console.log(JSON.stringify({
  compilerPath,
  widths,
  commandCounts,
  runs: timings.length,
  medianMs: Number(percentile(0.5).toFixed(3)),
  p95Ms: Number(percentile(0.95).toFixed(3)),
  maxMs: Number(timings[timings.length - 1].toFixed(3))
}));

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("charts page loads chart data from inside miniprogramRoot", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  assert.match(source, /require\("\.\.\/\.\.\/shared\/domain\/chartData"\)/);
  assert.ok(fs.existsSync(path.join(root, "src/miniprogram/shared/domain/chartData.js")));
  assert.doesNotMatch(source, /require\("\.\.\/\.\.\/\.\.\/shared\//);
});

test("charts page defaults to growth and weight with four metrics", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  assert.match(source, /activeView: "growth"/);
  assert.match(source, /activeMetric: "weight"/);
  for (const metric of ["weight", "height", "head", "bmi"]) {
    assert.match(markup, new RegExp(`data-metric="${metric}"`));
  }
  assert.doesNotMatch(markup, /图表功能后续提供/);
});

test("charts page starts with primary tabs without a redundant title row", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const styles = read("src/miniprogram/pages/charts/index.wxss");
  assert.doesNotMatch(markup, /class="page-header"|class="page-title"|class="baby-chip"/);
  assert.doesNotMatch(source, /babyAgeText|babyAvatarText|babyAvatarUrl|monthAgeText/);
  assert.doesNotMatch(styles, /\.page-header|\.page-title|\.baby-chip|\.baby-avatar/);
});

test("growth summary is compact and the chart does not repeat the selected metric title", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const styles = read("src/miniprogram/pages/charts/index.wxss");
  assert.match(markup, /class="summary-main"[\s\S]*class="summary-meta"[\s\S]*class="summary-value"/);
  assert.match(styles, /\.summary-card\s*\{[^}]*padding:\s*14rpx 20rpx/);
  assert.match(styles, /\.summary-main\s*\{[^}]*display:\s*flex/);
  assert.doesNotMatch(`${source}\n${markup}`, /growthTitle/);
});

test("all feeding layers stay enabled without toggle chips and sleep-only keeps its total curve", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const styles = read("src/miniprogram/pages/charts/index.wxss");
  assert.match(source, /tab === "all"[\s\S]*\{ sleep: true, feed: true, diaper: true \}/);
  assert.match(source, /sleepOnly: isSleepOnly\(chartLayers\)/);
  assert.doesNotMatch(markup, /data-layer=|onLayerToggle|toggle-chip|请选择至少一个图层/);
  assert.doesNotMatch(source, /onLayerToggle|toggleLayerState/);
  assert.match(markup, /睡眠时段\(左轴\)/);
  assert.match(markup, /wx:if="\{\{sleepOnly\}\}"[\s\S]*每日总睡眠\(右轴\)/);
  assert.match(styles, /\.feeding-legend\s*\{[^}]*grid-template-columns:\s*repeat\(5,\s*max-content\)/);
  assert.match(styles, /\.sleep-total\s*\{[^}]*grid-column:\s*1/);
});

test("feeding view has four tabs and feed-only interval and dual-axis milk charts", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const config = read("src/miniprogram/pages/charts/index.json");
  for (const tab of ["all", "sleep", "feed", "diaper"]) {
    assert.match(markup, new RegExp(`data-tab="${tab}"`));
  }
  assert.match(markup, /layers="\{\{chartLayers\}\}"/);
  assert.match(markup, /wx:if="\{\{feedingTab === 'feed'\}\}"[\s\S]*喂奶间隔[\s\S]*奶量/);
  assert.match(markup, /data-mode="all"/);
  assert.match(markup, /data-mode="day"/);
  assert.match(markup, /data-mode="night"/);
  assert.match(markup, /亲喂时长（左轴 · 分钟）/);
  assert.match(markup, /瓶喂奶量（右轴 · 毫升）/);
  assert.match(config, /range-dot-chart/);
  assert.match(source, /buildFeedIntervals\(feedingDays, intervalMode, dayWindow\)/);
  assert.match(source, /buildDailyMilkStats\(feedingDays\)/);
  assert.match(source, /key: "breast"[\s\S]*axis: "left"/);
  assert.match(source, /key: "bottle"[\s\S]*axis: "right"/);
});

test("feed-only time chart adds daily breast and bottle total polylines on separate axes", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const chart = read("src/miniprogram/components/feeding-chart/index.ts");
  const styles = read("src/miniprogram/pages/charts/index.wxss");
  assert.match(markup, /milk-axis="\{\{milkAxis\}\}"/);
  assert.match(markup, /日总亲喂×10h\(左轴\)/);
  assert.match(markup, /日总瓶喂ml\(右轴\)/);
  assert.match(source, /milkAxis: baseStepAxisRange\(feedingDays\.map\(\(day\) => Number\(day\.bottleMl \|\| 0\)\), 100, 6\)/);
  assert.match(chart, /const feedOnly = !layers\.sleep && layers\.feed && !layers\.diaper/);
  assert.match(chart, /Number\(day\.breastMinutes \|\| 0\) \/ 60 \* 10/);
  assert.match(chart, /Number\(day\.bottleMl \|\| 0\)/);
  assert.match(chart, /drawLineSeries\(context, breastPoints, "#1D4ED8"\)/);
  assert.match(chart, /drawLineSeries\(context, bottlePoints, "#0EA5E9"\)/);
  assert.match(source, /key: "breast", color: "#1D4ED8"/);
  assert.match(source, /key: "bottle", color: "#0EA5E9"/);
  assert.match(styles, /\.curve-deep\s*\{\s*color:\s*#1d4ed8/);
  assert.match(styles, /\.curve-light\s*\{\s*color:\s*#0ea5e9/);
  assert.match(markup, /legend-item curve-deep/);
  assert.match(markup, /legend-item curve-light/);
  assert.match(chart, /context\.lineTo\(points\[index\]\.x, points\[index\]\.y\)/);
  assert.match(chart, /context\.lineCap = "round"/);
  assert.match(chart, /context\.strokeStyle = "rgba\(255,255,255,\.9\)"/);
});

test("feeding day window is validated and persisted locally", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  assert.match(source, /wx\.getStorageSync\(DAY_WINDOW_STORAGE_KEY\)/);
  assert.match(source, /wx\.setStorageSync\(DAY_WINDOW_STORAGE_KEY, dayWindow\)/);
  assert.match(source, /dayWindow\.startHour >= dayWindow\.endHour/);
  assert.match(markup, /bindchange="onDayWindowStartChange"/);
  assert.match(markup, /bindchange="onDayWindowEndChange"/);
});

test("range chart draws max-min caps, average lines and breaks across missing days", () => {
  const source = read("src/miniprogram/components/range-dot-chart/index.ts");
  const pageSource = read("src/miniprogram/pages/charts/index.ts");
  assert.match(source, /const topY = y\(point\.max, axis\)/);
  assert.match(source, /const bottomY = y\(point\.min, axis\)/);
  assert.match(source, /context\.arc\(seriesX\(index\), y\(point\.avg, axis\)/);
  assert.match(source, /if \(!point \|\| !finite\(point\.avg\)\) \{\s*lineOpen = false/);
  assert.match(source, /series\.axis === "right" && rightAxis/);
  assert.match(source, /context\.lineTo\(px, py\)/);
  assert.doesNotMatch(source, /context\.bezierCurveTo/);
  assert.match(source, /series\.rangeColor \|\| series\.color/);
  assert.match(pageSource, /key: "interval", color: "#1D4ED8", rangeColor: "#E11D48"/);
  assert.match(pageSource, /key: "breast", color: "#1D4ED8", rangeColor: "#E11D48"/);
  assert.match(pageSource, /key: "bottle", color: "#0EA5E9", rangeColor: "#F59E0B"/);
});

test("charts page separates request sequences and rejects stale baby responses", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  assert.match(source, /resolveSeq: number/);
  assert.match(source, /growthSeq: number/);
  assert.match(source, /feedingSeq: number/);
  assert.match(source, /requestSeq !== chartsRuntime\.growthSeq \|\| chartsRuntime\.babySpaceId !== baby\.id/);
  assert.match(source, /requestSeq !== chartsRuntime\.feedingSeq \|\| chartsRuntime\.babySpaceId !== baby\.id/);
});

test("charts page has explicit loading, error, empty and no-baby states without evaluation copy", () => {
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const source = read("src/miniprogram/pages/charts/index.ts");
  assert.match(markup, /resolvingBaby/);
  assert.match(markup, /noBaby/);
  assert.match(markup, /growthError/);
  assert.match(markup, /feedingError/);
  assert.match(source, /同一天记录身高和体重后可生成 BMI/);
  assert.match(markup, /BMI（体质指数）用于描述体重与身高的相对关系/);
  assert.match(markup, /\{\{feedingEmptyText\}\}/);
  assert.match(source, /最近 7 天暂无喂养记录/);
  assert.doesNotMatch(`${source}\n${markup}`, /成长趋势平稳|夜间规律正在形成|健康正常|偏高|偏低/);
});

test("all canvas components use Canvas 2D, DPR scaling and structured properties", () => {
  const growth = read("src/miniprogram/components/growth-chart/index.ts");
  const feeding = read("src/miniprogram/components/feeding-chart/index.ts");
  const range = read("src/miniprogram/components/range-dot-chart/index.ts");
  const growthMarkup = read("src/miniprogram/components/growth-chart/index.wxml");
  const feedingMarkup = read("src/miniprogram/components/feeding-chart/index.wxml");
  const rangeMarkup = read("src/miniprogram/components/range-dot-chart/index.wxml");
  for (const source of [growth, feeding, range]) {
    assert.match(source, /wx\.createSelectorQuery\(\)/);
    assert.match(source, /\.in\(this\)/);
    assert.match(source, /pixelRatio/);
    assert.match(source, /context\.setTransform\(dpr/);
  }
  assert.match(growthMarkup, /type="2d"/);
  assert.match(feedingMarkup, /type="2d"/);
  assert.match(rangeMarkup, /type="2d"/);
  assert.match(rangeMarkup, /aria-label="\{\{ariaLabel\}\}"/);
  assert.match(growthMarkup, /aria-label="\{\{ariaLabel\}\}"/);
  assert.match(feedingMarkup, /aria-label="\{\{ariaLabel\}\}"/);
  assert.match(feeding, /for \(let value = axis\.min; value <= axis\.max; value \+= axis\.step\)/);
  assert.match(feeding, /if \(value % 2 !== 0\) continue/);
});

test("growth chart adds a compact source selector without changing page structure", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  const styles = read("src/miniprogram/pages/charts/index.wxss");
  assert.match(source, /activeGrowthStandard:\s*"who2006"/);
  assert.match(source, /onGrowthStandardChange/);
  assert.match(markup, /mode="selector"/);
  assert.match(markup, /bindchange="onGrowthStandardChange"/);
  assert.match(markup, /\{\{growthSourceLabel\}\}/);
  assert.match(styles, /\.source-picker/);
  assert.doesNotMatch(markup, /<text class="source-tag">WHO 2006<\/text>/);
});

test("standard switching recalculates local chart state without loading records", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const handler = source.slice(source.indexOf("onGrowthStandardChange"), source.indexOf("retryGrowth"));
  assert.match(handler, /applyGrowthMetric/);
  assert.doesNotMatch(handler, /loadGrowth|listGrowthRecords/);
});

test("growth legend uses percentiles and includes baby sex", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  const markup = read("src/miniprogram/pages/charts/index.wxml");
  for (const label of ["P0.1", "P2.3", "P15.9", "P50", "P84.1", "P97.7", "P99.9"]) {
    assert.match(markup, new RegExp(label.replace(".", "\\.")));
  }
  assert.match(markup, /\{\{babyLegendName\}\}/);
  assert.match(source, /（男）|（女）/);
  assert.match(markup, />百分位<\/text>/);
});

test("growth canvas aligns supplied percentile labels to curve endpoints", () => {
  const growth = read("src/miniprogram/components/growth-chart/index.ts");
  assert.match(growth, /drawCurveEndLabels/);
  assert.match(growth, /curve\.label/);
  assert.match(growth, /y:\s*y\(point\.value\)/);
  assert.doesNotMatch(growth, /minimumGap|naturalY/);
  assert.match(growth, /context\.fillText\(item\.label/);
  assert.match(growth, /const right = 54/);
});

test("growth page uses task two reference API and preserves unknown-sex and over-age states", () => {
  const source = read("src/miniprogram/pages/charts/index.ts");
  assert.match(source, /require\("\.\.\/\.\.\/shared\/domain\/growthReference"\)/);
  assert.match(source, /getGrowthReference\(standardKey, metric, baby\.gender\)/);
  assert.match(source, /measurementPercentile\(reference, latest\.monthAge, latest\.value\)/);
  assert.match(source, /reference \? Math\.min\(maxMonth, reference\.maxMonth\) : maxMonth/);
  assert.match(source, /baby\.gender === "unknown" \? "补充宝宝性别后显示标准参考" : ""/);
  assert.doesNotMatch(source, /percentileInterval|standardCurves|growthStandards\);/);
});

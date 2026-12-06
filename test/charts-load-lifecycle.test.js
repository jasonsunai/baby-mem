const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const chartPath = path.join(root, "src/miniprogram/pages/charts/index.ts");
let page;
let app;
let seed;
let growthResult;
let growthSettled;
let growthCalls;
let fallbackCalls;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flush() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function loadPage() {
  const originalLoad = Module._load;
  global.Page = (definition) => { page = definition; };
  global.wx = { hideTabBar() {} };
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== chartPath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/currentBabySpace") {
      return {
        handleAccessDenied: () => false,
        noAccessibleBabyMessage: () => "暂无可访问的宝宝空间",
        resolveAccessibleBabySpace: async () => {
          fallbackCalls += 1;
          return { babySpaceId: "", babySpaces: [], accessDenied: false };
        }
      };
    }
    if (request === "../../services/recordService") {
      return {
        listGrowthRecordsTracked: () => {
          growthCalls += 1;
          return { result: growthResult.promise, settled: growthSettled.promise };
        },
        listRecordsByDate: () => Promise.resolve({ records: [] })
      };
    }
    if (request === "../../services/logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    if (request === "../../shared/domain/chartData") {
      return {
        GROWTH_METRICS: { weight: { digits: 1, unit: "kg", label: "体重" }, height: { digits: 1, unit: "cm", label: "身高" }, head: { digits: 1, unit: "cm", label: "头围" }, bmi: { digits: 1, unit: "", label: "BMI" } },
        areAllLayersOff: () => false,
        buildGrowthSeries: () => ({ weight: [], height: [], head: [], bmi: [] }),
        normalizeFeedingDays: () => ({ days: [], hasRecords: false, summary: { sleepHours: 0, feedCount: 0, diaperCount: 0 } }),
        recentBusinessDates: () => ["2026-08-29"],
        sleepAxisRange: () => ({ min: 0, max: 24, step: 2 }),
        toggleLayerState: (layers) => layers,
        isSleepOnly: () => false
      };
    }
    if (request === "../../shared/domain/growthReference") return { referenceSourceOptions: () => [{ label: "WHO" }, { label: "NHC" }], getGrowthReference: () => null, buildPercentileCurves: () => [], measurementPercentile: () => ({ text: "--" }) };
    if (request === "../../shared/domain/growthChartModel") return { DISCLAIMER: "免责声明", buildPretermGrowthChartModel: () => ({}) };
    if (request === "../../shared/domain/growthAge") return { isPretermGestationalAge: () => false, profileKey: (baby) => `${baby.id}:${baby.birthday}` };
    if (request === "../../utils/recordTimeline") return { formatMonthDayAge: () => "0月0天" };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(chartPath)];
    require(chartPath);
  } finally {
    Module._load = originalLoad;
    delete global.Page;
  }
}

function contextFromPage() {
  const context = { data: { ...page.data }, patches: [], setData(patch) {
    this.patches.push(patch);
    Object.assign(this.data, patch);
  } };
  for (const [name, value] of Object.entries(page)) if (typeof value === "function") context[name] = value.bind(context);
  return context;
}

test.beforeEach(() => {
  seed = deferred();
  growthResult = deferred();
  growthSettled = deferred();
  growthCalls = 0;
  fallbackCalls = 0;
  app = { globalData: { defaultBabySpaceId: "", sessionSeedReady: seed.promise } };
  global.getApp = () => app;
  loadPage();
});

test("cold chart start waits for session seed and loads growth once without fallback", async () => {
  const context = contextFromPage();
  const baby = { id: "baby-1", name: "安安", birthday: "2026-06-13", gender: "unknown", gestationalAgeDays: null };
  const loading = context.resolveBabyAndLoad();
  await flush();
  assert.equal(fallbackCalls, 0);
  assert.equal(context.data.babyResolveState, "resolving");
  assert.equal(context.data.growthLoading, false);

  app.globalData.session = { babySpaces: [baby] };
  seed.resolve({ babySpaces: [baby] });
  await flush();
  assert.equal(fallbackCalls, 0);
  assert.equal(growthCalls, 1);
  assert.equal(context.data.babyResolveState, "ready");
  assert.equal(context.data.growthLoading, true);

  growthResult.resolve({ records: [] });
  growthSettled.resolve({ records: [] });
  await loading;
  assert.equal(growthCalls, 1);
  assert.equal(context.data.growthLoaded, true);
});

test("stale growth result keeps in-flight lock until revalidation settles", async () => {
  const context = contextFromPage();
  const baby = { id: "baby-1", name: "安安", birthday: "2026-06-13", gender: "unknown", gestationalAgeDays: null };
  app.globalData.session = { babySpaces: [baby] };
  const first = context.ensureGrowthLoaded;
  context.applyBabySeed(baby, "session", 0);
  const firstLoad = first(baby);
  await flush();
  const joined = first(baby);
  assert.equal(growthCalls, 1);
  growthResult.resolve({ records: [] });
  await joined;
  assert.equal(growthCalls, 1);
  let secondSettled = false;
  joined.then(() => { secondSettled = true; });
  await flush();
  assert.equal(secondSettled, true);
  growthSettled.resolve({ records: [] });
  await firstLoad;
});

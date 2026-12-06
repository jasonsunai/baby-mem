const { handleAccessDenied, noAccessibleBabyMessage, resolveAccessibleBabySpace } = require("../../services/currentBabySpace");
const { listGrowthRecordsTracked, listRecordsByDate } = require("../../services/recordService");
const { createLogger } = require("../../services/logger");
const {
  GROWTH_METRICS,
  HOUR_OPTIONS,
  baseStepAxisRange,
  buildDailyMilkStats,
  buildFeedIntervals,
  buildGrowthSeries,
  normalizeFeedingDays,
  recentBusinessDates,
  sleepAxisRange,
  isSleepOnly,
  valueAxisRange
} = require("../../shared/domain/chartData");
const {
  buildPercentileCurves,
  getGrowthReference,
  measurementPercentile,
  referenceSourceOptions
} = require("../../shared/domain/growthReference");
const { DISCLAIMER, buildPretermGrowthChartModel } = require("../../shared/domain/growthChartModel");
const { isPretermGestationalAge, profileKey } = require("../../shared/domain/growthAge");
const { formatMonthDayAge } = require("../../utils/recordTimeline");

type ChartsView = "growth" | "feeding";
type GrowthMetric = "weight" | "height" | "head" | "bmi";
type GrowthStandardKey = "who2006" | "nhc";
type FeedingTab = "all" | "sleep" | "feed" | "diaper";
type IntervalMode = "all" | "day" | "night";
type DayWindow = { startHour: number; endHour: number };
type BabySpace = {
  id: string;
  name: string;
  birthday: string;
  gender: "male" | "female" | "unknown";
  gestationalAgeDays: number | null;
  avatarFileId?: string;
  avatarUrl?: string;
};
type GrowthPoint = { date: string; startTime: string; monthAge: number; axisPositionDays?: number; ageContext?: { displayLabel: string }; value: number; creatorRelationLabel?: string };
type GrowthSeries = Record<GrowthMetric, GrowthPoint[]>;

const log = createLogger("chartsPage");
const chartsRuntime: {
  resolveSeq: number;
  growthSeq: number;
  feedingSeq: number;
  babySpaceId: string;
  profileKey: string;
  baby: BabySpace | null;
  growthRecords: unknown[] | null;
  growth: GrowthSeries | null;
  growthInFlight: { babySpaceId: string; seq: number; result: Promise<unknown>; settled: Promise<unknown> } | null;
} = {
  resolveSeq: 0,
  growthSeq: 0,
  feedingSeq: 0,
  babySpaceId: "",
  profileKey: "",
  baby: null,
  growthRecords: null,
  growth: null,
  growthInFlight: null
};

const METRIC_ORDER: GrowthMetric[] = ["weight", "height", "head", "bmi"];
const VIEW_LABELS: Record<ChartsView, string> = { growth: "成长", feeding: "喂养" };
const GENDER_LABELS = { male: "男宝", female: "女宝", unknown: "性别未设置" };
const GENDER_SUFFIXES = { male: "（男）", female: "（女）", unknown: "" };
const SESSION_SEED_WAIT_MS = 5000;
const DAY_WINDOW_STORAGE_KEY = "charts:feeding:day-window";
const DEFAULT_DAY_WINDOW: DayWindow = { startHour: 8, endHour: 20 };
const FEEDING_TABS: FeedingTab[] = ["all", "sleep", "feed", "diaper"];
const INTERVAL_MODES: IntervalMode[] = ["all", "day", "night"];
const INTERVAL_MODE_LABELS: Record<IntervalMode, string> = { all: "全天", day: "仅看白天", night: "仅看晚上" };
const FEEDING_TAB_LABELS: Record<FeedingTab, string> = { all: "喂养", sleep: "睡眠", feed: "喂奶", diaper: "尿片" };

function feedingChartState(tab: FeedingTab) {
  const chartLayers = tab === "all"
    ? { sleep: true, feed: true, diaper: true }
    : {
        sleep: tab === "sleep",
        feed: tab === "feed",
        diaper: tab === "diaper"
      };
  return {
    chartLayers,
    sleepOnly: isSleepOnly(chartLayers)
  };
}

function hourText(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

function dayWindowTexts(dayWindow: DayWindow) {
  return {
    dayWindowStartText: hourText(dayWindow.startHour),
    dayWindowEndText: hourText(dayWindow.endHour)
  };
}

function formatDate(date: string): string {
  if (!date) return "";
  return `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
}

function formatNumber(value: number, digits: number): string {
  const fixed = Number(value).toFixed(digits);
  return fixed.replace(/\.0+$|(\.\d*?)0+$/, "$1");
}

function babyLegendName(baby: BabySpace): string {
  return `${baby.name}${GENDER_SUFFIXES[baby.gender] || ""}`;
}

Page({
  data: {
    activeView: "growth" as ChartsView,
    activeMetric: "weight" as GrowthMetric,
    activeGrowthStandard: "who2006" as GrowthStandardKey,
    growthStandardIndex: 0,
    growthStandardOptions: referenceSourceOptions("weight"),
    growthSourceLabel: "世卫组织2006年儿童生长标准",
    feedingTab: "all" as FeedingTab,
    chartLayers: { sleep: true, feed: true, diaper: true },
    intervalMode: "all" as IntervalMode,
    hourOptions: HOUR_OPTIONS,
    dayWindow: { startHour: 8, endHour: 20 } as DayWindow,
    dayWindowStartIndex: 8,
    dayWindowEndIndex: 20,
    dayWindowStartText: "08:00",
    dayWindowEndText: "20:00",
    babyResolveState: "resolving",
    resolvingBaby: true,
    noBaby: false,
    noBabyMessage: "",
    babyName: "",
    babyLegendName: "",
    growthLoading: false,
    growthRefreshing: false,
    growthLoaded: false,
    growthError: "",
    growthPoints: [] as GrowthPoint[],
    growthStandards: [],
    growthMaxMonth: 6,
    growthXMode: "month",
    growthMaxDays: 0,
    growthXTicks: [],
    growthBoundaries: [],
    growthLegendGroups: [],
    growthNotes: [DISCLAIMER],
    isPretermGrowth: false,
    growthMetricLabel: "体重",
    growthMetricUnit: "kg",
    growthValueText: "--",
    growthDateText: "",
    growthDeltaText: "暂无有效记录",
    growthPercentileText: "--",
    growthSubtitle: "出生至 6 月龄",
    growthEmptyText: "暂无成长记录",
    growthAriaLabel: "体重成长曲线，暂无成长记录",
    showStandards: false,
    genderHint: "",
    feedingLoading: false,
    feedingLoaded: false,
    feedingError: "",
    feedingDays: [],
    feedingDateRange: "",
    feedingHasRecords: false,
    feedingTabHasRecords: false,
    feedingEmptyText: "最近 7 天暂无喂养记录",
    feedingSummary: { sleepHours: "0.0", feedCount: "0.0", diaperCount: "0.0" },
    sleepAxis: { min: 0, max: 24, step: 1 },
    milkAxis: { min: 0, max: 4, step: 1 },
    sleepOnly: false,
    feedingAriaLabel: "最近七天喂养时间分布",
    intervalChart: null,
    intervalAriaLabel: "最近七天喂奶间隔",
    feedingHasIntervals: false,
    intervalEmptyText: "最近 7 天暂无喂奶记录",
    milkChart: null,
    milkAriaLabel: "最近七天奶量",
    feedingHasMilk: false,
    milkEmptyText: "最近 7 天暂无喂奶记录",
    recordSheetVisible: false,
    recordList: [] as Array<{
      date: string;
      monthAge: string;
      title: string;
      detail: string;
      time: string;
      typeClass: string;
    }>,
    recordSheetTitle: "",
    recordEmptyText: ""
  },

  onLoad() {
    this.applyStoredDayWindow();
  },

  onShow() {
    wx.hideTabBar({ animation: false });
    this.resolveBabyAndLoad();
  },

  applyStoredDayWindow() {
    let dayWindow = { ...DEFAULT_DAY_WINDOW };
    try {
      const stored = wx.getStorageSync(DAY_WINDOW_STORAGE_KEY);
      const startHour = Number(stored && stored.startHour);
      const endHour = Number(stored && stored.endHour);
      if (Number.isInteger(startHour) && Number.isInteger(endHour) && startHour >= 0 && endHour <= 23 && startHour < endHour) {
        dayWindow = { startHour, endHour };
      }
    } catch (error) {
      log.warn("charts.daywindow.read_failed", "day window storage read failed", { error });
    }
    this.setData({
      dayWindow,
      dayWindowStartIndex: dayWindow.startHour,
      dayWindowEndIndex: dayWindow.endHour,
      ...dayWindowTexts(dayWindow)
    });
  },

  onShareAppMessage() {
    return {
      title: "奇宝记｜轻松记录宝宝成长",
      path: "/pages/charts/index"
    };
  },

  onShareTimeline() {
    return {
      title: "奇宝记｜轻松记录宝宝成长",
      query: ""
    };
  },

  onUnload() {
    chartsRuntime.resolveSeq += 1;
    chartsRuntime.growthSeq += 1;
    chartsRuntime.feedingSeq += 1;
  },

  readBabySeed(app): { baby: BabySpace | null; source: "runtime" | "session" | "none"; babySpaceId: string } {
    const session = app.globalData.session as { babySpaces?: BabySpace[] } | undefined;
    const requestedId = String(app.globalData.defaultBabySpaceId || "");
    const runtimeBaby = chartsRuntime.baby && (!requestedId || chartsRuntime.baby.id === requestedId) ? chartsRuntime.baby : null;
    const sessionBaby = session?.babySpaces?.find((item) => item.id === requestedId) || (!requestedId ? session?.babySpaces?.[0] : null) || null;
    const baby = runtimeBaby || sessionBaby;
    return { baby, source: runtimeBaby ? "runtime" : sessionBaby ? "session" : "none", babySpaceId: baby?.id || requestedId };
  },

  applyBabySeed(baby: BabySpace, source: "runtime" | "session", requestSeq: number): boolean {
    if (requestSeq !== chartsRuntime.resolveSeq) return false;
    const babyChanged = chartsRuntime.babySpaceId !== baby.id;
    const nextProfileKey = profileKey(baby);
    const profileChanged = chartsRuntime.profileKey !== nextProfileKey;
    if (babyChanged) {
      chartsRuntime.growth = null;
      chartsRuntime.growthRecords = null;
      chartsRuntime.growthSeq += 1;
      chartsRuntime.feedingSeq += 1;
    } else if (profileChanged && chartsRuntime.growthRecords) {
      chartsRuntime.growth = buildGrowthSeries(chartsRuntime.growthRecords, baby.birthday);
    }
    chartsRuntime.babySpaceId = baby.id;
    chartsRuntime.baby = baby;
    chartsRuntime.profileKey = nextProfileKey;
    this.setData({
      babyResolveState: "ready",
      resolvingBaby: false,
      noBaby: false,
      noBabyMessage: "",
      babyName: baby.name,
      babyLegendName: babyLegendName(baby),
      growthLoaded: Boolean(chartsRuntime.growth),
      ...(babyChanged ? { growthLoaded: false, growthError: "", growthPoints: [], feedingLoaded: false, feedingError: "", feedingDays: [] } : {})
    });
    if (chartsRuntime.growth) this.applyGrowthMetric(this.data.activeMetric as GrowthMetric);
    log.info("charts.resolve.seed", "baby seed applied", { requestSeq, babySpaceId: baby.id, seedSource: source });
    return true;
  },

  async waitForSessionSeed(seedPromise: Promise<unknown>): Promise<{ timedOut: boolean; value: unknown }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ timedOut: true; value: null }>((resolve) => {
      timer = setTimeout(() => resolve({ timedOut: true, value: null }), SESSION_SEED_WAIT_MS);
    });
    const value = await Promise.race([
      seedPromise.then((result) => ({ timedOut: false as const, value: result }), () => ({ timedOut: false as const, value: null })),
      timeout
    ]);
    if (timer) clearTimeout(timer);
    return value;
  },

  async resolveBabyAndLoad() {
    const requestSeq = ++chartsRuntime.resolveSeq;
    const app = getApp();
    const startedAt = Date.now();
    const initialSeed = this.readBabySeed(app);
    const seedPromise = (app.globalData.sessionSeedReady as Promise<unknown> | undefined) || Promise.resolve(null);
    let fallbackAttempted = false;
    const loadForBaby = async () => {
      if (requestSeq !== chartsRuntime.resolveSeq || !chartsRuntime.baby) return;
      await this.ensureGrowthLoaded(chartsRuntime.baby);
      if (requestSeq !== chartsRuntime.resolveSeq || !chartsRuntime.baby) return;
      if ((this.data.activeView as ChartsView) === "feeding" && !this.data.feedingLoaded) await this.loadFeeding();
    };
    const fallback = async (seedWasPending: boolean) => {
      if (fallbackAttempted || requestSeq !== chartsRuntime.resolveSeq) return;
      fallbackAttempted = true;
      const fallbackStartedAt = Date.now();
      log.info("charts.resolve.fallback.start", "baby list fallback start", { requestSeq, seedSource: "none", seedWasPending, usedBabySpaceListFallback: true });
      try {
        const result = await resolveAccessibleBabySpace(app);
        if (requestSeq !== chartsRuntime.resolveSeq) return;
        const baby = (result.babySpaces || []).find((item: BabySpace) => item.id === result.babySpaceId) || null;
        if (!baby) {
          this.setData({ babyResolveState: "error", resolvingBaby: false, noBaby: true, noBabyMessage: result.accessDenied ? "当前宝宝空间已不可访问" : noAccessibleBabyMessage(), growthLoading: false });
          return;
        }
        this.applyBabySeed(baby, "session", requestSeq);
        log.info("charts.resolve.fallback.ok", "baby list fallback resolved", { requestSeq, babySpaceId: baby.id, resolveDurationMs: Date.now() - fallbackStartedAt });
        await loadForBaby();
      } catch (error) {
        if (requestSeq !== chartsRuntime.resolveSeq) return;
        const denied = handleAccessDenied(app, error);
        this.setData({ babyResolveState: "error", resolvingBaby: false, noBaby: denied, noBabyMessage: denied ? "当前宝宝空间已不可访问" : "", growthLoading: false, growthError: denied ? "" : "宝宝信息加载失败，请重试" });
        log.error("charts.resolve.fallback.failed", "baby list fallback failed", { requestSeq, usedBabySpaceListFallback: true, error });
      }
    };
    const continueAfterSeed = async (seedWasPending: boolean) => {
      if (requestSeq !== chartsRuntime.resolveSeq) return;
      const seed = this.readBabySeed(app);
      if (seed.baby) {
        this.applyBabySeed(seed.baby, seed.source, requestSeq);
        await loadForBaby();
        return;
      }
      await fallback(seedWasPending);
    };

    if (initialSeed.baby) {
      this.applyBabySeed(initialSeed.baby, initialSeed.source, requestSeq);
      await loadForBaby();
      seedPromise.then(() => continueAfterSeed(true), () => continueAfterSeed(true)).catch(() => undefined);
      return;
    }

    this.setData({ babyResolveState: "resolving", resolvingBaby: true, noBaby: false, noBabyMessage: "", growthLoading: false });
    const waited = await this.waitForSessionSeed(seedPromise);
    if (requestSeq !== chartsRuntime.resolveSeq) return;
    log.info("charts.resolve.seed_wait", "session seed wait finished", { requestSeq, seedSource: "none", seedWasPending: true, seedWaitMs: Date.now() - startedAt, seedTimedOut: waited.timedOut });
    if (waited.timedOut) {
      this.setData({ babyResolveState: "error", resolvingBaby: false, growthLoading: false, growthError: "宝宝信息加载较慢，请重试" });
      seedPromise.then(() => continueAfterSeed(true), () => continueAfterSeed(true)).catch(() => undefined);
      return;
    }
    await continueAfterSeed(true);
  },

  async ensureGrowthLoaded(baby: BabySpace, forceRefresh = false): Promise<void> {
    if (!baby || chartsRuntime.babySpaceId !== baby.id) return;
    const existing = chartsRuntime.growthInFlight;
    if (existing?.babySpaceId === baby.id) {
      log.info("charts.growth.join", "joined growth request in flight", { babySpaceId: baby.id, growthJoinedInFlight: true, requestSeq: existing.seq });
      await existing.result;
      return;
    }
    const requestSeq = ++chartsRuntime.growthSeq;
    const keepContent = Boolean(chartsRuntime.growth);
    this.setData({ growthLoading: !keepContent, growthRefreshing: keepContent, growthError: "", babyResolveState: "ready" });
    const apply = (result) => {
      if (requestSeq !== chartsRuntime.growthSeq || chartsRuntime.babySpaceId !== baby.id) return;
      chartsRuntime.growthRecords = result.records || [];
      chartsRuntime.growth = buildGrowthSeries(chartsRuntime.growthRecords, baby.birthday);
      this.applyGrowthMetric(this.data.activeMetric as GrowthMetric);
      this.setData({ growthLoaded: true, growthLoading: false, growthRefreshing: false, growthError: "" });
    };
    const tracked = listGrowthRecordsTracked(baby.id, {
      forceRefresh,
      staleWhileRevalidateMs: 60000,
      onRevalidated: apply,
      onRevalidateError: (error) => log.warn("charts.growth.revalidate_failed", "growth background refresh failed", { babySpaceId: baby.id, error })
    });
    const token = { babySpaceId: baby.id, seq: requestSeq, result: Promise.resolve(null) as Promise<unknown>, settled: tracked.settled as Promise<unknown> };
    chartsRuntime.growthInFlight = token;
    token.result = tracked.result.then((result) => {
      apply(result);
      return result;
    }).catch((error) => {
      if (requestSeq !== chartsRuntime.growthSeq || chartsRuntime.babySpaceId !== baby.id) return null;
      if (handleAccessDenied(getApp(), error)) {
        this.setData({ babyResolveState: "error", noBaby: true, noBabyMessage: "当前宝宝空间已不可访问", growthLoading: false, growthRefreshing: false });
        return null;
      }
      log.error("charts.growth.failed", "growth records load failed", { babySpaceId: baby.id, error });
      this.setData({ growthLoading: false, growthRefreshing: false, growthError: "成长数据加载失败，请重试" });
      return null;
    });
    token.settled.then(() => {
      if (chartsRuntime.growthInFlight === token) chartsRuntime.growthInFlight = null;
    }, () => {
      if (chartsRuntime.growthInFlight === token) chartsRuntime.growthInFlight = null;
    });
    log.info("charts.growth.start", "growth load started", { requestSeq, babySpaceId: baby.id, growthLoadStarted: true, growthJoinedInFlight: false });
    await token.result;
  },

  async loadGrowth(forceRefresh = false) {
    if (chartsRuntime.baby) await this.ensureGrowthLoaded(chartsRuntime.baby, forceRefresh);
  },

  applyGrowthMetric(metric: GrowthMetric) {
    const baby = chartsRuntime.baby;
    const series = chartsRuntime.growth;
    if (!baby || !series) return;
    const config = GROWTH_METRICS[metric];
    const points = series[metric] || [];
    const latest = points[points.length - 1];
    const previous = points[points.length - 2];
    const standardKey = this.data.activeGrowthStandard as GrowthStandardKey;
    if (isPretermGestationalAge(baby.gestationalAgeDays)) {
      const model = buildPretermGrowthChartModel({ baby, metric, points, standardKey });
      const pretermPoints = model.userSeries as GrowthPoint[];
      const pretermLatest = pretermPoints[pretermPoints.length - 1];
      const pretermPrevious = pretermPoints[pretermPoints.length - 2];
      const delta = pretermLatest && pretermPrevious ? pretermLatest.value - pretermPrevious.value : null;
      const valueText = pretermLatest ? formatNumber(pretermLatest.value, config.digits) : "--";
      const deltaText = delta === null
        ? pretermLatest ? "暂无上次记录" : "暂无有效记录"
        : `较上次${delta >= 0 ? "增加" : "减少"} ${formatNumber(Math.abs(delta), config.digits)} ${config.unit}`;
      const emptyText = metric === "bmi" && !pretermLatest
        ? "同一天记录身高和体重后可生成 BMI"
        : !pretermLatest ? "暂无成长记录" : "";
      const genderText = GENDER_LABELS[baby.gender] || GENDER_LABELS.unknown;
      this.setData({
        activeMetric: metric,
        growthPoints: pretermPoints,
        growthStandards: model.standardSegments,
        growthMaxMonth: 6,
        growthXMode: "days",
        growthMaxDays: model.xAxis.maxDays,
        growthXTicks: model.xAxis.ticks,
        growthBoundaries: model.boundaries,
        growthLegendGroups: model.legendGroups,
        growthNotes: model.notes,
        isPretermGrowth: true,
        growthMetricLabel: config.label,
        growthMetricUnit: config.unit,
        growthValueText: valueText,
        growthDateText: pretermLatest ? formatDate(pretermLatest.date) : "",
        growthDeltaText: deltaText,
        growthPercentileText: model.latestPercentile.text,
        growthSubtitle: `出生起 · 早产儿 · ${genderText}`,
        growthEmptyText: emptyText,
        growthAriaLabel: `${config.label}早产儿成长曲线，${pretermLatest ? `最新值 ${valueText}${config.unit}` : emptyText}`,
        growthStandardOptions: model.sourceOptions,
        growthStandardIndex: model.sourceIndex,
        growthSourceLabel: model.sourceLabel,
        babyLegendName: babyLegendName(baby),
        showStandards: model.standardSegments.length > 0,
        genderHint: model.genderHint
      });
      return;
    }
    const reference = getGrowthReference(standardKey, metric, baby.gender);
    const maxMonth = Math.max(6, Math.ceil(latest?.monthAge || 0));
    const curves = buildPercentileCurves(reference, maxMonth);
    const sourceOptions = referenceSourceOptions(metric);
    const selectedIndex = standardKey === "nhc" ? 1 : 0;
    const sourceLabel = sourceOptions[selectedIndex].label;
    const percentile = latest
      ? measurementPercentile(reference, latest.monthAge, latest.value)
      : { text: "--" };
    const delta = latest && previous ? latest.value - previous.value : null;
    const valueText = latest ? formatNumber(latest.value, config.digits) : "--";
    const deltaText = delta === null
      ? latest ? "暂无上次记录" : "暂无有效记录"
      : `较上次${delta >= 0 ? "增加" : "减少"} ${formatNumber(Math.abs(delta), config.digits)} ${config.unit}`;
    const emptyText = metric === "bmi" && !latest
      ? "同一天记录身高和体重后可生成 BMI"
      : !latest ? "暂无成长记录" : "";
    const genderHint = baby.gender === "unknown" ? "补充宝宝性别后显示标准参考" : "";
    const genderText = GENDER_LABELS[baby.gender] || GENDER_LABELS.unknown;
    const endMonth = reference ? Math.min(maxMonth, reference.maxMonth) : maxMonth;
    const subtitle = `出生至 ${Math.max(6, endMonth)} 月龄 · ${genderText}`;
    this.setData({
      activeMetric: metric,
      growthPoints: points,
      growthStandards: curves,
      growthMaxMonth: maxMonth,
      growthXMode: "month",
      growthMaxDays: 0,
      growthXTicks: [],
      growthBoundaries: [],
      growthLegendGroups: [],
      growthNotes: [DISCLAIMER],
      isPretermGrowth: false,
      growthMetricLabel: config.label,
      growthMetricUnit: config.unit,
      growthValueText: valueText,
      growthDateText: latest ? formatDate(latest.date) : "",
      growthDeltaText: deltaText,
      growthPercentileText: percentile.text,
      growthSubtitle: subtitle,
      growthEmptyText: emptyText,
      growthAriaLabel: `${config.label}成长曲线，${latest ? `最新值 ${valueText}${config.unit}` : emptyText}`,
      growthStandardOptions: sourceOptions,
      growthStandardIndex: selectedIndex,
      growthSourceLabel: sourceLabel,
      babyLegendName: babyLegendName(baby),
      showStandards: curves.length > 0,
      genderHint
    });
  },

  async loadFeeding(forceRefresh = false) {
    const baby = chartsRuntime.baby;
    if (!baby) return;
    const requestSeq = ++chartsRuntime.feedingSeq;
    const dates = recentBusinessDates(new Date().toISOString(), 480, 7);
    const dateStart = dates[0];
    const dateEnd = dates[dates.length - 1];
    this.setData({ feedingLoading: !this.data.feedingLoaded, feedingError: "" });
    const apply = (result) => {
      if (requestSeq !== chartsRuntime.feedingSeq || chartsRuntime.babySpaceId !== baby.id) return;
      const timezoneOffsetMinutes = Number(result.timezoneOffsetMinutes || 480);
      const actualDates = recentBusinessDates(new Date().toISOString(), timezoneOffsetMinutes, 7);
      const normalized = normalizeFeedingDays(result.records || [], new Date().toISOString(), timezoneOffsetMinutes, actualDates);
      this.setData({
        feedingLoaded: true,
        feedingLoading: false,
        feedingError: "",
        feedingDays: normalized.days,
        feedingHasRecords: normalized.hasRecords,
        feedingDateRange: `${formatDate(actualDates[0])}—${formatDate(actualDates[actualDates.length - 1])}`,
        feedingSummary: {
          sleepHours: normalized.summary.sleepHours.toFixed(1),
          feedCount: normalized.summary.feedCount.toFixed(1),
          diaperCount: normalized.summary.diaperCount.toFixed(1)
        },
        sleepAxis: sleepAxisRange(normalized.days),
        feedingAriaLabel: `最近七天喂养时间分布，日均睡眠 ${normalized.summary.sleepHours.toFixed(1)} 小时，日均喂奶 ${normalized.summary.feedCount.toFixed(1)} 次，日均尿片 ${normalized.summary.diaperCount.toFixed(1)} 次`
      });
      this.applyFeedingDerived(normalized.days);
      if (normalized.invalidCount) {
        log.warn("charts.feeding.invalid_records", "invalid feeding records skipped", { babySpaceId: baby.id, count: normalized.invalidCount });
      }
    };
    try {
      const result = await listRecordsByDate(baby.id, dateStart, "all", dateEnd, {
        forceRefresh,
        staleWhileRevalidateMs: 60000,
        onRevalidated: apply,
        onRevalidateError: (error) => log.warn("charts.feeding.revalidate_failed", "feeding background refresh failed", { babySpaceId: baby.id, error })
      });
      apply(result);
    } catch (error) {
      if (requestSeq !== chartsRuntime.feedingSeq) return;
      if (handleAccessDenied(getApp(), error)) {
        this.setData({ noBaby: true, noBabyMessage: "当前宝宝空间已不可访问", feedingLoading: false });
        return;
      }
      log.error("charts.feeding.failed", "feeding records load failed", { babySpaceId: baby.id, dateStart, dateEnd, error });
      this.setData({ feedingLoading: false, feedingError: "喂养数据加载失败，请重试" });
    }
  },

  applyFeedingDerived(days) {
    const feedingDays = Array.isArray(days) ? days : [];
    const feedingTab = this.data.feedingTab as FeedingTab;
    const intervalMode = this.data.intervalMode as IntervalMode;
    const chartState = feedingChartState(feedingTab);
    const { chartLayers } = chartState;
    const feedingTabHasRecords = feedingDays.some((day) => (
      (chartLayers.sleep && day.sleep.length > 0)
      || (chartLayers.feed && day.feedCount > 0)
      || (chartLayers.diaper && day.diaperCount > 0)
    ));
    const dayWindow = {
      startMinute: this.data.dayWindow.startHour * 60,
      endMinute: this.data.dayWindow.endHour * 60
    };
    const intervals = buildFeedIntervals(feedingDays, intervalMode, dayWindow);
    const intervalPoints = intervals.map((item) => item.count > 0 ? {
      min: item.minMinutes / 60,
      max: item.maxMinutes / 60,
      avg: item.avgMinutes / 60
    } : null);
    const intervalValues = [];
    intervalPoints.forEach((point) => {
      if (point) intervalValues.push(point.min, point.max, point.avg);
    });
    const intervalAxis = valueAxisRange(intervalValues);
    const milkStats = buildDailyMilkStats(feedingDays);
    const breastPoints = milkStats.map((item) => item.breast.count > 0 ? item.breast : null);
    const bottlePoints = milkStats.map((item) => item.bottle.count > 0 ? item.bottle : null);
    const breastValues = [];
    const bottleValues = [];
    breastPoints.forEach((point) => {
      if (point) breastValues.push(point.min, point.max, point.avg);
    });
    bottlePoints.forEach((point) => {
      if (point) bottleValues.push(point.min, point.max, point.avg);
    });
    const daysModel = feedingDays.map((day) => ({ date: day.date, dateLabel: day.dateLabel }));
    this.setData({
      ...chartState,
      feedingTabHasRecords,
      feedingEmptyText: `最近 7 天暂无${FEEDING_TAB_LABELS[feedingTab]}记录`,
      milkAxis: baseStepAxisRange(feedingDays.map((day) => Number(day.bottleMl || 0)), 100, 6),
      intervalChart: {
        days: daysModel,
        series: [{ key: "interval", color: "#1D4ED8", rangeColor: "#E11D48", axis: "left", offset: 0, points: intervalPoints }],
        axes: {
          left: { ...intervalAxis, decimals: intervalAxis.step < 0.1 ? 2 : 1 },
          right: null
        }
      },
      feedingHasIntervals: intervals.some((item) => item.count > 0),
      intervalEmptyText: "所选时段内，每天至少 2 次喂奶才会生成间隔",
      intervalAriaLabel: `最近七天喂奶间隔，${INTERVAL_MODE_LABELS[intervalMode]}，工字表示每日最大和最小间隔，圆点折线表示平均间隔`,
      milkChart: {
        days: daysModel,
        series: [
          { key: "breast", color: "#1D4ED8", rangeColor: "#E11D48", axis: "left", offset: -0.45, points: breastPoints },
          { key: "bottle", color: "#0EA5E9", rangeColor: "#F59E0B", axis: "right", offset: 0.45, points: bottlePoints }
        ],
        axes: {
          left: { ...valueAxisRange(breastValues), decimals: 0 },
          right: { ...valueAxisRange(bottleValues), decimals: 0 }
        }
      },
      feedingHasMilk: milkStats.some((item) => item.breast.count > 0 || item.bottle.count > 0),
      milkEmptyText: "最近 7 天暂无有效亲喂时长或瓶喂奶量记录",
      milkAriaLabel: "最近七天奶量，左轴为每顿亲喂时长分钟数，右轴为每顿瓶喂奶量毫升数，工字表示每日最大和最小值，圆点折线表示平均值"
    });
  },

  onFeedingTabChange(event) {
    const feedingTab = event.currentTarget.dataset.tab as FeedingTab;
    if (!FEEDING_TABS.includes(feedingTab) || feedingTab === this.data.feedingTab) return;
    this.setData({ feedingTab });
    this.applyFeedingDerived(this.data.feedingDays);
  },

  onIntervalModeChange(event) {
    const intervalMode = event.currentTarget.dataset.mode as IntervalMode;
    if (!INTERVAL_MODES.includes(intervalMode) || intervalMode === this.data.intervalMode) return;
    this.setData({ intervalMode });
    this.applyFeedingDerived(this.data.feedingDays);
  },

  updateDayWindow(key: "startHour" | "endHour", event) {
    const hour = Number(event.detail.value);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return;
    const dayWindow = { ...this.data.dayWindow, [key]: hour };
    if (dayWindow.startHour >= dayWindow.endHour) {
      wx.showToast({ title: "白天开始时间需早于结束时间", icon: "none" });
      return;
    }
    this.setData({
      dayWindow,
      dayWindowStartIndex: dayWindow.startHour,
      dayWindowEndIndex: dayWindow.endHour,
      ...dayWindowTexts(dayWindow)
    });
    try {
      wx.setStorageSync(DAY_WINDOW_STORAGE_KEY, dayWindow);
    } catch (error) {
      log.warn("charts.daywindow.write_failed", "day window storage write failed", { error });
    }
    this.applyFeedingDerived(this.data.feedingDays);
  },

  onDayWindowStartChange(event) {
    this.updateDayWindow("startHour", event);
  },

  onDayWindowEndChange(event) {
    this.updateDayWindow("endHour", event);
  },

  onViewChange(event) {
    const view = event.currentTarget.dataset.view as ChartsView;
    if (!VIEW_LABELS[view] || view === this.data.activeView) return;
    this.setData({ activeView: view });
    if (view === "feeding" && !this.data.feedingLoaded && !this.data.feedingLoading) this.loadFeeding();
  },

  onMetricChange(event) {
    const metric = event.currentTarget.dataset.metric as GrowthMetric;
    if (!METRIC_ORDER.includes(metric) || metric === this.data.activeMetric) return;
    this.applyGrowthMetric(metric);
  },

  onGrowthStandardChange(event) {
    const index = Number(event.detail.value);
    if (![0, 1].includes(index)) return;
    const next = (index === 1 ? "nhc" : "who2006") as GrowthStandardKey;
    if (next === this.data.activeGrowthStandard) return;
    this.setData({ activeGrowthStandard: next, growthStandardIndex: index });
    this.applyGrowthMetric(this.data.activeMetric as GrowthMetric);
  },

  retryGrowth() {
    this.loadGrowth(true);
  },

  retryFeeding() {
    this.loadFeeding(true);
  },

  retryBaby() {
    this.resolveBabyAndLoad();
  },

  openGrowthRecords() {
    const metric = this.data.activeMetric as GrowthMetric;
    if (metric === "bmi") return;
    const baby = chartsRuntime.baby;
    const series = chartsRuntime.growth;
    if (!baby || !series) return;
    const config = GROWTH_METRICS[metric];
    const points = ((this.data.isPretermGrowth ? this.data.growthPoints : series[metric]) || []).slice().reverse() as GrowthPoint[];
    const typeClassMap: Record<string, string> = {
      weight: "record-weight",
      height: "record-height",
      head: "record-head-circumference"
    };
    const typeClass = typeClassMap[metric] || "";
   const recordList = points.map((point) => {
      const timeDate = new Date(point.startTime || "");
      const time = Number.isFinite(timeDate.getTime())
        ? `${String(timeDate.getHours()).padStart(2, "0")}:${String(timeDate.getMinutes()).padStart(2, "0")}`
        : "--:--";
      return {
        date: formatDate(point.date),
        monthAge: point.ageContext?.displayLabel || formatMonthDayAge(baby.birthday, point.date),
        title: config.label,
        detail: `${formatNumber(point.value, config.digits)} ${config.unit}`,
        time: `${time} · 记录人：${point.creatorRelationLabel || "未填写身份"}`,
        typeClass
      };
    });
    this.setData({
      recordSheetVisible: true,
      recordSheetTitle: `${config.label}记录`,
      recordList,
      recordEmptyText: `暂无${config.label}记录`
    });
  },

  closeGrowthRecords() {
    this.setData({ recordSheetVisible: false });
  }
});

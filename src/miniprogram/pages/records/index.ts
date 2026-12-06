const { getHome } = require("../../services/summaryService");
const { deleteRecord, listRecordHistory, listRecordsByDate, updateRecord } = require("../../services/recordService");
const { selectAndUploadNotePhoto: uploadEditedNotePhoto } = require("../../services/cloudFile");
const { accessDeniedMessage, handleAccessDenied, isAccessDeniedError, noAccessibleBabyMessage, readBabySpaceCandidate, resolveAccessibleBabySpace } = require("../../services/currentBabySpace");
const {
  beginHistoryLoad,
  buildRecordDayGroups,
  collectAffectedDates,
  addBusinessDays,
  businessDate,
  invalidateHistoryLoad,
  isHistoryLoadCurrent,
  rebuildDayGroupTitles,
  recordTypeClass
} = require("../../utils/recordTimeline");
const { buildSleepEditPatch, prepareSleepEdit } = require("../../utils/sleepEdit");
const { applyRecordWriteToHome, buildHomeHeader, buildLastRecords, reconcileHomeWithRecords, selectLatestSleepRecord } = require("../../utils/homePresentation");
const { beginHomeRequest, createHomeRequestCoordinator, invalidateHomeRequests, settleHomeRequest } = require("../../utils/homeRequestCoordinator");
const { beginDateRefresh, createDateRefreshCoordinator, currentDateRefreshDates, resetDateRefreshCoordinator } = require("../../utils/dateRefreshCoordinator");
const { createPostWriteRefreshCoordinator, resetPostWriteRefreshCoordinator, schedulePostWriteRefresh } = require("../../utils/postWriteRefreshCoordinator");
const { RECORD_FILTER_OPTIONS, deriveFilteredDayGroups, toggleRecordFilter } = require("../../utils/recordFilter");
const { hasFutureRecordTime, recordTimeErrorMessage } = require("../../utils/recordTimeValidation");
const { createLogger } = require("../../services/logger");
const Dialog = require("../../services/dialog");
const Toast = require("../../services/toast");

type RecordType = "breastFeed" | "bottleFeed" | "diaper" | "sleep" | "weight" | "height" | "headCircumference" | "other" | "supplement";
type FeedType = "formula" | "breastMilk";
type DiaperType = "pee" | "poop" | "both";
type SupplementType = "ad" | "d3" | "probiotic" | "dha" | "iron" | "calcium";
type LastRecordType = "breastFeed" | "bottleFeed" | "sleep" | "pee" | "poop";
type TimeTarget = "editStart" | "editEnd";
type EditNotePhotoData = {
  editNotePhotoFileId: string;
  editNotePhotoUrl: string;
  editNotePhotoUploading: boolean;
};
type EditNotePhotoContext = {
  data: EditNotePhotoData & { editType: string; submittingRecord: boolean };
  ensureCanSave(): string | null;
  getBabySpaceId(): string;
  setData(patch: Partial<EditNotePhotoData>): void;
};

type CareRecord = {
  _id?: string;
  id?: string;
  displayId?: string;
  sourceRecordId?: string;
  type: RecordType;
  typeLabel?: string;
  detailLabel?: string;
  creatorRelationLabel?: string;
  startTime?: string;
  endTime?: string | null;
  originalStartTime?: string;
  originalEndTime?: string | null;
  feedType?: FeedType;
  amountMl?: number;
  durationMinutes?: number;
  weightKg?: number;
  heightCm?: number;
  headCircumferenceCm?: number;
  breastLeftDurationMinutes?: number;
  breastRightDurationMinutes?: number;
  diaperType?: DiaperType;
  supplementType?: SupplementType;
  peeColor?: string;
  poopColor?: string;
  poopTexture?: string;
  poopPhotoFileId?: string;
  poopPhotoUrl?: string;
  notePhotoFileId?: string;
  notePhotoUrl?: string;
  note?: string;
};

type SummaryMetric = {
  key: string;
  label: string;
  iconClass: string;
  valueText: string;
  subText: string;
};

type DayGroupView = {
  date: string;
  title: string;
  summaryMetrics: SummaryMetric[];
  records: ReturnType<typeof buildDisplayRecords>;
};

const log = createLogger("page.records");
const HOME_SWR_MS = 60 * 1000;
const RECORDS_SWR_MS = 60 * 1000;
const recordsRuntime = {
  babySpaceId: "",
  birthday: "",
  recordsByKey: new Map<string, CareRecord>(),
  allDayGroups: [] as DayGroupView[],
  dayGroups: [] as DayGroupView[],
  selectedFilters: [] as string[],
  initialSeq: 0,
  homeRequests: createHomeRequestCoordinator(),
  dateRefreshes: createDateRefreshCoordinator(),
  postWriteRefreshes: createPostWriteRefreshCoordinator({ delayMs: 300 }),
  editNotePhotoUpload: null as symbol | null,
  historySeq: 0,
    historyLoading: false
  };

type HomeRequestToken = {
  seq: number;
  babySpaceId: string;
  kind: "initial" | "retry" | "background";
  ownsLoading: boolean;
};

type InitialLoadOptions = {
  forceRefresh?: boolean;
  accessFallbackAttempted?: boolean;
  recordRetryAttempted?: boolean;
  babySpaceId?: string;
  inheritedAuthWaitMs?: number;
};

type SessionBaby = { id?: string; birthday?: string };

function isValidBirthday(value: unknown): value is string {
  const text = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

function resolveCurrentBabyBirthday(
  home: { baby?: { birthday?: string } } | null | undefined,
  session: { babySpaces?: SessionBaby[] } | null | undefined,
  babySpaceId: string,
  runtimeBirthday = ""
): string {
  const homeBirthday = home?.baby?.birthday;
  if (isValidBirthday(homeBirthday)) return homeBirthday;
  const sessionBirthday = session?.babySpaces?.find((baby) => baby.id === babySpaceId)?.birthday;
  if (isValidBirthday(sessionBirthday)) return sessionBirthday;
  return isValidBirthday(runtimeBirthday) ? runtimeBirthday : "";
}

function today(): string {
  return businessDate(new Date().toISOString());
}

function yesterday(): string {
  return addBusinessDays(today(), -1);
}

function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );
}

function formatDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDateTime(date: Date): string {
  return `${formatDate(date)} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function formatClock(isoTime?: string): string {
  const date = new Date(isoTime || "");
  return Number.isFinite(date.getTime())
    ? `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
    : "--:--";
}

function formatRecordTime(record: CareRecord): string {
  const start = record.startTime ? formatDateTime(new Date(record.startTime)) : "暂无时间";
  if (record.type === "sleep" && record.endTime) return `${start} 至 ${formatDateTime(new Date(record.endTime))}`;
  if (record.type === "breastFeed" && record.startTime) {
    if (record.endTime) return `${start} 至 ${formatDateTime(new Date(record.endTime))}`;
    const duration = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0) || Number(record.durationMinutes || 0);
    return `${start} 至 ${formatDateTime(new Date(new Date(record.startTime).getTime() + duration * 60000))}`;
  }
  return start;
}

function formatCompactDuration(minutes: number): string {
  const safeMinutes = Math.max(0, Number(minutes || 0));
  const hours = Math.floor(safeMinutes / 60);
  const rest = safeMinutes % 60;
  if (!hours) return safeMinutes ? `${rest}m` : "";
  return rest ? `${hours}h${rest}m` : `${hours}h`;
}

function sanitizeDecimalInput(value: string): string {
  const text = String(value || "").replace(/[^\d.]/g, "");
  const dot = text.indexOf(".");
  if (dot < 0) return text;
  return `${text.slice(0, dot).replace(/\./g, "") || "0"}.${text.slice(dot + 1).replace(/\./g, "").slice(0, 2)}`;
}

function normalizeDiaperDetailInput(diaperType: DiaperType, detail: { peeColor?: string; poopColor?: string; poopTexture?: string }) {
  const hasPee = diaperType === "pee" || diaperType === "both";
  const hasPoop = diaperType === "poop" || diaperType === "both";
  return {
    peeColor: hasPee ? detail.peeColor || "" : "",
    poopColor: hasPoop ? detail.poopColor || "" : "",
    poopTexture: hasPoop ? detail.poopTexture || "" : ""
  };
}

function emptyRangeCareSummary() {
  return { breastFeedCount: 0, breastFeedMinutes: 0, bottleFeedCount: 0, bottleAmountMl: 0, sleepMinutes: 0, sleepCount: 0, peeCount: 0, poopCount: 0 };
}

function buildSummaryMetrics(summary: ReturnType<typeof emptyRangeCareSummary>): SummaryMetric[] {
  return [
    { key: "breastFeed", label: "亲喂", iconClass: "metric-breast", valueText: `${summary.breastFeedCount || 0}次`, subText: formatCompactDuration(summary.breastFeedMinutes || 0) },
    { key: "bottleFeed", label: "瓶喂", iconClass: "metric-bottle", valueText: `${summary.bottleFeedCount || 0}次`, subText: `${summary.bottleAmountMl || 0}ml` },
    { key: "poop", label: "大便", iconClass: "metric-poop", valueText: `${summary.poopCount || 0}次`, subText: "" },
    { key: "pee", label: "小便", iconClass: "metric-pee", valueText: `${summary.peeCount || 0}次`, subText: "" },
    { key: "sleep", label: "睡眠", iconClass: "metric-sleep", valueText: `${summary.sleepCount || 0}次`, subText: formatCompactDuration(summary.sleepMinutes || 0) }
  ];
}

function buildDisplayRecords(records: CareRecord[]) {
  return (records || []).map((record) => ({
    ...record,
    id: record.sourceRecordId || record.id || record._id || "",
    displayId: record.displayId || record.id || record._id || "",
    timeText: formatRecordTime(record),
    clockText: formatClock(record.startTime),
    typeClass: recordTypeClass(record),
    typeText: record.typeLabel || record.type,
    detailText: record.detailLabel || record.note || "-",
    noteText: String(record.note || "").trim(),
    hasNote: Boolean(String(record.note || "").trim()),
    creatorText: record.creatorRelationLabel || "未填写身份"
  }));
}

function buildRecordFilterSummary(filters: string[], emptyLabel = "全部类型"): string {
  if (!filters.length) return `筛选内容：${emptyLabel}`;
  const labels = filters
    .map((key) => RECORD_FILTER_OPTIONS.find((option) => option.key === key)?.label || key)
    .filter(Boolean);
  const visibleCount = 5;
  const summary = labels.length <= visibleCount ? labels.join("、") : `${labels.slice(0, visibleCount).join("、")}等${labels.length}项`;
  return `筛选内容：${summary}`;
}

function buildRecordFilterOptions(filters: string[], allSelected = filters.length === 0) {
  const selected = new Set(filters);
  return RECORD_FILTER_OPTIONS.map((option) => ({
    ...option,
    selected: option.key === "all" ? allSelected : selected.has(option.key)
  }));
}

function toDayGroupView(group: { date: string; title: string; summary: ReturnType<typeof emptyRangeCareSummary>; records: CareRecord[] }): DayGroupView {
  return { date: group.date, title: group.title, summaryMetrics: buildSummaryMetrics(group.summary), records: buildDisplayRecords(group.records) };
}

function recordKey(record: CareRecord): string {
  return record.displayId || record.id || record._id || "";
}

function sourceRecordKey(record: CareRecord): string {
  return record.sourceRecordId || record.id || record._id || "";
}

function indexRecords(records: CareRecord[]) {
  for (const record of records || []) {
    const key = recordKey(record);
    if (key) recordsRuntime.recordsByKey.set(key, record);
    const sourceKey = sourceRecordKey(record);
    if (sourceKey) recordsRuntime.recordsByKey.set(sourceKey, record);
  }
}

function applyRecordWriteLocally(oldRecord: CareRecord | null, newRecord: CareRecord | null, dates: string[], birthday = ""): Record<string, DayGroupView> {
  if (!oldRecord && !newRecord && !dates.length) return {};
  const changedSourceIds = new Set([oldRecord, newRecord].map((record) => record && sourceRecordKey(record)).filter(Boolean) as string[]);
  for (const [key, record] of recordsRuntime.recordsByKey) {
    if (changedSourceIds.has(sourceRecordKey(record))) recordsRuntime.recordsByKey.delete(key);
  }
  if (newRecord) indexRecords([newRecord]);

  const records = Array.from(new Set(recordsRuntime.recordsByKey.values()));
  const requiredDates = Array.from(new Set([...dates, ...recordsRuntime.allDayGroups.map((group) => group.date)]));
  const rebuiltGroups = buildRecordDayGroups(records, {
    birthday,
    today: today(),
    requiredDates
  }).map(toDayGroupView);
  const stableGroups = birthday
    ? rebuiltGroups
    : rebuiltGroups.map((group) => {
        const previous = recordsRuntime.allDayGroups.find((item) => item.date === group.date);
        return previous ? { ...group, title: rebuildDayGroupTitles([previous], "", today())[0].title } : group;
      });
  recordsRuntime.allDayGroups = stableGroups;
  const filteredGroups = deriveFilteredDayGroups(stableGroups, recordsRuntime.selectedFilters || [], [today(), yesterday()]);
  recordsRuntime.dayGroups = filteredGroups;
  return { dayGroups: filteredGroups };
}

function resetRuntime(babySpaceId = "") {
  recordsRuntime.babySpaceId = babySpaceId;
  recordsRuntime.birthday = "";
  recordsRuntime.recordsByKey.clear();
  recordsRuntime.allDayGroups = [];
  recordsRuntime.dayGroups = [];
  recordsRuntime.selectedFilters = [];
  recordsRuntime.initialSeq += 1;
  invalidateHomeRequests(recordsRuntime.homeRequests, babySpaceId);
  resetDateRefreshCoordinator(recordsRuntime.dateRefreshes, babySpaceId);
  resetPostWriteRefreshCoordinator(recordsRuntime.postWriteRefreshes);
  recordsRuntime.historySeq += 1;
  recordsRuntime.historyLoading = false;
}

Page({
  data: {
    home: null,
    homeHeader: null,
    lastRecords: null,
    homeLoading: true,
    homeLoadFailed: false,
    homeSyncState: "idle",
    homeSyncError: "",
    recordsLoading: true,
    recordsLoadFailed: false,
    noBabySpace: false,
    currentBabySpaceId: "",
    dayGroups: [] as DayGroupView[],
    recordFilters: [] as string[],
    recordFilterSummary: "筛选内容：全部类型",
    recordFilterOptions: buildRecordFilterOptions([]),
    filterSheetVisible: false,
    historyLoading: false,
    historyLoadFailed: false,
    historyCursor: "",
    hasMoreHistory: true,
    quickRecordVisible: false,
    submittingRecord: false,
    editingRecordId: "",
    editSheetVisible: false,
    editType: "" as "" | RecordType,
    editSleepOngoing: false,
    editStartTimestamp: Date.now(),
    editEndTimestamp: Date.now(),
    editStartText: "",
    editEndText: "",
    editFeedType: "formula" as FeedType,
    editAmountMl: 120,
    editWeightKg: 3.5 as number | string,
    editHeightCm: 50 as number | string,
    editHeadCircumferenceCm: 35 as number | string,
    editBreastLeftMinutes: 0,
    editBreastRightMinutes: 0,
    editDiaperType: "pee" as DiaperType,
    editSupplementType: "ad" as SupplementType,
    editPeeColor: "",
    editPoopColor: "",
    editPoopTexture: "",
    editPoopPhotoFileId: "",
    editPoopPhotoUrl: "",
    editPoopPhotoTempPath: "",
    editPoopPhotoUploading: false,
    editNotePhotoFileId: "",
    editNotePhotoUrl: "",
    editNotePhotoUploading: false,
    editNote: "",
    timePickerVisible: false,
    timePickerTarget: "editStart" as TimeTarget,
    timePickerValue: Date.now(),
    peeColorOptions: ["无色", "淡黄", "深黄", "红"],
    poopColorOptions: ["黄", "绿", "白", "红"],
    poopTextureOptions: ["稀水样", "泡沫状", "糊状", "成形"]
  },

  onShow() {
    if (wx.hideTabBar) wx.hideTabBar({ animation: false });
    if (wx.showShareMenu) {
      wx.showShareMenu({
        menus: ["shareAppMessage", "shareTimeline"],
        fail: (error) => log.warn("records.share_menu.failed", "records share menu enable failed", { error })
      });
    }
    this.loadInitial();
  },

  onReachBottom() {
    this.loadMoreHistory();
  },

  onShareAppMessage() {
    return {
      title: "奇宝记｜轻松记录宝宝成长",
      path: "/pages/records/index"
    };
  },

  onShareTimeline() {
    return {
      title: "奇宝记｜轻松记录宝宝成长",
      query: ""
    };
  },

  onUnload() {
    recordsRuntime.editNotePhotoUpload = null;
    resetPostWriteRefreshCoordinator(recordsRuntime.postWriteRefreshes);
  },

  getBabySpaceId(): string {
    return (this.data.currentBabySpaceId as string) || recordsRuntime.babySpaceId || String(getApp().globalData.defaultBabySpaceId || "");
  },

  getCurrentBabyBirthday(home = this.data.home): string {
    const app = getApp();
    const session = app.globalData.session as { babySpaces?: SessionBaby[] } | undefined;
    const birthday = resolveCurrentBabyBirthday(home, session, this.getBabySpaceId(), recordsRuntime.birthday);
    if (birthday) recordsRuntime.birthday = birthday;
    return birthday;
  },

  async resolveBabySpace(forceRefresh = false): Promise<{ babySpaceId: string; accessDurationMs: number }> {
    const app = getApp();
    const startedAt = Date.now();
    const candidate = readBabySpaceCandidate(app);
    const session = app.globalData.session as { babySpaces?: SessionBaby[] } | undefined;
    const sessionBirthday = resolveCurrentBabyBirthday(null, session, candidate.babySpaceId, recordsRuntime.birthday);
    if (sessionBirthday) recordsRuntime.birthday = sessionBirthday;
    if (candidate.babySpaceId && !forceRefresh) {
      log.info("records.initial.candidate", "use local baby candidate before auth completes", candidate);
      return { babySpaceId: candidate.babySpaceId, accessDurationMs: Date.now() - startedAt };
    }
    if (!app.globalData.authReadyDone && app.globalData.authReady) await app.globalData.authReady;
    const access = await resolveAccessibleBabySpace(app, { forceRefresh });
    if (!access.babySpaceId && access.accessDenied) Toast.show(accessDeniedMessage());
    return { babySpaceId: access.babySpaceId, accessDurationMs: Date.now() - startedAt };
  },

  async loadInitial(options: InitialLoadOptions = {}) {
    const startedAt = Date.now();
    const authWasPending = Boolean(!getApp().globalData.authReadyDone && getApp().globalData.authReady);
    const authWaitStartedAt = Date.now();
    invalidateHomeRequests(recordsRuntime.homeRequests, recordsRuntime.babySpaceId);
    resetDateRefreshCoordinator(recordsRuntime.dateRefreshes, recordsRuntime.babySpaceId);
    resetPostWriteRefreshCoordinator(recordsRuntime.postWriteRefreshes);
    invalidateHistoryLoad(recordsRuntime);
    this.setData({ historyLoading: false, historyCursor: "", hasMoreHistory: false });
    let resolved;
    try {
      resolved = options.babySpaceId
        ? { babySpaceId: options.babySpaceId, accessDurationMs: 0 }
        : await this.resolveBabySpace(Boolean(options.forceRefresh));
    } catch (error) {
      log.error("records.initial.failed", "records access resolution failed", { durationMs: Date.now() - startedAt, error });
      this.setData({ homeLoading: false, recordsLoading: false, homeLoadFailed: true, recordsLoadFailed: true });
      return;
    }
    const authWaitMs = Number(options.inheritedAuthWaitMs || 0) + (authWasPending && !options.babySpaceId ? Date.now() - authWaitStartedAt : 0);
    const { babySpaceId, accessDurationMs } = resolved;
    if (!babySpaceId) {
      resetRuntime();
      this.setData({ home: null, homeHeader: null, lastRecords: null, dayGroups: [], recordFilters: [], recordFilterSummary: buildRecordFilterSummary([]), recordFilterOptions: buildRecordFilterOptions([]), filterSheetVisible: false, currentBabySpaceId: "", noBabySpace: true, homeLoading: false, recordsLoading: false, homeLoadFailed: false, recordsLoadFailed: false, historyCursor: "", hasMoreHistory: false });
      return;
    }
    const previousBabySpaceId = recordsRuntime.babySpaceId;
    const babySpaceChanged = babySpaceId !== previousBabySpaceId;
    if (babySpaceChanged) {
      resetRuntime(babySpaceId);
      this.setData({
        home: null,
        homeHeader: null,
        lastRecords: null,
        dayGroups: [],
        homeLoading: true,
        homeLoadFailed: false,
        homeSyncState: "idle",
        homeSyncError: "",
        recordsLoading: true,
        recordsLoadFailed: false,
        recordFilters: [],
        recordFilterSummary: buildRecordFilterSummary([]),
        recordFilterOptions: buildRecordFilterOptions([]),
        filterSheetVisible: false,
        historyLoading: false,
        historyLoadFailed: false,
        historyCursor: "",
        hasMoreHistory: false
      });
    }
    const initialSeq = ++recordsRuntime.initialSeq;
    const todayText = today();
    const yesterdayText = yesterday();
    const homeRequest = beginHomeRequest(recordsRuntime.homeRequests, { babySpaceId, kind: "initial", ownsLoading: true });
    const dateRefreshCheckpoint = recordsRuntime.dateRefreshes.nextSeq;
    const forceRefresh = Boolean(options.forceRefresh);
    this.setData({
      currentBabySpaceId: babySpaceId,
      noBabySpace: false,
      homeLoading: babySpaceChanged || forceRefresh || !this.data.home,
      recordsLoading: babySpaceChanged || forceRefresh || !(this.data.dayGroups as DayGroupView[]).length,
      homeLoadFailed: false,
      recordsLoadFailed: false,
      historyLoadFailed: false
    });
    log.info("records.initial.start", "records initial load start", { babySpaceId, dateStart: yesterdayText, dateEnd: todayText, accessDurationMs });
    const dataWaitStartedAt = Date.now();
    const homePromise = settle(getHome(babySpaceId, undefined, {
        forceRefresh,
        staleWhileRevalidateMs: forceRefresh ? 0 : HOME_SWR_MS,
        onRevalidated: (home) => {
          if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
          if (recordsRuntime.homeRequests.nextSeq !== homeRequest.seq) return;
          const background = beginHomeRequest(recordsRuntime.homeRequests, { babySpaceId, kind: "background", ownsLoading: false });
          this.completeHomeSuccess(background, home, true);
        },
        onRevalidateError: (error) => {
          if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
          if (isAccessDeniedError(error)) this.handleLoadError(error, "records.initial.home_revalidate_denied");
          else log.warn("records.initial.home_revalidate_failed", "home background refresh failed; retaining stale data", { babySpaceId, error });
        }
      }));
    const recordsPromise = settle(listRecordsByDate(babySpaceId, yesterdayText, "all", todayText, {
        forceRefresh,
        staleWhileRevalidateMs: forceRefresh ? 0 : RECORDS_SWR_MS,
        onRevalidated: (result) => {
          if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
          if (recordsRuntime.dateRefreshes.nextSeq !== dateRefreshCheckpoint) return;
          const token = beginDateRefresh(recordsRuntime.dateRefreshes, babySpaceId, [yesterdayText, todayText]);
          if (currentDateRefreshDates(recordsRuntime.dateRefreshes, token).length !== 2) return;
          const refreshedRecords = result.records || [];
          recordsRuntime.recordsByKey.clear();
          indexRecords(refreshedRecords);
          const refreshedGroups = buildRecordDayGroups(refreshedRecords, {
            birthday: this.getCurrentBabyBirthday(),
            today: todayText,
            requiredDates: [todayText, yesterdayText]
          }).map(toDayGroupView);
          recordsRuntime.allDayGroups = refreshedGroups;
          recordsRuntime.dayGroups = deriveFilteredDayGroups(refreshedGroups, recordsRuntime.selectedFilters, [todayText, yesterdayText]);
          if (this.data.home) this.applyHome(this.data.home);
          this.setData({ dayGroups: recordsRuntime.dayGroups, recordsLoadFailed: false });
        },
        onRevalidateError: (error) => {
          if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
          if (isAccessDeniedError(error)) this.handleLoadError(error, "records.initial.records_revalidate_denied");
          else log.warn("records.initial.records_revalidate_failed", "records background refresh failed; retaining stale data", { babySpaceId, error });
        }
      }));
    homePromise.then((result) => {
      if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
      if (result.ok) {
        this.completeHomeSuccess(homeRequest, result.value);
      } else if (!isAccessDeniedError(result.error)) {
        this.completeHomeFailure(homeRequest, result.error, "records.initial.home_failed");
      }
    });
    recordsPromise.then((result) => {
      if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
      if (!result.ok) {
        if (!isAccessDeniedError(result.error) && (result.error as { code?: string })?.code !== "STALE_CACHE_RESULT") {
          this.setData({ recordsLoading: false, recordsLoadFailed: true });
        }
        return;
      }
      const records = result.value.records || [];
      recordsRuntime.recordsByKey.clear();
      indexRecords(records);
      const groups = buildRecordDayGroups(records, { birthday: this.getCurrentBabyBirthday(), today: todayText, requiredDates: [todayText, yesterdayText] }).map(toDayGroupView);
      recordsRuntime.allDayGroups = groups;
      recordsRuntime.dayGroups = deriveFilteredDayGroups(groups, recordsRuntime.selectedFilters, [todayText, yesterdayText]);
      this.setData({ dayGroups: recordsRuntime.dayGroups, recordsLoading: false, recordsLoadFailed: false, historyCursor: yesterdayText, hasMoreHistory: true });
      if (this.data.home) this.applyHome(this.data.home);
    });
    const [homeResult, recordsResult] = await Promise.all([homePromise, recordsPromise]);
    const dataWaitMs = Date.now() - dataWaitStartedAt;
    if (initialSeq !== recordsRuntime.initialSeq || babySpaceId !== recordsRuntime.babySpaceId) return;
    const accessError = !homeResult.ok && isAccessDeniedError(homeResult.error)
      ? homeResult.error
      : !recordsResult.ok && isAccessDeniedError(recordsResult.error)
        ? recordsResult.error
        : null;
    const isStaleRecordLoad = !recordsResult.ok && (recordsResult.error as { code?: string })?.code === "STALE_CACHE_RESULT";
    if (isStaleRecordLoad && !options.recordRetryAttempted) {
      log.warn("records.initial.stale_retry", "records initial request was invalidated during a write; retrying", { babySpaceId });
      return this.loadInitial({
        ...options,
        forceRefresh: true,
        recordRetryAttempted: true,
        babySpaceId,
        inheritedAuthWaitMs: authWaitMs
      });
    }
    if (accessError && !options.accessFallbackAttempted) {
      const app = getApp();
      const fallbackAuthStartedAt = Date.now();
      if (!app.globalData.authReadyDone && app.globalData.authReady) await app.globalData.authReady;
      const fallbackAuthWaitMs = Date.now() - fallbackAuthStartedAt;
      const access = await resolveAccessibleBabySpace(app, { forceRefresh: true });
      if (access.babySpaceId) {
        log.warn("records.initial.candidate_rejected", "local baby candidate rejected; retrying confirmed baby once", {
          rejectedBabySpaceId: babySpaceId,
          confirmedBabySpaceId: access.babySpaceId
        });
        return this.loadInitial({
          forceRefresh: true,
          accessFallbackAttempted: true,
          babySpaceId: access.babySpaceId,
          inheritedAuthWaitMs: authWaitMs + fallbackAuthWaitMs
        });
      }
    }
    const renderApplyStartedAt = Date.now();
    const records = recordsResult.ok ? recordsResult.value.records || [] : [];
    if (recordsResult.ok) {
      recordsRuntime.recordsByKey.clear();
      indexRecords(records);
    }
    if (homeResult.ok) {
      this.completeHomeSuccess(homeRequest, homeResult.value);
    } else {
      const failure = this.completeHomeFailure(homeRequest, homeResult.error, "records.initial.home_failed");
      if (failure.accessDenied) return;
    }
    if (recordsResult.ok) {
      const groups = buildRecordDayGroups(records, { birthday: this.getCurrentBabyBirthday(), today: todayText, requiredDates: [todayText, yesterdayText] }).map(toDayGroupView);
      recordsRuntime.allDayGroups = groups;
      recordsRuntime.dayGroups = deriveFilteredDayGroups(groups, recordsRuntime.selectedFilters, [todayText, yesterdayText]);
      this.setData({ dayGroups: recordsRuntime.dayGroups, recordsLoading: false, recordsLoadFailed: false, historyCursor: yesterdayText, hasMoreHistory: true });
      const visibleTodayGroup = recordsRuntime.dayGroups.find((group) => group.date === todayText);
      log.info("records.initial.records_applied", "records response applied to visible page", {
        babySpaceId,
        visibleTodayRecordCount: visibleTodayGroup?.records.length || 0,
        visibleTodaySummary: (visibleTodayGroup?.summaryMetrics || []).map(({ key, valueText, subText }) => ({ key, valueText, subText }))
      });
      const renderApplyMs = Date.now() - renderApplyStartedAt;
      log.info("records.initial.ok", "records initial load ok", {
        babySpaceId,
        dateStart: yesterdayText,
        dateEnd: todayText,
        count: records.length,
        accessDurationMs,
        authWaitMs,
        dataWaitMs,
        renderApplyMs,
        durationMs: Date.now() - startedAt
      });
    } else {
      this.setData({ recordsLoading: false, recordsLoadFailed: true });
      this.handleLoadError(recordsResult.error, "records.initial.failed");
      log.error("records.initial.failed", "records initial records failed", { babySpaceId, dateStart: yesterdayText, dateEnd: todayText, accessDurationMs, durationMs: Date.now() - startedAt, error: recordsResult.error });
    }
  },

  applyHome(home) {
    this.getCurrentBabyBirthday(home);
    const reconciledHome = reconcileHomeWithRecords(home, Array.from(recordsRuntime.recordsByKey.values()));
    const summarySleep = selectLatestSleepRecord(home?.currentState || {});
    const reconciledSleep = selectLatestSleepRecord(reconciledHome?.currentState || {});
    log.info("records.home.reconciled", "home summary reconciled with loaded records", {
      summarySleepId: sourceRecordKey(summarySleep || {} as CareRecord),
      reconciledSleepId: sourceRecordKey(reconciledSleep || {} as CareRecord),
      reconciledSleepStartTime: reconciledSleep?.startTime || "",
      reconciledSleepEndTime: reconciledSleep?.endTime || null,
      localRecordCount: recordsRuntime.recordsByKey.size
    });
    this.setData({ home: reconciledHome, homeHeader: buildHomeHeader(reconciledHome), lastRecords: buildLastRecords(reconciledHome), homeLoading: false, homeLoadFailed: false });
  },

  applyRecordFilterView() {
    const selected = (this.data.recordFilters as string[]) || [];
    recordsRuntime.selectedFilters = selected;
    const groups = deriveFilteredDayGroups(recordsRuntime.allDayGroups, selected, [today(), yesterday()]);
    recordsRuntime.dayGroups = groups;
    this.setData({ dayGroups: groups });
  },

  openRecordFilter() {
    this.setData({ filterSheetVisible: true });
  },

  closeRecordFilter() {
    this.setData({ filterSheetVisible: false });
  },

  clearRecordFilters() {
    recordsRuntime.selectedFilters = [];
    this.setData({ recordFilters: [], recordFilterSummary: buildRecordFilterSummary([], "未选择"), recordFilterOptions: buildRecordFilterOptions([], false) });
    this.applyRecordFilterView();
  },

  toggleRecordFilter(event) {
    const key = String(event.currentTarget.dataset.key || "");
    const next = toggleRecordFilter(this.data.recordFilters as string[], key);
    recordsRuntime.selectedFilters = next;
    this.setData({ recordFilters: next, recordFilterSummary: buildRecordFilterSummary(next), recordFilterOptions: buildRecordFilterOptions(next) });
    this.applyRecordFilterView();
  },

  completeHomeSuccess(request: HomeRequestToken, home, refreshTitles = false): boolean {
    if (!settleHomeRequest(recordsRuntime.homeRequests, request).current) return false;
    this.applyHome(home);
    if (refreshTitles || (request.kind === "background" && request.ownsLoading)) this.refreshDayGroupTitles(home);
    return true;
  },

  completeHomeFailure(request: HomeRequestToken, error: unknown, event: string): { current: boolean; accessDenied: boolean } {
    const settlement = settleHomeRequest(recordsRuntime.homeRequests, request);
    if (!settlement.current) return { current: false, accessDenied: false };
    if (this.handleLoadError(error, event)) return { current: true, accessDenied: true };
    const hasHome = Boolean(this.data.home);
    const patch: { homeLoading?: boolean; homeLoadFailed: boolean } = { homeLoadFailed: !hasHome };
    if (settlement.ownsLoading || !hasHome) patch.homeLoading = false;
    this.setData(patch);
    return { current: true, accessDenied: false };
  },

  refreshDayGroupTitles(home) {
    const previousTitles = new Map(recordsRuntime.allDayGroups.map((group) => [group.date, group.title]));
    const rebuilt = rebuildDayGroupTitles(recordsRuntime.allDayGroups, this.getCurrentBabyBirthday(home), today());
    recordsRuntime.allDayGroups = rebuilt;
    const patch: Record<string, string> = {};
    const filtered = deriveFilteredDayGroups(recordsRuntime.allDayGroups, recordsRuntime.selectedFilters, [today(), yesterday()]);
    recordsRuntime.dayGroups = filtered;
    filtered.forEach((group) => {
      if (previousTitles.get(group.date) === group.title) return;
      const index = filtered.findIndex((item) => item.date === group.date);
      if (index >= 0) patch[`dayGroups[${index}].title`] = group.title;
    });
    if (Object.keys(patch).length) this.setData(patch);
  },

  handleLoadError(error: unknown, event: string): boolean {
    if (!handleAccessDenied(getApp(), error)) return false;
    recordsRuntime.initialSeq += 1;
    recordsRuntime.historySeq += 1;
    resetRuntime();
    this.setData({ home: null, homeHeader: null, lastRecords: null, dayGroups: [], recordFilters: [], recordFilterSummary: buildRecordFilterSummary([]), recordFilterOptions: buildRecordFilterOptions([]), filterSheetVisible: false, currentBabySpaceId: "", noBabySpace: true, homeLoading: false, recordsLoading: false, historyLoading: false, hasMoreHistory: false });
    Toast.show(accessDeniedMessage());
    log.warn(event, "records access denied", {});
    return true;
  },

  retryHome() {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) return this.loadInitial({ forceRefresh: true });
    const request = beginHomeRequest(recordsRuntime.homeRequests, { babySpaceId, kind: "retry", ownsLoading: true });
    this.setData({ homeLoading: true, homeLoadFailed: false });
    getHome(babySpaceId, undefined, { forceRefresh: true }).then((home) => {
      this.completeHomeSuccess(request, home, true);
    }).catch((error) => {
      this.completeHomeFailure(request, error, "records.home.retry_failed");
    });
  },

  retryInitialRecords() {
    this.loadInitial({ forceRefresh: true });
  },

  appendDayGroups(groups: DayGroupView[]) {
    const existingDates = new Set(recordsRuntime.allDayGroups.map((group) => group.date));
    const uniqueGroups = groups.filter((group) => !existingDates.has(group.date));
    if (!uniqueGroups.length) return;
    recordsRuntime.allDayGroups.push(...uniqueGroups);
    this.applyRecordFilterView();
  },

  async loadMoreHistory() {
    if (recordsRuntime.historyLoading || !this.data.hasMoreHistory) return;
    const babySpaceId = this.getBabySpaceId();
    const beforeDate = this.data.historyCursor as string;
    if (!babySpaceId || !beforeDate) return;
    const seq = beginHistoryLoad(recordsRuntime);
    const startedAt = Date.now();
    this.setData({ historyLoading: true, historyLoadFailed: false });
    log.info("records.history.start", "records history load start", { babySpaceId, beforeDate });
    try {
      const result = await listRecordHistory(babySpaceId, beforeDate, 7);
      if (!isHistoryLoadCurrent(recordsRuntime, seq) || babySpaceId !== recordsRuntime.babySpaceId) return;
      indexRecords(result.records || []);
      const groups = buildRecordDayGroups(result.records || [], { birthday: this.getCurrentBabyBirthday(), today: today(), requiredDates: [] }).map(toDayGroupView);
      this.appendDayGroups(groups);
      this.setData({ historyCursor: result.nextBeforeDate, hasMoreHistory: result.hasMore, historyLoading: false });
      log.info("records.history.ok", "records history load ok", { babySpaceId, beforeDate, count: (result.records || []).length, durationMs: Date.now() - startedAt });
    } catch (error) {
      if (isHistoryLoadCurrent(recordsRuntime, seq)) this.setData({ historyLoading: false, historyLoadFailed: true });
      if (!this.handleLoadError(error, "records.history.access_denied")) log.error("records.history.failed", "records history load failed", { babySpaceId, beforeDate, durationMs: Date.now() - startedAt, error });
    } finally {
      if (isHistoryLoadCurrent(recordsRuntime, seq)) recordsRuntime.historyLoading = false;
    }
  },

  openQuickRecord() {
    if (!this.getBabySpaceId()) return this.goMine();
    this.setData({ quickRecordVisible: true });
  },

  closeQuickRecord() {
    this.setData({ quickRecordVisible: false });
  },

  onQuickRecordSaved(event: { detail?: { record?: CareRecord } }) {
    this.setData({ quickRecordVisible: false });
    const record = event.detail?.record || null;
    if (record && this.data.home) {
      const home = applyRecordWriteToHome(this.data.home, record);
      this.setData({ home, homeHeader: buildHomeHeader(home), lastRecords: buildLastRecords(home) });
    }
    this.refreshAffectedDates(null, event.detail?.record || null);
  },

  onQuickRecordAccessDenied() {
    this.setData({ quickRecordVisible: false });
    this.handleLoadError(undefined, "records.quick.access_denied");
  },

  onQuickRecordRequireSpace() {
    this.setData({ quickRecordVisible: false });
    this.goMine();
  },

  goMine() {
    wx.switchTab({ url: "/pages/mine/index" });
  },

  previewPoopPhoto(event: { currentTarget: { dataset: { url: string } } }) {
    const url = event.currentTarget.dataset.url;
    if (url) wx.previewImage({ current: url, urls: [url] });
  },

  editLastRecord(event: { currentTarget: { dataset: { type: LastRecordType } } }) {
    const state = this.data.home?.currentState || {};
    const recordByType = { breastFeed: state.lastBreastFeed, bottleFeed: state.lastBottleFeed, sleep: selectLatestSleepRecord(state), pee: state.lastPee, poop: state.lastPoop };
    const record = recordByType[event.currentTarget.dataset.type] as CareRecord | undefined;
    const id = record ? sourceRecordKey(record) : "";
    if (record && id) this.openEditRecordFromRecord(id, record);
  },

  ensureCanSave(): string | null {
    const babySpaceId = this.getBabySpaceId();
    if (babySpaceId) return babySpaceId;
    this.setData({ editSheetVisible: false, timePickerVisible: false, quickRecordVisible: false });
    setTimeout(() => Dialog.confirm({ title: "无法保存", message: noAccessibleBabyMessage(), confirmButtonText: "去处理", cancelButtonText: "取消" }).then(() => this.goMine()).catch(() => undefined), 120);
    return null;
  },

  editRecord(event: { currentTarget: { dataset: { id: string } } }) {
    this.openEditRecord(event.currentTarget.dataset.id);
  },

  openEditRecord(recordId: string) {
    if (this.data.submittingRecord) return;
    const record = recordsRuntime.recordsByKey.get(recordId);
    if (record) this.openEditRecordFromRecord(sourceRecordKey(record), record);
  },

  openEditRecordFromRecord(recordId: string, record: CareRecord) {
    if (this.data.submittingRecord) return;
    recordsRuntime.editNotePhotoUpload = null;
    const startDate = new Date(record.originalStartTime || record.startTime || Date.now());
    const breastDuration = Number(record.breastLeftDurationMinutes || 0) + Number(record.breastRightDurationMinutes || 0) || Number(record.durationMinutes || 0);
    const fallbackEnd = record.type === "breastFeed" ? new Date(startDate.getTime() + breastDuration * 60000) : startDate;
    const sleepEdit = prepareSleepEdit(record, Date.now());
    const endDate = record.type === "sleep" ? new Date(sleepEdit.endTimestamp) : new Date(record.originalEndTime || record.endTime || fallbackEnd);
    this.setData({
      editingRecordId: recordId,
      editType: record.type,
      editSleepOngoing: sleepEdit.ongoing,
      editStartTimestamp: startDate.getTime(),
      editEndTimestamp: endDate.getTime(),
      editStartText: formatDateTime(startDate),
      editEndText: record.type === "sleep" || record.endTime || record.type === "breastFeed" ? formatDateTime(endDate) : "",
      editFeedType: record.feedType || "formula",
      editAmountMl: Number(record.amountMl || 120),
      editWeightKg: Number(record.weightKg || 3.5),
      editHeightCm: Number(record.heightCm || 50),
      editHeadCircumferenceCm: Number(record.headCircumferenceCm || 35),
      editBreastLeftMinutes: Number(record.breastLeftDurationMinutes || 0),
      editBreastRightMinutes: Number(record.breastRightDurationMinutes || 0),
      editDiaperType: record.diaperType || "pee",
      editSupplementType: record.supplementType || "ad",
      editPeeColor: record.peeColor || "",
      editPoopColor: record.poopColor || "",
      editPoopTexture: record.poopTexture || "",
      editPoopPhotoFileId: record.poopPhotoFileId || "",
      editPoopPhotoUrl: record.poopPhotoUrl || "",
      editPoopPhotoTempPath: "",
      editPoopPhotoUploading: false,
      editNotePhotoFileId: record.notePhotoFileId || "",
      editNotePhotoUrl: record.notePhotoUrl || "",
      editNotePhotoUploading: false,
      editNote: record.note || "",
      editSheetVisible: true
    });
  },

  closeEdit() {
    recordsRuntime.editNotePhotoUpload = null;
    this.setData({ editingRecordId: "", editType: "", editSleepOngoing: false, editSheetVisible: false, editPoopPhotoTempPath: "", editPoopPhotoUploading: false, editNotePhotoUploading: false });
  },

  onEditInput(event: { currentTarget: { dataset: { field: string } }; detail: { value: string } }) {
    const field = event.currentTarget.dataset.field;
    const numericFields = ["editAmountMl", "editBreastLeftMinutes", "editBreastRightMinutes"];
    this.setData({ [field]: numericFields.includes(field) ? Number(event.detail.value || 0) : event.detail.value });
  },

  onEditWeightInput(event: { detail: { value: string } }) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ editWeightKg: value }); return value; },
  onEditHeightInput(event: { detail: { value: string } }) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ editHeightCm: value }); return value; },
  onEditHeadCircumferenceInput(event: { detail: { value: string } }) { const value = sanitizeDecimalInput(event.detail.value); this.setData({ editHeadCircumferenceCm: value }); return value; },
  setEditFeedType(event: { currentTarget: { dataset: { type: FeedType } } }) { this.setData({ editFeedType: event.currentTarget.dataset.type }); },
  setEditSupplementType(event: { currentTarget: { dataset: { value: SupplementType } } }) { this.setData({ editSupplementType: event.currentTarget.dataset.value }); },
  setEditDiaperType(event: { currentTarget: { dataset: { type: DiaperType } } }) { this.setData({ editDiaperType: event.currentTarget.dataset.type }); },
  setEditOption(event: { currentTarget: { dataset: { field: string; value: string } } }) { this.setData({ [event.currentTarget.dataset.field]: event.currentTarget.dataset.value }); },
  onEditAmountChange(event: { detail: number }) { this.setData({ editAmountMl: event.detail }); },
  removeEditPoopPhoto() { this.setData({ editPoopPhotoFileId: "", editPoopPhotoUrl: "", editPoopPhotoTempPath: "", editPoopPhotoUploading: false }); },
  uploadEditPoopPhoto(filePath: string) {
    this.setData({ editPoopPhotoUploading: true, editPoopPhotoTempPath: filePath });
    wx.cloud.uploadFile({
      cloudPath: `diaper-poop-photos/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`,
      filePath,
      success: (result) => { this.setData({ editPoopPhotoFileId: result.fileID, editPoopPhotoUrl: "", editPoopPhotoUploading: false }); Toast.success("照片已上传"); },
      fail: () => { this.setData({ editPoopPhotoTempPath: "", editPoopPhotoUploading: false }); Toast.fail("照片上传失败，请重试"); }
    });
  },
  chooseEditPoopPhoto() {
    if (!wx.cloud) { Toast.fail("云开发未初始化，无法上传照片"); return; }
    wx.chooseMedia({ count: 1, mediaType: ["image"], sourceType: ["album", "camera"], success: (result) => {
      const path = result.tempFiles?.[0]?.tempFilePath;
      if (!path) { Toast.fail("没有选择照片"); return; }
      if (wx.compressImage) wx.compressImage({ src: path, quality: 82, success: (compressed) => this.uploadEditPoopPhoto(compressed.tempFilePath || path), fail: () => this.uploadEditPoopPhoto(path) });
      else this.uploadEditPoopPhoto(path);
    }, fail: () => Toast.fail("照片选择失败") });
  },

  async chooseEditNotePhoto(this: EditNotePhotoContext) {
    if (this.data.editType !== "other" || this.data.editNotePhotoUploading || this.data.submittingRecord) return;
    const babySpaceId = this.ensureCanSave();
    if (!babySpaceId) return;

    const retryPath = this.data.editNotePhotoFileId ? "" : this.data.editNotePhotoUrl;
    const upload = Symbol();
    recordsRuntime.editNotePhotoUpload = upload;
    this.setData({ editNotePhotoUploading: true });
    try {
      const photo = await uploadEditedNotePhoto(babySpaceId, (tempPath: string) => {
        if (recordsRuntime.editNotePhotoUpload !== upload || this.getBabySpaceId() !== babySpaceId) return false;
        this.setData({ editNotePhotoFileId: "", editNotePhotoUrl: tempPath });
      }, retryPath);
      if (recordsRuntime.editNotePhotoUpload === upload && photo && this.getBabySpaceId() === babySpaceId) {
        this.setData({ editNotePhotoFileId: photo.fileId, editNotePhotoUrl: photo.tempPath });
        Toast.success("照片已上传");
      }
    } catch (error) {
      if (recordsRuntime.editNotePhotoUpload === upload) Toast.fail(error instanceof Error ? error.message : "照片上传失败，请重试");
    } finally {
      if (recordsRuntime.editNotePhotoUpload === upload) {
        recordsRuntime.editNotePhotoUpload = null;
        this.setData({ editNotePhotoUploading: false });
      }
    }
  },

  removeEditNotePhoto(this: EditNotePhotoContext) {
    if (this.data.editNotePhotoUploading || this.data.submittingRecord) return;
    this.setData({ editNotePhotoFileId: "", editNotePhotoUrl: "" });
  },

  openTimePicker(event: { currentTarget: { dataset: { target: TimeTarget } } }) {
    const target = event.currentTarget.dataset.target;
    this.setData({ timePickerTarget: target, timePickerValue: Number(target === "editEnd" ? this.data.editEndTimestamp : this.data.editStartTimestamp), timePickerVisible: true });
  },

  closeTimePicker() { this.setData({ timePickerVisible: false }); },

  onTimeConfirm(event: { detail: number }) {
    const target = this.data.timePickerTarget as TimeTarget;
    this.setData(target === "editEnd"
      ? { editEndTimestamp: event.detail, editEndText: formatDateTime(new Date(event.detail)), timePickerVisible: false }
      : { editStartTimestamp: event.detail, editStartText: formatDateTime(new Date(event.detail)), timePickerVisible: false });
  },

  saveEditRecord() {
    return this.submitEditRecord("save");
  },

  continueSleepEdit() {
    if (this.data.editType !== "sleep" || !this.data.editSleepOngoing) return;
    return this.submitEditRecord("continue");
  },

  finishSleepEdit() {
    if (this.data.editType !== "sleep" || !this.data.editSleepOngoing) return;
    return this.submitEditRecord("finish");
  },

  async submitEditRecord(action: "save" | "continue" | "finish") {
    const babySpaceId = this.ensureCanSave();
    const recordId = this.data.editingRecordId as string;
    const type = this.data.editType as RecordType;
    const { editNotePhotoFileId, editNotePhotoUrl, editNotePhotoUploading } = this.data as EditNotePhotoData;
    if (!babySpaceId || !recordId || !type || this.data.submittingRecord) return;
    if (this.data.editPoopPhotoUploading || editNotePhotoUploading) { Toast.show("照片上传中，请稍后保存"); return; }
    const oldRecord = recordsRuntime.recordsByKey.get(recordId) || null;
    const patch: any = { startTime: new Date(this.data.editStartTimestamp as number).toISOString(), note: this.data.editNote as string };
    if (type === "bottleFeed") Object.assign(patch, { feedType: this.data.editFeedType, amountMl: this.data.editAmountMl });
    else if (type === "supplement") Object.assign(patch, { supplementType: this.data.editSupplementType });
    else if (type === "other") {
      if (editNotePhotoUrl && !editNotePhotoFileId) return Toast.show("请重试上传或移除照片");
      patch.note = patch.note.trim();
      if (!patch.note) return Toast.show("请填写记录内容");
      if (patch.note.length > 200) return Toast.show("记录内容最多200字");
      patch.notePhotoFileId = editNotePhotoFileId;
    }
    else if (type === "weight") {
      const value = Number(this.data.editWeightKg);
      if (this.data.editWeightKg === "" || !Number.isFinite(value) || value < 0 || value > 100 || !/^\d+(\.\d{1,2})?$/.test(String(this.data.editWeightKg))) return Toast.show(this.data.editWeightKg === "" ? "请填写体重" : "请输入0-100范围内的数字，最多2位小数");
      patch.weightKg = value;
    } else if (type === "height") {
      const value = Number(this.data.editHeightCm);
      if (this.data.editHeightCm === "" || !Number.isFinite(value) || value < 0 || value > 200 || !/^\d+(\.\d{1,2})?$/.test(String(this.data.editHeightCm))) return Toast.show(this.data.editHeightCm === "" ? "请填写身高" : "请输入0-200范围内的数字，最多2位小数");
      patch.heightCm = value;
    } else if (type === "headCircumference") {
      const value = Number(this.data.editHeadCircumferenceCm);
      if (this.data.editHeadCircumferenceCm === "" || !Number.isFinite(value) || value < 0 || value > 100 || !/^\d+(\.\d{1,2})?$/.test(String(this.data.editHeadCircumferenceCm))) return Toast.show(this.data.editHeadCircumferenceCm === "" ? "请填写头围" : "请输入0-100范围内的数字，最多2位小数");
      patch.headCircumferenceCm = value;
    } else if (type === "breastFeed") {
      if (Number(this.data.editEndTimestamp) < Number(this.data.editStartTimestamp)) return Toast.show("结束时间不能早于开始时间");
      Object.assign(patch, { endTime: new Date(this.data.editEndTimestamp as number).toISOString(), breastLeftDurationMinutes: this.data.editBreastLeftMinutes, breastRightDurationMinutes: this.data.editBreastRightMinutes });
    }
    else if (type === "sleep") {
      try {
        Object.assign(patch, buildSleepEditPatch({
          action: action === "continue" ? "continue" : "finish",
          ongoing: Boolean(this.data.editSleepOngoing),
          startTimestamp: Number(this.data.editStartTimestamp),
          endTimestamp: Number(this.data.editEndTimestamp),
          note: this.data.editNote as string
        }));
      } catch (error) {
        return Toast.show(error instanceof Error ? error.message : "睡眠时间无效");
      }
    }
    else if (type === "diaper") Object.assign(patch, { diaperType: this.data.editDiaperType }, normalizeDiaperDetailInput(this.data.editDiaperType as DiaperType, { peeColor: this.data.editPeeColor, poopColor: this.data.editPoopColor, poopTexture: this.data.editPoopTexture }), { poopPhotoFileId: this.data.editDiaperType === "pee" ? "" : this.data.editPoopPhotoFileId });
    if (hasFutureRecordTime(patch)) {
      try {
        await Dialog.confirm({
          title: "未来时间",
          message: "所选时间晚于当前时间，是否仍要保存？",
          confirmButtonText: "继续保存",
          cancelButtonText: "重新输入"
        });
      } catch (_) {
        return;
      }
    }
    this.setData({ submittingRecord: true });
    return updateRecord(babySpaceId, recordId, patch).then((result) => {
      Toast.success(action === "continue" ? "已保存，继续计时" : action === "finish" ? "已结束睡眠" : "已编辑");
      this.setData({ submittingRecord: false });
      this.closeEdit();
      if (this.data.home) {
        const home = applyRecordWriteToHome(this.data.home, result.record);
        this.setData({ home, homeHeader: buildHomeHeader(home), lastRecords: buildLastRecords(home) });
      }
      const showLocalPhoto = type === "other" && editNotePhotoFileId && result.record.notePhotoFileId === editNotePhotoFileId && !result.record.notePhotoUrl;
      this.refreshAffectedDates(oldRecord, showLocalPhoto ? { ...result.record, notePhotoUrl: editNotePhotoUrl } : result.record);
    }).catch((error) => {
      this.setData({ submittingRecord: false });
      const timeMessage = recordTimeErrorMessage(error);
      if (timeMessage) Toast.fail(timeMessage);
      else if (!this.handleLoadError(error, "records.edit.access_denied")) Toast.fail("编辑失败");
    });
  },

  deleteRecord(event: { currentTarget: { dataset: { id: string } } }) {
    const babySpaceId = this.ensureCanSave();
    const recordId = event.currentTarget.dataset.id;
    if (!babySpaceId || !recordId || this.data.submittingRecord) return;
    const oldRecord = recordsRuntime.recordsByKey.get(recordId) || null;
    Dialog.confirm({ title: "删除记录", message: "删除后这条记录不会参与首页和统计，确认删除吗？" }).then(() => {
      this.setData({ submittingRecord: true });
      return deleteRecord(babySpaceId, recordId).then((result) => {
        Toast.success("已删除");
        this.setData({ submittingRecord: false });
        for (const [key, record] of recordsRuntime.recordsByKey) if (sourceRecordKey(record) === recordId) recordsRuntime.recordsByKey.delete(key);
        this.refreshAffectedDates(oldRecord || result.record, null);
      });
    }).catch((error) => {
      this.setData({ submittingRecord: false });
      if (error !== "cancel" && !this.handleLoadError(error, "records.delete.access_denied")) Toast.fail("删除失败");
    });
  },

  refreshDatesAfterWrite(babySpaceId: string, dates: string[]): Promise<void> {
    if (!dates.length) return Promise.resolve();
    const dateStart = dates[0];
    const dateEnd = dates[dates.length - 1];
    const dateRequest = beginDateRefresh(recordsRuntime.dateRefreshes, babySpaceId, dates);
    return listRecordsByDate(babySpaceId, dateStart, "all", dateEnd, { forceRefresh: true }).then((result) => {
      const currentDates = currentDateRefreshDates(recordsRuntime.dateRefreshes, dateRequest);
      if (!currentDates.length) return;
      const currentDateSet = new Set(currentDates);
      const birthday = this.getCurrentBabyBirthday();
      const nextGroups = buildRecordDayGroups(result.records || [], { birthday, today: today(), requiredDates: dates }).map(toDayGroupView);
      const patch: Record<string, DayGroupView> = {};
      nextGroups.forEach((group) => {
        if (!currentDateSet.has(group.date)) return;
        const index = recordsRuntime.allDayGroups.findIndex((current) => current.date === group.date);
        if (index >= 0) {
          indexRecords(group.records);
          const previous = recordsRuntime.allDayGroups[index];
          recordsRuntime.allDayGroups[index] = birthday
            ? group
            : { ...group, title: rebuildDayGroupTitles([previous], "", today())[0].title };
        }
      });
      const filtered = deriveFilteredDayGroups(recordsRuntime.allDayGroups, recordsRuntime.selectedFilters, [today(), yesterday()]);
      recordsRuntime.dayGroups = filtered;
      this.setData({ ...patch, dayGroups: filtered });
    }).catch((error) => {
      if (currentDateRefreshDates(recordsRuntime.dateRefreshes, dateRequest).length) this.handleLoadError(error, "records.refresh.access_denied");
      throw error;
    });
  },

  refreshHomeAfterWrite(babySpaceId: string): Promise<void> {
    const homeRequest = beginHomeRequest(recordsRuntime.homeRequests, { babySpaceId, kind: "background", ownsLoading: false });
    return getHome(babySpaceId, undefined, { forceRefresh: true }).then((home) => {
      this.completeHomeSuccess(homeRequest, home);
    }).catch((error) => {
      this.completeHomeFailure(homeRequest, error, "records.home.refresh_access_denied");
      throw error;
    });
  },

  refreshAffectedDates(oldRecord: CareRecord | null, newRecord: CareRecord | null) {
    const babySpaceId = this.getBabySpaceId();
    const dates = collectAffectedDates(oldRecord, newRecord);
    if (!babySpaceId) return;
    const localPatch = applyRecordWriteLocally(oldRecord, newRecord, dates, this.getCurrentBabyBirthday());
    if (Object.keys(localPatch).length) this.setData(localPatch);
    this.setData({ homeSyncState: "syncing", homeSyncError: "" });
    schedulePostWriteRefresh(recordsRuntime.postWriteRefreshes, babySpaceId, dates, {
      refreshDates: (scheduledBabySpaceId, scheduledDates) => this.refreshDatesAfterWrite(scheduledBabySpaceId, scheduledDates),
      refreshHome: (scheduledBabySpaceId) => this.refreshHomeAfterWrite(scheduledBabySpaceId),
      onSettled: ({ dates: datesResult, home: homeResult }) => {
        if (homeResult.status === "fulfilled" && datesResult.status === "fulfilled") {
          this.setData({ homeSyncState: "synced", homeSyncError: "" });
        } else {
          this.setData({ homeSyncState: "failed", homeSyncError: "网络同步失败，点击重试" });
        }
      }
    });
  },

  retryHomeSync() {
    const babySpaceId = this.getBabySpaceId();
    if (!babySpaceId) return;
    this.setData({ homeSyncState: "syncing", homeSyncError: "" });
    schedulePostWriteRefresh(recordsRuntime.postWriteRefreshes, babySpaceId, [], {
      refreshDates: () => Promise.resolve(),
      refreshHome: (scheduledBabySpaceId) => this.refreshHomeAfterWrite(scheduledBabySpaceId),
      onSettled: ({ home: homeResult }) => this.setData(homeResult.status === "fulfilled"
        ? { homeSyncState: "synced", homeSyncError: "" }
        : { homeSyncState: "failed", homeSyncError: "网络同步失败，点击重试" })
    });
  }
});

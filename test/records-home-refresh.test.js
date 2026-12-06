const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
const pagePath = path.join(rootDir, "src/miniprogram/pages/records/index.ts");
let getHomeImpl = () => Promise.resolve({ baby: { birthday: "2026-06-13" } });
let listRecordsByDateImpl = () => Promise.resolve({ records: [] });
let updateRecordImpl = () => Promise.resolve({ record: null });
let selectAndUploadNotePhotoImpl;
let dialogConfirmImpl = () => Promise.resolve();
let readBabySpaceCandidateImpl = (app) => ({
  babySpaceId: String(app.globalData.defaultBabySpaceId || ""),
  source: app.globalData.defaultBabySpaceId ? "global" : "none"
});
let resolveAccessibleBabySpaceImpl = async () => ({ babySpaceId: "baby-1" });
let page;
let app = { globalData: {} };
global.getApp = () => app;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
}

function loadPage() {
  const originalLoad = Module._load;
  global.Page = (definition) => {
    page = definition;
  };
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== pagePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/summaryService") return { getHome: (...args) => getHomeImpl(...args) };
    if (request === "../../services/cloudFile") return { selectAndUploadNotePhoto: (...args) => selectAndUploadNotePhotoImpl(...args) };
    if (request === "../../services/recordService") {
      return {
        deleteRecord() {},
        listRecordHistory() {},
        listRecordsByDate: (...args) => listRecordsByDateImpl(...args),
        updateRecord: (...args) => updateRecordImpl(...args)
      };
    }
    if (request === "../../services/currentBabySpace") {
      return {
        accessDeniedMessage: () => "",
        handleAccessDenied: () => false,
        isAccessDeniedError: (error) => ["PERMISSION_DENIED", "BABY_SPACE_NOT_FOUND", "MEMBER_REMOVED"].includes(error?.code),
        noAccessibleBabyMessage: () => "",
        readBabySpaceCandidate: (...args) => readBabySpaceCandidateImpl(...args),
        resolveAccessibleBabySpace: (...args) => resolveAccessibleBabySpaceImpl(...args)
      };
    }
    if (request === "../../utils/recordTimeline") return require("../src/miniprogram/utils/recordTimeline.ts");
    if (request === "../../utils/recordFilter") return require("../src/miniprogram/utils/recordFilter.ts");
    if (request === "../../utils/sleepEdit") return require("../src/miniprogram/utils/sleepEdit.ts");
    if (request === "../../utils/recordTimeValidation") return require("../src/miniprogram/utils/recordTimeValidation.ts");
    if (request === "../../utils/homeRequestCoordinator") return require("../src/miniprogram/utils/homeRequestCoordinator.ts");
    if (request === "../../utils/dateRefreshCoordinator") return require("../src/miniprogram/utils/dateRefreshCoordinator.ts");
    if (request === "../../utils/postWriteRefreshCoordinator") {
      return {
        createPostWriteRefreshCoordinator: () => ({}),
        resetPostWriteRefreshCoordinator() {},
        schedulePostWriteRefresh: (_coordinator, babySpaceId, dates, handlers) => {
          Promise.allSettled([
            handlers.refreshDates(babySpaceId, dates),
            handlers.refreshHome(babySpaceId)
          ]);
        }
      };
    }
    if (request === "../../utils/homePresentation") {
      return {
        applyRecordWriteToHome: (home) => home,
        buildHomeHeader: () => ({ header: true }),
        buildLastRecords: (home) => ({ sleep: { recordId: home?.currentState?.latestSleep?._id || home?.currentState?.lastSleep?._id || "" } }),
        reconcileHomeWithRecords: (home, records) => {
          const latestSleep = (records || [])
            .filter((record) => record.type === "sleep" && !record.deletedAt)
            .sort((a, b) => String(b.originalStartTime || b.startTime).localeCompare(String(a.originalStartTime || a.startTime)))[0];
          return latestSleep
            ? { ...home, currentState: { ...(home.currentState || {}), latestSleep } }
            : home;
        },
        selectLatestSleepRecord: (state) => [state.latestSleep, state.sleepingRecord, state.lastSleep]
          .filter(Boolean)
          .sort((a, b) => String(b.startTime).localeCompare(String(a.startTime)))[0] || null
      };
    }
    if (request === "../../services/logger") {
      return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    }
    if (request === "../../services/dialog") return { confirm: (...args) => dialogConfirmImpl(...args) };
    if (request === "../../services/toast") return { fail() {}, show() {}, success() {} };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(pagePath)];
    require(pagePath);
  } finally {
    Module._load = originalLoad;
    delete global.Page;
  }
}

function createContext() {
  const context = {
    data: { ...page.data, currentBabySpaceId: "baby-1", dayGroups: [] },
    patches: [],
    setData(patch) {
      this.patches.push(patch);
      for (const [key, value] of Object.entries(patch)) {
        const dynamic = /^dayGroups\[(\d+)\](?:\.(title))?$/.exec(key);
        if (!dynamic) {
          this.data[key] = value;
        } else if (dynamic[2]) {
          this.data.dayGroups[Number(dynamic[1])].title = value;
        } else {
          this.data.dayGroups[Number(dynamic[1])] = value;
        }
      }
    }
  };
  for (const [name, value] of Object.entries(page)) {
    if (typeof value === "function") context[name] = value.bind(context);
  }
  return context;
}

async function initializeContext(context, babySpaceId = "baby-1", home = { baby: { name: babySpaceId, birthday: "2026-06-13" } }) {
  getHomeImpl = () => Promise.resolve(home);
  listRecordsByDateImpl = () => Promise.resolve({ records: [] });
  context.resolveBabySpace = async () => ({ babySpaceId, accessDurationMs: 0 });
  await context.loadInitial({ forceRefresh: true });
  context.patches = [];
}

loadPage();

test("editing a note preserves its photo if selection fails and saves explicit removals", async () => {
  const context = createContext();
  const record = {
    id: "note-photo-edit",
    type: "other",
    startTime: "2026-08-02T05:30:00.000Z",
    note: "记录",
    notePhotoFileId: "cloud://env/note-photos/baby-1/first.jpg",
    notePhotoUrl: "https://temp.example/first.jpg"
  };
  context.openEditRecordFromRecord(record.id, record);
  selectAndUploadNotePhotoImpl = async () => { throw new Error("照片选择失败"); };
  await context.chooseEditNotePhoto();
  assert.equal(context.data.editNotePhotoFileId, record.notePhotoFileId);
  assert.equal(context.data.editNotePhotoUrl, record.notePhotoUrl);

  let updateArgs;
  updateRecordImpl = async (...args) => {
    updateArgs = args;
    return { record: { ...record, ...args[2] } };
  };
  context.refreshAffectedDates = () => {};
  context.removeEditNotePhoto();
  await context.submitEditRecord("save");
  assert.deepEqual(updateArgs, ["baby-1", record.id, {
    startTime: record.startTime,
    note: record.note,
    notePhotoFileId: ""
  }]);
});

test("editing a note keeps the local image until an upload can be saved and previewed in the timeline", async () => {
  const context = createContext();
  const record = { id: "note-photo-retry", type: "other", startTime: "2026-08-02T05:30:00.000Z", note: "记录" };
  const tempPath = "wxfile://note.jpg";
  const fileId = "cloud://env/note-photos/baby-1/note.jpg";
  context.openEditRecordFromRecord(record.id, record);
  selectAndUploadNotePhotoImpl = async (_spaceId, onSelected, retryPath) => {
    onSelected(tempPath);
    if (!retryPath) throw new Error("上传失败");
    assert.equal(retryPath, tempPath);
    return { fileId, tempPath };
  };
  let updateArgs;
  let refreshedRecord;
  updateRecordImpl = async (...args) => {
    updateArgs = args;
    return { record: { ...record, ...args[2] } };
  };
  context.refreshAffectedDates = (_old, updated) => { refreshedRecord = updated; };

  await context.chooseEditNotePhoto();
  assert.equal(context.data.editNotePhotoUrl, tempPath);
  assert.equal(context.data.editNotePhotoFileId, "");
  await context.submitEditRecord("save");
  assert.equal(updateArgs, undefined);

  await context.chooseEditNotePhoto();
  await context.submitEditRecord("save");
  assert.equal(updateArgs[2].notePhotoFileId, fileId);
  assert.equal(refreshedRecord.notePhotoUrl, tempPath);
  assert.equal(context.data.editSheetVisible, false);
});

test("首页摘要为三天前但记录列表有今天睡眠时卡片采用今天记录", async () => {
  app = { globalData: { defaultBabySpaceId: "baby-1", authReadyDone: true } };
  const context = createContext();
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });
  getHomeImpl = () => Promise.resolve({
    baby: { name: "安安", birthday: "2026-06-13" },
    currentState: {
      lastSleep: {
        _id: "sleep-three-days-ago",
        type: "sleep",
        startTime: "2026-07-30T04:00:00.000Z",
        endTime: "2026-07-30T05:00:00.000Z"
      }
    }
  });
  listRecordsByDateImpl = () => Promise.resolve({
    records: [{
      _id: "sleep-today-1251",
      type: "sleep",
      startTime: "2026-08-02T04:51:00.000Z",
      endTime: "2026-08-02T06:00:00.000Z",
      durationMinutes: 69,
      deletedAt: null
    }]
  });

  await context.loadInitial({ forceRefresh: true });

  assert.equal(context.data.lastRecords.sleep.recordId, "sleep-today-1251");
});

test("点击上次睡眠时编辑今天开始的进行中记录", () => {
  const context = createContext();
  const opened = [];
  context.data.home = {
    currentState: {
      lastSleep: {
        _id: "sleep-three-days-ago",
        type: "sleep",
        startTime: "2026-07-30T04:00:00.000Z",
        endTime: "2026-07-30T05:00:00.000Z"
      },
      sleepingRecord: {
        _id: "sleep-today-1251",
        type: "sleep",
        startTime: "2026-08-02T04:51:00.000Z",
        endTime: null
      }
    }
  };
  context.openEditRecordFromRecord = (id, record) => opened.push({ id, record });

  context.editLastRecord({ currentTarget: { dataset: { type: "sleep" } } });

  assert.equal(opened.length, 1);
  assert.equal(opened[0].id, "sleep-today-1251");
  assert.equal(opened[0].record.endTime, null);
});

test("preferred baby starts initial data requests before auth bootstrap resolves", async () => {
  const auth = deferred();
  app = { globalData: { defaultBabySpaceId: "baby-preferred", authReadyDone: false, authReady: auth.promise } };
  const calls = [];
  getHomeImpl = (babySpaceId) => {
    calls.push(["home", babySpaceId]);
    return Promise.resolve({ baby: { birthday: "2026-06-13" } });
  };
  listRecordsByDateImpl = (babySpaceId) => {
    calls.push(["records", babySpaceId]);
    return Promise.resolve({ records: [] });
  };
  const context = createContext();

  await context.loadInitial();

  assert.deepEqual(calls, [["home", "baby-preferred"], ["records", "baby-preferred"]]);
  auth.resolve(null);
});

test("missing local candidate waits for auth and never sends an empty baby id", async () => {
  const auth = deferred();
  app = { globalData: { defaultBabySpaceId: "", authReadyDone: false, authReady: auth.promise } };
  readBabySpaceCandidateImpl = () => ({ babySpaceId: "", source: "none" });
  resolveAccessibleBabySpaceImpl = async () => ({ babySpaceId: "baby-from-auth" });
  const calls = [];
  getHomeImpl = (babySpaceId) => {
    calls.push(babySpaceId);
    return Promise.resolve({ baby: { birthday: "2026-06-13" } });
  };
  listRecordsByDateImpl = (babySpaceId) => {
    calls.push(babySpaceId);
    return Promise.resolve({ records: [] });
  };
  const context = createContext();
  const completion = context.loadInitial();
  await flushPromises();
  assert.deepEqual(calls, []);

  auth.resolve(null);
  await completion;

  assert.deepEqual(calls, ["baby-from-auth", "baby-from-auth"]);
  readBabySpaceCandidateImpl = (currentApp) => ({ babySpaceId: String(currentApp.globalData.defaultBabySpaceId || ""), source: currentApp.globalData.defaultBabySpaceId ? "global" : "none" });
});

test("initial record load retries when a write invalidates its in-flight cache request", async () => {
  const context = createContext();
  const staleError = Object.assign(new Error("stale cache"), { code: "STALE_CACHE_RESULT" });
  let recordCalls = 0;
  getHomeImpl = () => Promise.resolve({ baby: { birthday: "2026-06-13" } });
  const recordStartTime = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  listRecordsByDateImpl = () => {
    recordCalls += 1;
    return recordCalls === 1
      ? Promise.reject(staleError)
      : Promise.resolve({ records: [{ id: "created-after-write", type: "bottleFeed", startTime: recordStartTime, amountMl: 90 }] });
  };
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });

  await context.loadInitial({ forceRefresh: true });

  assert.equal(recordCalls, 2);
  assert.equal(context.data.recordsLoadFailed, false);
  const loadedGroup = context.data.dayGroups.find((group) => group.records.some((record) => record.id === "created-after-write"));
  assert.ok(loadedGroup);
});

test("home and record areas render when their own requests finish", async () => {
  const context = createContext();
  const home = deferred();
  const records = deferred();
  getHomeImpl = () => home.promise;
  listRecordsByDateImpl = () => records.promise;
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });

  const completion = context.loadInitial({ forceRefresh: true });
  await flushPromises();
  records.resolve({ records: [{ id: "fast-record", type: "other", startTime: new Date().toISOString(), note: "先显示" }] });
  await flushPromises();
  assert.equal(context.data.home, null);
  assert.ok(context.data.dayGroups.some((group) => group.records.some((record) => record.id === "fast-record")));

  home.resolve({ baby: { birthday: "2026-06-13" } });
  await completion;
  assert.equal(context.data.home.baby.birthday, "2026-06-13");
});

test("switching baby clears visible statistics until the new baby records finish", async () => {
  const context = createContext();
  const todayRecord = { id: "baby-a-record", type: "bottleFeed", startTime: new Date().toISOString(), amountMl: 90 };
  await initializeContext(context, "baby-a", { baby: { name: "baby-a", birthday: "2026-06-13" } });
  listRecordsByDateImpl = () => Promise.resolve({ records: [todayRecord] });
  await context.loadInitial({ babySpaceId: "baby-a", forceRefresh: true });
  assert.ok(context.data.dayGroups.some((group) => group.records.some((record) => record.id === todayRecord.id)));

  const nextHome = deferred();
  const nextRecords = deferred();
  getHomeImpl = () => nextHome.promise;
  listRecordsByDateImpl = () => nextRecords.promise;
  const switched = context.loadInitial({ babySpaceId: "baby-b" });
  await Promise.resolve();

  assert.equal(context.data.currentBabySpaceId, "baby-b");
  assert.deepEqual(context.data.dayGroups, []);
  assert.equal(context.data.home, null);
  assert.equal(context.data.recordsLoading, true);
  assert.equal(context.data.homeLoading, true);

  nextRecords.resolve({ records: [{ id: "baby-b-record", type: "breastFeed", startTime: new Date().toISOString(), durationMinutes: 12 }] });
  nextHome.resolve({ baby: { name: "baby-b", birthday: "2026-06-13" } });
  await switched;
  assert.equal(context.data.recordsLoading, false);
  assert.ok(context.data.dayGroups.some((group) => group.records.some((record) => record.id === "baby-b-record")));
  assert.equal(context.data.dayGroups.some((group) => group.records.some((record) => record.id === todayRecord.id)), false);
});

test("record filter changes derive locally without another cloud request", async () => {
  const context = createContext();
  let calls = 0;
  getHomeImpl = () => Promise.resolve({ baby: { birthday: "2026-06-13" } });
  listRecordsByDateImpl = () => {
    calls += 1;
    return Promise.resolve({ records: [
      { id: "other-record", type: "other", startTime: new Date().toISOString(), note: "其他" },
      { id: "supplement-record", type: "supplement", supplementType: "d3", startTime: new Date().toISOString() }
    ] });
  };
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });
  await context.loadInitial({ forceRefresh: true });
  calls = 0;

  context.toggleRecordFilter({ currentTarget: { dataset: { key: "supplement" } } });

  assert.equal(calls, 0);
  assert.deepEqual(context.data.dayGroups.flatMap((group) => group.records).map((record) => record.id), ["supplement-record"]);
});

test("record filters open in a bottom sheet and expose the current selection summary", async () => {
  const context = createContext();
  getHomeImpl = () => Promise.resolve({ baby: { birthday: "2026-06-13" } });
  listRecordsByDateImpl = () => Promise.resolve({ records: [{ id: "sleep-record", type: "sleep", startTime: new Date().toISOString(), endTime: new Date().toISOString() }] });
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });

  await context.loadInitial({ forceRefresh: true });
  assert.equal(context.data.filterSheetVisible, false);
  assert.equal(context.data.recordFilterSummary, "筛选内容：全部类型");

  context.openRecordFilter();
  assert.equal(context.data.filterSheetVisible, true);

  context.toggleRecordFilter({ currentTarget: { dataset: { key: "sleep" } } });
  assert.equal(context.data.recordFilterSummary, "筛选内容：睡眠");
  assert.equal(context.data.filterSheetVisible, true);
  assert.equal(context.data.recordFilterOptions.find((option) => option.key === "sleep").selected, true);
  assert.equal(context.data.recordFilterOptions.find((option) => option.key === "all").selected, false);

  context.toggleRecordFilter({ currentTarget: { dataset: { key: "sleep" } } });
  for (const key of ["breastFeed", "pee", "poop", "other", "supplement"]) {
    context.toggleRecordFilter({ currentTarget: { dataset: { key } } });
  }
  assert.equal(context.data.recordFilterSummary, "筛选内容：亲喂、小便、大便、简记、补剂");

  context.toggleRecordFilter({ currentTarget: { dataset: { key: "weight" } } });
  assert.equal(context.data.recordFilterSummary, "筛选内容：亲喂、小便、大便、体重、简记等6项");

  context.clearRecordFilters();
  assert.equal(context.data.recordFilterSummary, "筛选内容：未选择");
  assert.equal(context.data.recordFilterOptions.find((option) => option.key === "sleep").selected, false);
  assert.equal(context.data.recordFilterOptions.find((option) => option.key === "all").selected, false);

  context.closeRecordFilter();
  assert.equal(context.data.filterSheetVisible, false);
});

test("permission failure resolves an accessible baby and retries initial data only once", async () => {
  app = { globalData: { defaultBabySpaceId: "baby-old", authReadyDone: true, authReady: Promise.resolve(null) } };
  resolveAccessibleBabySpaceImpl = async () => ({ babySpaceId: "baby-new" });
  let homeCalls = 0;
  let recordCalls = 0;
  getHomeImpl = (babySpaceId) => {
    homeCalls += 1;
    if (babySpaceId === "baby-old") return Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }));
    return Promise.resolve({ baby: { birthday: "2026-06-13" } });
  };
  listRecordsByDateImpl = (babySpaceId) => {
    recordCalls += 1;
    if (babySpaceId === "baby-old") return Promise.reject(Object.assign(new Error("denied"), { code: "PERMISSION_DENIED" }));
    return Promise.resolve({ records: [] });
  };
  const context = createContext();

  await context.loadInitial();

  assert.equal(homeCalls, 2);
  assert.equal(recordCalls, 2);
  assert.equal(context.data.currentBabySpaceId, "baby-new");
});

test("ordinary home presentation refresh does not patch day groups", () => {
  const context = createContext();

  context.applyHome({ baby: { birthday: "2026-06-13" } });

  assert.equal(Object.hasOwn(context.patches[0], "dayGroups"), false);
});

test("explicit home retry only patches changed day titles by dynamic path", async () => {
  const context = createContext();
  await initializeContext(context);
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·月龄未知", summaryMetrics: [], records: [] }
  ]);
  const titleGroupIndex = context.data.dayGroups.findIndex((group) => group.date === "2026-01-02");
  context.patches = [];
  getHomeImpl = () => Promise.resolve({ baby: { birthday: "2026-01-01" } });

  context.retryHome();
  await flushPromises();

  assert.equal(context.data.dayGroups[titleGroupIndex].title.includes("月龄未知"), false);
  assert.equal(context.patches.some((patch) => Object.hasOwn(patch, `dayGroups[${titleGroupIndex}].title`)), true);
  assert.equal(context.patches.some((patch) => Object.hasOwn(patch, "dayGroups")), false);
});

test("retry home ignores success after runtime switches to another baby", async () => {
  const context = createContext();
  await initializeContext(context, "baby-a");
  const oldRequest = deferred();
  getHomeImpl = () => oldRequest.promise;
  context.retryHome();

  await initializeContext(context, "baby-b", { baby: { name: "baby-b", birthday: "2026-05-01" } });
  context.patches = [];
  oldRequest.resolve({ baby: { name: "baby-a", birthday: "2026-01-01" } });
  await flushPromises();

  assert.equal(context.data.home.baby.name, "baby-b");
  assert.equal(context.patches.some((patch) => Object.keys(patch).some((key) => key.startsWith("dayGroups["))), false);
});

test("retry home ignores failure after runtime switches to another baby", async () => {
  const context = createContext();
  await initializeContext(context, "baby-a");
  const oldRequest = deferred();
  getHomeImpl = () => oldRequest.promise;
  let handledErrors = 0;
  context.handleLoadError = () => {
    handledErrors += 1;
    return true;
  };
  context.retryHome();

  await initializeContext(context, "baby-b", { baby: { name: "baby-b", birthday: "2026-05-01" } });
  context.patches = [];
  oldRequest.reject(new Error("stale baby-a failure"));
  await flushPromises();

  assert.equal(handledErrors, 0);
  assert.equal(context.data.homeLoadFailed, false);
  assert.equal(context.data.home.baby.name, "baby-b");
});

test("later home request for the same baby rejects an earlier success", async () => {
  const context = createContext();
  await initializeContext(context);
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·月龄未知", summaryMetrics: [], records: [] }
  ]);
  context.patches = [];
  const first = deferred();
  const second = deferred();
  let call = 0;
  getHomeImpl = () => (++call === 1 ? first.promise : second.promise);

  context.retryHome();
  context.retryHome();
  second.resolve({ baby: { name: "newer", birthday: "2026-06-13" } });
  await flushPromises();
  context.patches = [];
  first.resolve({ baby: { name: "older", birthday: "2026-01-01" } });
  await flushPromises();

  assert.equal(context.data.home.baby.name, "newer");
  assert.equal(context.data.homeLoading, false);
  assert.equal(context.data.homeLoadFailed, false);
  assert.equal(context.patches.some((patch) => Object.keys(patch).some((key) => key.startsWith("dayGroups["))), false);
});

test("write refresh home request is rejected when a later retry wins", async () => {
  const context = createContext();
  await initializeContext(context);
  const background = deferred();
  const retry = deferred();
  let call = 0;
  getHomeImpl = () => (++call === 1 ? background.promise : retry.promise);

  await context.refreshAffectedDates(null, null);
  context.retryHome();
  retry.resolve({ baby: { name: "retry-newer", birthday: "2026-06-13" } });
  await flushPromises();
  background.resolve({ baby: { name: "write-older", birthday: "2026-01-01" } });
  await flushPromises();

  assert.equal(context.data.home.baby.name, "retry-newer");
});

test("background home success wins over an earlier initial home response", async () => {
  const context = createContext();
  const initial = deferred();
  const background = deferred();
  let call = 0;
  getHomeImpl = () => (++call === 1 ? initial.promise : background.promise);
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });

  const initialCompletion = context.loadInitial({ forceRefresh: true });
  await flushPromises();
  await context.refreshAffectedDates(null, null);
  background.resolve({ baby: { name: "background-newer", birthday: "2026-06-13" } });
  await flushPromises();
  initial.resolve({ baby: { name: "initial-older", birthday: "2026-01-01" } });
  await initialCompletion;
  await flushPromises();

  assert.equal(context.data.home.baby.name, "background-newer");
});

test("background failure inherits retry loading cleanup and keeps existing home", async () => {
  const context = createContext();
  await initializeContext(context, "baby-1", { baby: { name: "existing", birthday: "2026-06-13" } });
  const retry = deferred();
  const background = deferred();
  let call = 0;
  getHomeImpl = () => (++call === 1 ? retry.promise : background.promise);

  context.retryHome();
  await context.refreshAffectedDates(null, null);
  background.reject(new Error("ordinary background failure"));
  await flushPromises();
  retry.resolve({ baby: { name: "stale-retry", birthday: "2026-01-01" } });
  await flushPromises();

  assert.equal(context.data.home.baby.name, "existing");
  assert.equal(context.data.homeLoading, false);
  assert.equal(context.data.homeLoadFailed, false);
});

test("current initial home failure without existing home exposes retry state", async () => {
  const context = createContext();
  getHomeImpl = () => Promise.reject(new Error("initial home failure"));
  context.resolveBabySpace = async () => ({ babySpaceId: "baby-1", accessDurationMs: 0 });

  await context.loadInitial({ forceRefresh: true });

  assert.equal(context.data.home, null);
  assert.equal(context.data.homeLoading, false);
  assert.equal(context.data.homeLoadFailed, true);
});

test("background inheriting foreground loading also repairs unknown day titles", async () => {
  const context = createContext();
  await initializeContext(context);
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·月龄未知", summaryMetrics: [], records: [] }
  ]);
  const titleGroupIndex = context.data.dayGroups.findIndex((group) => group.date === "2026-01-02");
  context.patches = [];
  const retry = deferred();
  const background = deferred();
  let call = 0;
  getHomeImpl = () => (++call === 1 ? retry.promise : background.promise);

  context.retryHome();
  await context.refreshAffectedDates(null, null);
  background.resolve({ baby: { name: "background", birthday: "2026-01-01" } });
  await flushPromises();

  assert.equal(context.data.dayGroups.some((group) => group.title.includes("月龄未知")), false);
  assert.equal(context.patches.some((patch) => Object.hasOwn(patch, `dayGroups[${titleGroupIndex}].title`)), true);
  assert.equal(context.patches.some((patch) => Object.hasOwn(patch, "dayGroups")), false);
  retry.resolve({ baby: { name: "stale-retry", birthday: "2025-01-01" } });
  await flushPromises();
});

test("date refresh success from previous baby cannot index records into the new baby", async () => {
  const context = createContext();
  await initializeContext(context, "baby-a");
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·月龄未知", summaryMetrics: [], records: [] }
  ]);
  const oldDateRequest = deferred();
  listRecordsByDateImpl = () => oldDateRequest.promise;
  await context.refreshAffectedDates(null, { id: "trigger-a", type: "bottleFeed", startTime: "2026-01-01T16:00:00.000Z" });

  await initializeContext(context, "baby-b", { baby: { name: "baby-b", birthday: "2026-01-01" } });
  oldDateRequest.resolve({
    records: [{ id: "stale-a", type: "bottleFeed", startTime: "2026-01-01T16:30:00.000Z", amountMl: 60 }]
  });
  await flushPromises();
  context.openEditRecord("stale-a");

  assert.equal(context.data.currentBabySpaceId, "baby-b");
  assert.equal(context.data.editSheetVisible, false);
});

test("write response updates a loaded date group before the refresh request settles", async () => {
  const context = createContext();
  await initializeContext(context);
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·0月1天", summaryMetrics: [], records: [] }
  ]);
  const refresh = deferred();
  listRecordsByDateImpl = () => refresh.promise;
  const created = { id: "created-now", type: "bottleFeed", startTime: "2026-01-01T16:30:00.000Z", amountMl: 90 };

  context.refreshAffectedDates(null, created);

  const group = context.data.dayGroups.find((item) => item.date === "2026-01-02");
  assert.equal(group.records[0].id, "created-now");
  refresh.resolve({ records: [created] });
  await flushPromises();
});

test("date refresh failure from previous baby cannot clear the new baby", async () => {
  const context = createContext();
  await initializeContext(context, "baby-a");
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·月龄未知", summaryMetrics: [], records: [] }
  ]);
  const oldDateRequest = deferred();
  listRecordsByDateImpl = () => oldDateRequest.promise;
  await context.refreshAffectedDates(null, { id: "trigger-a", type: "bottleFeed", startTime: "2026-01-01T16:00:00.000Z" });

  await initializeContext(context, "baby-b", { baby: { name: "baby-b", birthday: "2026-01-01" } });
  let handledErrors = 0;
  context.handleLoadError = () => {
    handledErrors += 1;
    return true;
  };
  oldDateRequest.reject(new Error("stale permission failure"));
  await flushPromises();

  assert.equal(handledErrors, 0);
  assert.equal(context.data.currentBabySpaceId, "baby-b");
});

test("later same-date refresh wins and stale records are not indexed", async () => {
  const context = createContext();
  await initializeContext(context);
  context.appendDayGroups([
    { date: "2026-01-02", title: "1月2日·周五·0月1天", summaryMetrics: [], records: [] }
  ]);
  const first = deferred();
  const second = deferred();
  let call = 0;
  listRecordsByDateImpl = () => (++call === 1 ? first.promise : second.promise);
  const trigger = { id: "trigger", type: "bottleFeed", startTime: "2026-01-01T16:00:00.000Z" };

  await context.refreshAffectedDates(null, trigger);
  await context.refreshAffectedDates(null, trigger);
  second.resolve({ records: [{ id: "newer", type: "bottleFeed", startTime: "2026-01-01T17:00:00.000Z", amountMl: 90 }] });
  await flushPromises();
  first.resolve({ records: [{ id: "older", type: "bottleFeed", startTime: "2026-01-01T16:30:00.000Z", amountMl: 60 }] });
  await flushPromises();

  const group = context.data.dayGroups.find((item) => item.date === "2026-01-02");
  assert.equal(group.records[0].id, "newer");
  context.openEditRecord("older");
  assert.equal(context.data.editSheetVisible, false);
  context.openEditRecord("newer");
  assert.equal(context.data.editSheetVisible, true);
});

test("editing an ongoing sleep can save the new start time and continue timing", async () => {
  const context = createContext();
  await initializeContext(context);
  const ongoingSleep = {
    id: "sleep-open",
    _id: "sleep-open",
    babySpaceId: "baby-1",
    type: "sleep",
    startTime: "2026-08-02T06:00:00.000Z",
    endTime: null,
    durationMinutes: 0,
    note: ""
  };
  context.refreshAffectedDates(null, ongoingSleep);
  const originalNow = Date.now;
  Date.now = () => Date.parse("2026-08-02T07:00:00.000Z");
  try {
    context.openEditRecord("sleep-open");
  } finally {
    Date.now = originalNow;
  }
  context.setData({ editStartTimestamp: Date.parse("2026-08-02T05:30:00.000Z"), editNote: "调整开始时间" });
  assert.equal(context.data.editSleepOngoing, true);
  assert.equal(context.data.editEndTimestamp, Date.parse("2026-08-02T07:00:00.000Z"));
  let updateArgs;
  updateRecordImpl = (...args) => {
    updateArgs = args;
    return Promise.resolve({ record: { ...ongoingSleep, ...args[2] } });
  };

  context.continueSleepEdit();
  await flushPromises();

  assert.deepEqual(updateArgs, ["baby-1", "sleep-open", {
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: null,
    durationMinutes: 0,
    note: "调整开始时间"
  }]);
  assert.equal(context.data.editSheetVisible, false);
});

test("editing an ongoing sleep can finish with the edited start and end times", async () => {
  const context = createContext();
  await initializeContext(context);
  const ongoingSleep = {
    id: "sleep-open-finish",
    _id: "sleep-open-finish",
    babySpaceId: "baby-1",
    type: "sleep",
    startTime: "2026-08-02T06:00:00.000Z",
    endTime: null,
    durationMinutes: 0,
    note: ""
  };
  context.refreshAffectedDates(null, ongoingSleep);
  context.openEditRecord("sleep-open-finish");
  context.setData({
    editStartTimestamp: Date.parse("2026-08-02T05:30:00.000Z"),
    editEndTimestamp: Date.parse("2026-08-02T07:15:00.000Z"),
    editNote: "已睡醒"
  });
  let updateArgs;
  updateRecordImpl = (...args) => {
    updateArgs = args;
    return Promise.resolve({ record: { ...ongoingSleep, ...args[2] } });
  };

  context.finishSleepEdit();
  await flushPromises();

  assert.deepEqual(updateArgs, ["baby-1", "sleep-open-finish", {
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: "2026-08-02T07:15:00.000Z",
    note: "已睡醒"
  }]);
  assert.equal(context.data.editSheetVisible, false);
});

test("ongoing sleep editor exposes cancel, continue timing, and finish actions", () => {
  const fs = require("node:fs");
  const wxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");

  assert.match(wxml, /editSleepOngoing[\s\S]*>取消<\/button>/);
  assert.match(wxml, /bindtap="continueSleepEdit">继续计时<\/button>/);
  assert.match(wxml, /bindtap="finishSleepEdit">结束并保存<\/button>/);
});

test("canceling an ongoing sleep edit does not update the record", async () => {
  const context = createContext();
  await initializeContext(context);
  const ongoingSleep = {
    id: "sleep-open-cancel",
    _id: "sleep-open-cancel",
    babySpaceId: "baby-1",
    type: "sleep",
    startTime: "2026-08-02T06:00:00.000Z",
    endTime: null,
    durationMinutes: 0,
    note: ""
  };
  context.refreshAffectedDates(null, ongoingSleep);
  context.openEditRecord("sleep-open-cancel");
  let updateCount = 0;
  updateRecordImpl = () => {
    updateCount += 1;
    return Promise.resolve({ record: ongoingSleep });
  };

  context.closeEdit();
  await flushPromises();

  assert.equal(updateCount, 0);
  assert.equal(context.data.editSheetVisible, false);
});

test("completed sleep keeps the existing two-time save behavior", async () => {
  const context = createContext();
  await initializeContext(context);
  const completedSleep = {
    id: "sleep-completed",
    _id: "sleep-completed",
    babySpaceId: "baby-1",
    type: "sleep",
    startTime: "2026-08-02T05:30:00.000Z",
    endTime: "2026-08-02T06:30:00.000Z",
    durationMinutes: 60,
    note: ""
  };
  context.refreshAffectedDates(null, completedSleep);
  context.openEditRecord("sleep-completed");
  context.setData({
    editStartTimestamp: Date.parse("2026-08-02T05:20:00.000Z"),
    editEndTimestamp: Date.parse("2026-08-02T06:40:00.000Z"),
    editNote: "已完成"
  });
  let updateArgs;
  updateRecordImpl = (...args) => {
    updateArgs = args;
    return Promise.resolve({ record: { ...completedSleep, ...args[2] } });
  };

  context.saveEditRecord();
  await flushPromises();

  assert.equal(context.data.editSleepOngoing, false);
  assert.deepEqual(updateArgs, ["baby-1", "sleep-completed", {
    startTime: "2026-08-02T05:20:00.000Z",
    endTime: "2026-08-02T06:40:00.000Z",
    note: "已完成"
  }]);
});

test("canceling the future-time warning keeps the edit form and skips saving", async () => {
  const context = createContext();
  await initializeContext(context);
  context.openEditRecordFromRecord("bottle-future", {
    id: "bottle-future",
    _id: "bottle-future",
    babySpaceId: "baby-1",
    type: "bottleFeed",
    startTime: "2026-08-02T06:00:00.000Z",
    feedType: "formula",
    amountMl: 120
  });
  const futureTimestamp = Date.parse("2032-07-29T12:10:00.000Z");
  context.setData({ editStartTimestamp: futureTimestamp });
  let confirmOptions;
  let updateCount = 0;
  dialogConfirmImpl = (options) => {
    confirmOptions = options;
    return Promise.reject("cancel");
  };
  updateRecordImpl = () => {
    updateCount += 1;
    return Promise.resolve({ record: null });
  };

  context.saveEditRecord();
  await flushPromises();

  assert.match(confirmOptions.message, /晚于当前时间/);
  assert.equal(updateCount, 0);
  assert.equal(context.data.editSheetVisible, true);
  assert.equal(context.data.editStartTimestamp, futureTimestamp);
});

test("confirming the future-time warning saves the unchanged edit values", async () => {
  const context = createContext();
  await initializeContext(context);
  context.openEditRecordFromRecord("bottle-future", {
    id: "bottle-future",
    _id: "bottle-future",
    babySpaceId: "baby-1",
    type: "bottleFeed",
    startTime: "2026-08-02T06:00:00.000Z",
    feedType: "formula",
    amountMl: 120
  });
  const futureTimestamp = Date.parse("2032-07-29T12:10:00.000Z");
  context.setData({ editStartTimestamp: futureTimestamp });
  let updateArgs;
  let confirmCount = 0;
  dialogConfirmImpl = () => {
    confirmCount += 1;
    return Promise.resolve();
  };
  updateRecordImpl = (...args) => {
    updateArgs = args;
    return Promise.resolve({ record: { id: "bottle-future", type: "bottleFeed", ...args[2] } });
  };

  context.saveEditRecord();
  await flushPromises();

  assert.equal(confirmCount, 1);
  assert.equal(updateArgs[2].startTime, "2032-07-29T12:10:00.000Z");
  assert.equal(context.data.editSheetVisible, false);
});

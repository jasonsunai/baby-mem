const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
const homePresentationPath = path.join(rootDir, "src/miniprogram/utils/homePresentation.ts");
const displayTimePath = path.join(rootDir, "src/miniprogram/utils/displayTime.ts");
const recordTimeValidationPath = path.join(rootDir, "src/miniprogram/utils/recordTimeValidation.ts");

function loadHomePresentation() {
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename === homePresentationPath && request === "./displayTime") {
      return originalLoad.call(this, displayTimePath, parent, isMain);
    }
    if (parent?.filename === homePresentationPath && request === "./recordTimeValidation") {
      return originalLoad.call(this, recordTimeValidationPath, parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(homePresentationPath)];
    return require(homePresentationPath);
  } finally {
    Module._load = originalLoad;
  }
}

test("早产儿首页年龄在 PMA 40 周当天切换为纠正月龄", () => {
  const { buildHomeHeader } = loadHomePresentation();
  const home = { baby: { name: "安安", birthday: "2024-01-01", gestationalAgeDays: 224 }, currentState: {} };
  const labelAt = (iso) => buildHomeHeader(home, new Date(iso)).pretermAgeText;

  assert.equal(labelAt("2024-02-05T00:00:00.000Z"), "PMA 37周0天");
  assert.equal(labelAt("2024-02-25T15:59:59.000Z"), "PMA 39周6天");
  assert.equal(labelAt("2024-02-25T16:00:00.000Z"), "纠正月龄 0月0天");
  assert.equal(labelAt("2024-03-11T00:00:00.000Z"), "纠正月龄 0月14天");
});

test("纠正月龄按日历月计算，足月和缺失胎龄不显示", () => {
  const { buildHomeHeader } = loadHomePresentation();
  const ageText = (birthday, gestationalAgeDays, observedDate) => buildHomeHeader({
    baby: { name: "安安", birthday, gestationalAgeDays }, currentState: {}
  }, new Date(`${observedDate}T04:00:00.000Z`)).pretermAgeText;

  assert.equal(ageText("2024-01-04", 224, "2024-02-29"), "纠正月龄 0月0天");
  assert.equal(ageText("2024-01-04", 224, "2024-03-29"), "纠正月龄 1月0天");
  assert.equal(ageText("2024-01-01", 224, "2026-02-27"), "纠正月龄 24月1天");
  assert.equal(ageText("2024-01-04", 280, "2024-03-29"), "");
  assert.equal(ageText("2024-01-04", null, "2024-03-29"), "");
  assert.equal(ageText("2024-01-04", 100, "2024-03-29"), "");
  assert.equal(ageText("invalid", 224, "2024-03-29"), "");
});

test("上次睡眠展示开始时间最新的进行中记录", () => {
  const { buildLastRecords } = loadHomePresentation();
  const view = buildLastRecords({
    currentState: {
      lastSleep: {
        _id: "sleep-three-days-ago",
        type: "sleep",
        startTime: "2026-07-30T04:00:00.000Z",
        endTime: "2026-07-30T05:00:00.000Z",
        durationMinutes: 60,
        detailLabel: "1小时0分钟",
        creatorRelationLabel: "妈妈"
      },
      sleepingRecord: {
        _id: "sleep-today-1251",
        type: "sleep",
        startTime: "2026-08-02T04:51:00.000Z",
        endTime: null,
        durationMinutes: 0,
        detailLabel: "睡眠中",
        creatorRelationLabel: "爸爸"
      }
    }
  });

  assert.equal(view.sleep.detailText, "睡眠中");
  assert.equal(view.sleep.creatorText, "爸爸");
});

test("写入进行中睡眠后立即更新首页最新睡眠", () => {
  const { applyRecordWriteToHome, buildLastRecords } = loadHomePresentation();
  const oldSleep = {
    _id: "sleep-three-days-ago",
    type: "sleep",
    startTime: "2026-07-30T04:00:00.000Z",
    endTime: "2026-07-30T05:00:00.000Z"
  };
  const ongoingSleep = {
    _id: "sleep-today-1251",
    type: "sleep",
    startTime: "2026-08-02T04:51:00.000Z",
    endTime: null,
    durationMinutes: 0
  };

  const updated = applyRecordWriteToHome({ currentState: { lastSleep: oldSleep } }, ongoingSleep);

  assert.equal(updated.currentState.latestSleep._id, "sleep-today-1251");
  assert.equal(updated.currentState.sleepingRecord._id, "sleep-today-1251");
  assert.equal(updated.currentState.lastSleep._id, "sleep-three-days-ago");
  assert.equal(buildLastRecords(updated).sleep.detailText, "睡眠中");
});

test("记录列表中的今天睡眠校正三天前的首页摘要", () => {
  const presentation = loadHomePresentation();
  const reconcileHomeWithRecords = presentation.reconcileHomeWithRecords || ((home) => home);
  const home = {
    currentState: {
      lastSleep: {
        _id: "sleep-three-days-ago",
        type: "sleep",
        startTime: "2026-07-30T04:00:00.000Z",
        endTime: "2026-07-30T05:00:00.000Z"
      }
    }
  };

  const reconciled = reconcileHomeWithRecords(home, [{
    _id: "sleep-today-1251",
    id: "sleep-today-1251",
    displayId: "sleep-today-1251:sleep:2026-08-02",
    sourceRecordId: "sleep-today-1251",
    type: "sleep",
    startTime: "2026-08-02T04:51:00.000Z",
    endTime: "2026-08-02T06:00:00.000Z",
    originalStartTime: "2026-08-02T04:51:00.000Z",
    originalEndTime: "2026-08-02T06:00:00.000Z",
    originalDurationMinutes: 69,
    durationMinutes: 69,
    isSleepSegment: true,
    deletedAt: null
  }]);

  assert.equal(reconciled.currentState.latestSleep?._id, "sleep-today-1251");
  assert.equal(reconciled.currentState.latestSleep?.startTime, "2026-08-02T04:51:00.000Z");
  assert.equal(reconciled.currentState.latestSleep?.endTime, "2026-08-02T06:00:00.000Z");
  assert.equal(reconciled.currentState.latestSleep?.durationMinutes, 69);
});

test("较旧的已结束睡眠不会清除较新的进行中状态", () => {
  const { applyRecordWriteToHome } = loadHomePresentation();
  const ongoingSleep = {
    _id: "sleep-today-1251",
    type: "sleep",
    startTime: "2026-08-02T04:51:00.000Z",
    endTime: null
  };
  const home = {
    currentState: {
      awakeState: "sleeping",
      sleepingRecordId: "sleep-today-1251",
      sleepingRecord: ongoingSleep,
      latestSleep: ongoingSleep,
      lastSleep: null
    }
  };

  const updated = applyRecordWriteToHome(home, {
    _id: "sleep-three-days-ago",
    type: "sleep",
    startTime: "2026-07-30T04:00:00.000Z",
    endTime: "2026-07-30T05:00:00.000Z",
    durationMinutes: 60
  });

  assert.equal(updated.currentState.awakeState, "sleeping");
  assert.equal(updated.currentState.sleepingRecordId, "sleep-today-1251");
  assert.equal(updated.currentState.latestSleep._id, "sleep-today-1251");
  assert.equal(updated.currentState.lastSleep._id, "sleep-three-days-ago");
});

test("较新的已结束睡眠不会清除旧的进行中状态，结束同一条才会清除", () => {
  const { applyRecordWriteToHome, reconcileHomeWithRecords } = loadHomePresentation();
  const now = Date.parse("2026-11-29T07:13:34.000Z");
  const ongoing = {
    _id: "older-open",
    type: "sleep",
    startTime: "2026-11-20T05:20:00.000Z",
    endTime: null
  };
  const finished = {
    _id: "newer-ended",
    type: "sleep",
    startTime: "2026-11-29T01:00:00.000Z",
    endTime: "2026-11-29T02:00:00.000Z"
  };
  const home = { currentState: { awakeState: "sleeping", sleepingRecordId: ongoing._id, sleepingRecord: ongoing } };

  const reconciled = reconcileHomeWithRecords(home, [ongoing, finished], now);
  assert.equal(reconciled.currentState.awakeState, "sleeping");
  assert.equal(reconciled.currentState.sleepingRecordId, ongoing._id);
  assert.equal(reconciled.currentState.lastSleep._id, finished._id);

  const ended = applyRecordWriteToHome(reconciled, { ...ongoing, endTime: "2026-11-20T06:00:00.000Z" }, now);
  assert.equal(ended.currentState.awakeState, "awake");
  assert.equal(ended.currentState.sleepingRecordId, null);
  assert.equal(ended.currentState.lastSleep._id, finished._id);
});

test("未来或反向时间睡眠不会覆盖已发生的上次睡眠", () => {
  const { applyRecordWriteToHome, reconcileHomeWithRecords } = loadHomePresentation();
  const now = Date.parse("2026-08-02T08:00:00.000Z");
  const pastSleep = {
    _id: "sleep-past",
    type: "sleep",
    startTime: "2026-08-02T05:00:00.000Z",
    endTime: "2026-08-02T06:00:00.000Z"
  };
  const home = { currentState: { latestSleep: pastSleep, lastSleep: pastSleep } };
  const futureSleep = {
    _id: "sleep-future",
    type: "sleep",
    startTime: "2026-08-02T09:00:00.000Z",
    endTime: null
  };
  const invalidSleep = {
    _id: "sleep-invalid",
    type: "sleep",
    startTime: "2032-07-29T12:10:00.000Z",
    endTime: "2026-07-29T13:48:03.155Z"
  };

  const futureWrite = applyRecordWriteToHome(home, futureSleep, now);
  assert.equal(futureWrite.currentState.latestSleep._id, "sleep-past");
  assert.equal(futureWrite.currentState.sleepingRecord, undefined);
  const reconciled = reconcileHomeWithRecords(home, [futureSleep, invalidSleep], now);
  assert.equal(reconciled.currentState.latestSleep._id, "sleep-past");
});

test("未来区间到达结束时间后可以更新首页", () => {
  const { applyRecordWriteToHome } = loadHomePresentation();
  const futureSleep = {
    _id: "sleep-future",
    type: "sleep",
    startTime: "2026-08-02T09:00:00.000Z",
    endTime: "2026-08-02T10:00:00.000Z"
  };
  const beforeEnd = applyRecordWriteToHome({ currentState: {} }, futureSleep, Date.parse("2026-08-02T09:30:00.000Z"));
  const afterEnd = applyRecordWriteToHome({ currentState: {} }, futureSleep, Date.parse("2026-08-02T10:00:00.000Z"));

  assert.equal(beforeEnd.currentState.latestSleep, null);
  assert.equal(afterEnd.currentState.latestSleep._id, "sleep-future");
});

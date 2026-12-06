const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function createFakeDb(initialData = {}) {
  const data = {
    users: [],
    babySpaces: [],
    members: [],
    records: [],
    ...initialData
  };
  const counters = {};

  function nextId(name) {
    counters[name] = (counters[name] || 0) + 1;
    const prefix = {
      users: "u",
      babySpaces: "bs",
      members: "m",
      records: "r"
    }[name] || name;
    return `${prefix}_${counters[name]}`;
  }

  function matches(record, query) {
    return Object.entries(query).every(([key, value]) => record[key] === value);
  }

  function query(collectionName, whereClause = {}, limitValue = Infinity) {
    return {
      where(nextWhere) {
        return query(collectionName, nextWhere, limitValue);
      },
      limit(nextLimit) {
        return query(collectionName, whereClause, nextLimit);
      },
      async get() {
        return {
          data: data[collectionName].filter((item) => matches(item, whereClause)).slice(0, limitValue)
        };
      },
      async add({ data: item }) {
        const _id = nextId(collectionName);
        data[collectionName].push({ _id, ...item });
        return { _id };
      },
      async update({ data: patch }) {
        let updated = 0;
        data[collectionName] = data[collectionName].map((item) => {
          if (!matches(item, whereClause)) {
            return item;
          }

          updated += 1;
          return { ...item, ...patch };
        });

        return { stats: { updated } };
      }
    };
  }

  return {
    data,
    collection(name) {
      if (!data[name]) {
        data[name] = [];
      }

      return query(name);
    }
  };
}

function baseData(memberStatus = "active") {
  return {
    users: [{ _id: "u_1", openid: "openid_1", unionid: "" }],
    babySpaces: [
      {
        _id: "bs_1",
        babyName: "安安",
        birthday: "2026-06-01",
        gender: "female",
        avatarFileId: "",
        deletedAt: null
      }
    ],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: memberStatus, role: "member" }],
    records: []
  };
}

function recordMain(db, now = "2026-06-26T08:00:00.000Z") {
  const record = require("../src/cloudfunctions/record/handler");
  return record.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => now
  });
}

test("record.create allows active member to create bottle feed", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const result = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "bottleFeed",
      feedType: "formula",
      amountMl: 120
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.record.type, "bottleFeed");
  assert.equal(result.data.record.amountMl, 120);
  assert.equal(result.data.record.createdBy, "u_1");
  assert.equal(db.data.records.length, 1);
});

test("record.create rejects pending member", async () => {
  const db = createFakeDb(baseData("pending"));
  const main = recordMain(db);

  const result = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "bottleFeed",
      feedType: "formula",
      amountMl: 120
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
  assert.equal(db.data.records.length, 0);
});

test("record.create saves breast feed durations", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const result = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "breastFeed",
      startTime: "2026-06-26T08:00:00.000Z",
      endTime: "2026-06-26T08:35:00.000Z",
      breastLeftDurationMinutes: 12,
      breastRightDurationMinutes: 8,
      breastFeedOrder: "leftToRight"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.record.breastLeftDurationMinutes, 12);
  assert.equal(result.data.record.breastRightDurationMinutes, 8);
  assert.equal(result.data.record.breastFeedOrder, "leftToRight");
  assert.equal(result.data.record.durationMinutes, 20);
  assert.equal(result.data.record.startTime, "2026-06-26T08:00:00.000Z");
  assert.equal(result.data.record.endTime, "2026-06-26T08:35:00.000Z");
});

test("record.create rejects breast feed end time before start time", async () => {
  const db = createFakeDb(baseData());
  const result = await recordMain(db)({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "breastFeed",
      startTime: "2026-06-26T08:35:00.000Z",
      endTime: "2026-06-26T08:00:00.000Z",
      breastLeftDurationMinutes: 10
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_RECORD_TIME_RANGE");
});

test("record.create rejects invalid start time for every record type", async () => {
  const inputs = [
    { type: "breastFeed", breastLeftDurationMinutes: 10 },
    { type: "bottleFeed", feedType: "formula", amountMl: 120 },
    { type: "diaper", diaperType: "pee" },
    { type: "sleep" },
    { type: "weight", weightKg: 6.8 },
    { type: "height", heightCm: 62 },
    { type: "headCircumference", headCircumferenceCm: 41 },
    { type: "other", note: "补充记录" }
  ];

  for (const input of inputs) {
    const db = createFakeDb(baseData());
    const result = await recordMain(db)({
      action: "create",
      input: { babySpaceId: "bs_1", startTime: "not-a-time", ...input }
    });
    assert.equal(result.ok, false, input.type);
    assert.equal(result.error.code, "INVALID_RECORD_TIME", input.type);
    assert.equal(db.data.records.length, 0, input.type);
  }
});

test("record.create allows a valid future record", async () => {
  const db = createFakeDb(baseData());
  const result = await recordMain(db, "2026-06-26T08:00:00.000Z")({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "bottleFeed",
      startTime: "2032-07-29T12:10:00.000Z",
      feedType: "formula",
      amountMl: 120
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.record.startTime, "2032-07-29T12:10:00.000Z");
});

test("record.create rejects invalid breast feed order", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const result = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "breastFeed",
      breastLeftDurationMinutes: 12,
      breastRightDurationMinutes: 8,
      breastFeedOrder: "leftFirst"
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_BREAST_FEED_ORDER");
  assert.equal(db.data.records.length, 0);
});

test("record.create saves diaper both as pee and poop", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const result = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "diaper",
      diaperType: "both",
      peeColor: "淡黄",
      poopColor: "yellow",
      poopTexture: "paste",
      poopPhotoFileId: "cloud://poop-photo"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.record.peeCount, 1);
  assert.equal(result.data.record.poopCount, 1);
  assert.equal(result.data.record.peeColor, "淡黄");
  assert.equal(result.data.record.poopColor, "yellow");
  assert.equal(result.data.record.poopTexture, "paste");
  assert.equal(result.data.record.poopPhotoFileId, "cloud://poop-photo");
});

test("record.create strips diaper detail fields outside the selected diaper type", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const pee = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "diaper",
      diaperType: "pee",
      peeColor: "淡黄",
      poopColor: "黄",
      poopTexture: "糊状",
      poopPhotoFileId: "cloud://poop-photo"
    }
  });
  const poop = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "diaper",
      diaperType: "poop",
      peeColor: "淡黄",
      poopColor: "黄",
      poopTexture: "糊状",
      poopPhotoFileId: "cloud://poop-photo"
    }
  });

  assert.equal(pee.ok, true);
  assert.equal(pee.data.record.peeColor, "淡黄");
  assert.equal(pee.data.record.poopColor, "");
  assert.equal(pee.data.record.poopTexture, "");
  assert.equal(pee.data.record.poopPhotoFileId, "");
  assert.equal(poop.ok, true);
  assert.equal(poop.data.record.peeColor, "");
  assert.equal(poop.data.record.poopColor, "黄");
  assert.equal(poop.data.record.poopTexture, "糊状");
  assert.equal(poop.data.record.poopPhotoFileId, "cloud://poop-photo");
});

test("record.create starts one open sleep and rejects duplicate open sleep", async () => {
  const db = createFakeDb(baseData());
  const main = recordMain(db);

  const first = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "sleep"
    }
  });
  const second = await main({
    action: "create",
    input: {
      babySpaceId: "bs_1",
      type: "sleep"
    }
  });

  assert.equal(first.ok, true);
  assert.equal(first.data.record.endTime, null);
  assert.equal(second.ok, false);
  assert.equal(second.error.code, "SLEEP_ALREADY_OPEN");
  assert.deepEqual(second.error.details, {
    recordId: first.data.record.id,
    startTime: first.data.record.startTime
  });
  assert.equal(db.data.records.length, 1);
});

test("record.endSleep writes endTime and durationMinutes", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T07:00:00.000Z",
        endTime: null,
        deletedAt: null,
        createdBy: "u_1"
      }
    ]
  });
  const main = recordMain(db, "2026-06-26T08:30:00.000Z");

  const result = await main({
    action: "endSleep",
    input: {
      babySpaceId: "bs_1",
      recordId: "r_sleep"
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.record.endTime, "2026-06-26T08:30:00.000Z");
  assert.equal(result.data.record.durationMinutes, 90);
  assert.equal(db.data.records[0].durationMinutes, 90);
});

test("record.endSleep rejects an end time before the stored start time", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [{
      _id: "r_sleep_future",
      babySpaceId: "bs_1",
      type: "sleep",
      startTime: "2032-07-29T12:10:00.000Z",
      endTime: null,
      deletedAt: null,
      createdBy: "u_1"
    }]
  });
  const result = await recordMain(db, "2026-07-29T13:48:03.155Z")({
    action: "endSleep",
    input: { babySpaceId: "bs_1", recordId: "r_sleep_future" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_RECORD_TIME_RANGE");
  assert.equal(db.data.records[0].endTime, null);
});

test("record.update rejects an end time before the edited start time", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [{
      _id: "r_sleep",
      babySpaceId: "bs_1",
      type: "sleep",
      startTime: "2026-06-26T07:00:00.000Z",
      endTime: null,
      durationMinutes: 0,
      deletedAt: null,
      createdBy: "u_1"
    }]
  });
  const result = await recordMain(db)({
    action: "update",
    input: {
      babySpaceId: "bs_1",
      recordId: "r_sleep",
      patch: {
        startTime: "2032-07-29T12:10:00.000Z",
        endTime: "2026-07-29T13:48:03.155Z"
      }
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_RECORD_TIME_RANGE");
  assert.equal(db.data.records[0].startTime, "2026-06-26T07:00:00.000Z");
});

test("summary.getHome reflects Sprint 2 records", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_bottle",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-06-26T08:00:00.000Z",
        endTime: null,
        deletedAt: null
      },
      {
        _id: "r_diaper",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "both",
        peeCount: 1,
        poopCount: 1,
        startTime: "2026-06-26T08:10:00.000Z",
        deletedAt: null
      },
      {
        _id: "r_sleep",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T08:20:00.000Z",
        endTime: null,
        durationMinutes: 0,
        deletedAt: null
      }
    ]
  });
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.awakeState, "sleeping");
  assert.equal(result.data.currentState.sleepingRecordId, "r_sleep");
  assert.equal(result.data.currentState.lastFeed._id, "r_bottle");
  assert.equal(result.data.currentState.lastPee._id, "r_diaper");
  assert.equal(result.data.currentState.lastPoop._id, "r_diaper");
  assert.deepEqual(result.data.todaySummary, {
    feedAmountMl: 120,
    feedCount: 1,
    sleepMinutes: 0,
    sleepCount: 1,
    peeCount: 1,
    poopCount: 1
  });
  assert.equal(result.data.recentRecords.length, 3);
});

test("summary.getHome resolves baby avatar and poop photo file ids on the server for display", async () => {
  const db = createFakeDb({
    ...baseData(),
    babySpaces: [
      {
        _id: "bs_1",
        babyName: "安安",
        birthday: "2026-06-01",
        gender: "female",
        avatarFileId: "cloud://baby-avatar",
        deletedAt: null
      }
    ],
    records: [
      {
        _id: "r_diaper",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "poop",
        poopCount: 1,
        poopPhotoFileId: "cloud://poop-photo",
        startTime: "2026-06-26T08:10:00.000Z",
        deletedAt: null
      }
    ]
  });
  const summary = require("../src/cloudfunctions/summary/handler");
  let requestedFileIds = [];
  const main = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26",
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return {
        "cloud://baby-avatar": "https://temp.example/baby-avatar.jpg",
        "cloud://poop-photo": "https://temp.example/poop-photo.jpg"
      };
    }
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.deepEqual(requestedFileIds, ["cloud://baby-avatar", "cloud://poop-photo"]);
  assert.equal(result.data.baby.avatarFileId, "cloud://baby-avatar");
  assert.equal(result.data.baby.avatarUrl, "https://temp.example/baby-avatar.jpg");
  assert.equal(result.data.currentState.lastPoop.poopPhotoFileId, "cloud://poop-photo");
  assert.equal(result.data.currentState.lastPoop.poopPhotoUrl, "https://temp.example/poop-photo.jpg");
  assert.equal(result.data.recentRecords[0].poopPhotoUrl, "https://temp.example/poop-photo.jpg");
});

test("baby page exposes Sprint 2 quick record controls", () => {
  const babyTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts"), "utf8");
  const babyWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxml"), "utf8");

  assert.match(babyTs, /saveBottleFeed/);
  assert.match(babyTs, /type: "bottleFeed"[\s\S]*startTime: new Date\(\)\.toISOString\(\)/);
  assert.match(babyTs, /breastSessionStartedAt/);
  assert.match(babyTs, /breastLastActiveEndedAt/);
  assert.match(babyTs, /type: "breastFeed"[\s\S]*startTime: new Date\(timerRuntime\.breastSessionStartedAt\)\.toISOString\(\)[\s\S]*endTime:/);
  assert.match(babyTs, /type: "sleep"[\s\S]*startTime: new Date\(\)\.toISOString\(\)/);
  assert.match(babyTs, /endSleep\(babySpaceId,[\s\S]*new Date\(\)\.toISOString\(\)\)/);
  assert.match(babyTs, /catch\(\(error\) => this\.failSave\(error\)\)/);
  assert.match(babyTs, /savingAction: "bottle"/);
  assert.match(babyTs, /savingAction: "breast"/);
  assert.match(babyTs, /saveDiaper/);
  assert.match(babyTs, /openDiaperDetail/);
  assert.match(babyTs, /onDiaperDateChange/);
  assert.match(babyTs, /onDiaperTimeChange/);
  assert.match(babyTs, /setPeeColor/);
  assert.match(babyTs, /setPoopColor/);
  assert.match(babyTs, /setPoopTexture/);
  assert.match(babyTs, /peeColorOptions: \["无色", "淡黄", "深黄", "红"\]/);
  assert.match(babyTs, /poopColorOptions: \["黄", "绿", "白", "红"\]/);
  assert.match(babyTs, /poopTextureOptions: \["稀水样", "泡沫状", "糊状", "成形"\]/);
  assert.match(babyTs, /startBreastLeft/);
  assert.match(babyTs, /startBreastRight/);
  assert.match(babyTs, /toggleBreastTimer/);
  assert.match(babyTs, /breastActiveSide === side && breastTimer !== null/);
  assert.match(babyTs, /const activeSide = this\.data\.breastActiveSide/);
  assert.match(babyTs, /this\.startBreastTimer\(activeSide\)/);
  assert.match(babyTs, /finishBreastFeed/);
  assert.match(babyTs, /startSleep/);
  assert.match(babyTs, /finishSleep/);
  assert.match(babyTs, /startSleepTimer/);
  assert.match(babyTs, /sleepSeconds/);
  assert.match(babyTs, /sleepActive: true/);
  assert.match(babyWxml, /配方奶/);
  assert.match(babyWxml, /catchtap="saveBottleFeed"/);
  assert.match(babyWxml, /catchtap="finishBreastFeed"/);
  assert.match(babyWxml, /左侧停止 · {{breastLeftSeconds}} 秒/);
  assert.match(babyWxml, /左侧开始 · {{breastLeftSeconds}} 秒/);
  assert.match(babyWxml, /右侧停止 · {{breastRightSeconds}} 秒/);
  assert.match(babyWxml, /右侧开始 · {{breastRightSeconds}} 秒/);
  assert.match(babyWxml, /breastLeftSeconds/);
  assert.match(babyWxml, /breastRightSeconds/);
  assert.match(babyWxml, /瓶喂母乳/);
  assert.match(babyWxml, /60ml/);
  assert.match(babyWxml, /150ml/);
  assert.match(babyWxml, /尿尿/);
  assert.match(babyWxml, /尿便/);
  assert.doesNotMatch(babyWxml, /颜色可选/);
  assert.doesNotMatch(babyWxml, /性状可选/);
  assert.match(babyWxml, /尿片详情/);
  assert.match(babyWxml, /小便颜色/);
  assert.match(babyWxml, /大便颜色/);
  assert.match(babyWxml, /<text class="detail-label">性状<\/text>/);
  assert.match(babyWxml, /detail-actions/);
  assert.match(babyWxml, /取消/);
  assert.match(babyWxml, /保存尿片/);
  assert.match(babyWxml, /peeColorOptions/);
  assert.match(babyWxml, /poopColorOptions/);
  assert.match(babyWxml, /poopTextureOptions/);
  assert.match(babyWxml, /开始睡眠/);
  assert.match(babyWxml, /结束睡眠 · \{\{sleepSeconds\}\} 秒/);
  assert.match(babyWxml, /sleep-button running/);
});

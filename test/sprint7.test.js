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
    return `${name}_${counters[name]}`;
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
        data[collectionName] = data[collectionName].map((item) => (matches(item, whereClause) ? { ...item, ...patch } : item));
        return { stats: { updated: 1 } };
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

function baseData() {
  return {
    users: [{ _id: "u_1", openid: "openid_1", unionid: "" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", deletedAt: null }],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin", relation: "father" }]
  };
}

function summaryMain(db) {
  const summary = require("../src/cloudfunctions/summary/handler");
  return summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });
}

function recordMain(db, extraDeps = {}) {
  const record = require("../src/cloudfunctions/record/handler");
  return record.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-06-26T12:00:00.000Z",
    ...extraDeps
  });
}

test("Sprint 7 summary counts UTC cross-day sleep by overlap with selected China local date", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-25T23:30:00.000Z",
        endTime: "2026-06-26T01:00:00.000Z",
        durationMinutes: 90,
        deletedAt: null
      },
      {
        _id: "r_feed",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-06-26T07:00:00.000Z",
        deletedAt: null
      }
    ]
  });

  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1", date: "2026-06-26" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.todaySummary.sleepMinutes, 90);
  assert.equal(result.data.todaySummary.sleepCount, 1);
  assert.equal(result.data.todaySummary.feedAmountMl, 120);
});

test("summary.getHome counts records by China local day boundaries", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_0701_early",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 80,
        startTime: "2026-06-30T16:01:00.000Z",
        deletedAt: null
      },
      {
        _id: "r_0702_early",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-07-01T16:01:00.000Z",
        deletedAt: null
      }
    ]
  });

  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1", date: "2026-07-01" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.todaySummary.feedCount, 1);
  assert.equal(result.data.todaySummary.feedAmountMl, 80);
});

test("Sprint 7 record.listByDate returns daily summary and UTC cross-day sleep records by China local date", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-25T23:30:00.000Z",
        endTime: "2026-06-26T01:00:00.000Z",
        durationMinutes: 90,
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_diaper",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "both",
        startTime: "2026-06-26T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });

  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.records.map((record) => record._id), ["r_diaper", "r_sleep_cross_day"]);
  assert.equal(result.data.dailySummary.sleepMinutes, 90);
  assert.equal(result.data.dailySummary.peeCount, 1);
  assert.equal(result.data.dailySummary.poopCount, 1);
});

test("record.listByDate resolves poop photo file ids on the server for display", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_diaper",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "poop",
        poopCount: 1,
        poopPhotoFileId: "cloud://poop-photo",
        startTime: "2026-06-26T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  let requestedFileIds = [];
  const result = await recordMain(db, {
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return { "cloud://poop-photo": "https://temp.example/poop-photo.jpg" };
    }
  })({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(requestedFileIds, ["cloud://poop-photo"]);
  assert.equal(result.data.records[0].poopPhotoFileId, "cloud://poop-photo");
  assert.equal(result.data.records[0].poopPhotoUrl, "https://temp.example/poop-photo.jpg");
});

test("note photos can be saved, listed, replaced and removed within their baby space", async () => {
  const db = createFakeDb(baseData());
  const firstPhoto = "cloud://env/note-photos/bs_1/first.jpg";
  const replacement = "cloud://env/note-photos/bs_1/replacement.jpg";
  const url = "https://temp.example/first.jpg";
  const main = recordMain(db, {
    getTempFileUrls: async (fileIds) => {
      assert.deepEqual(fileIds, [firstPhoto]);
      return { [firstPhoto]: url };
    }
  });
  const input = { babySpaceId: "bs_1", type: "other", note: "第一次翻身" };
  const created = await main({ action: "create", input: { ...input, notePhotoFileId: firstPhoto } });
  const recordId = created.data.record.id;
  assert.equal(created.data.record.notePhotoFileId, firstPhoto);

  const listed = await main({ action: "listByDate", input: { babySpaceId: "bs_1", date: "2026-06-26" } });
  assert.equal(listed.data.records[0].notePhotoUrl, url);
  assert.equal(db.data.records[0].notePhotoUrl, undefined);

  const update = (patch) => main({ action: "update", input: { babySpaceId: "bs_1", recordId, patch } });
  const rejected = await update({ notePhotoFileId: "cloud://env/note-photos/bs_2/photo.jpg" });
  assert.equal(rejected.error.code, "INVALID_NOTE_PHOTO");
  const textOnlyEdit = await update({ note: "第一次翻身！" });
  assert.equal(textOnlyEdit.data.record.notePhotoFileId, firstPhoto);
  const replaced = await update({ notePhotoFileId: replacement });
  assert.equal(replaced.data.record.notePhotoFileId, replacement);
  const removed = await update({ notePhotoFileId: "" });
  assert.equal(removed.data.record.notePhotoFileId, "");

  const withoutText = await main({ action: "create", input: { ...input, note: "", notePhotoFileId: firstPhoto } });
  assert.equal(withoutText.error.code, "OTHER_NOTE_REQUIRED");
});

test("record photos resolve in batches and leave records visible if a lookup fails", async () => {
  const records = Array.from({ length: 51 }, (_, index) => ({
    _id: `note_${index}`,
    babySpaceId: "bs_1",
    type: "other",
    note: "简记",
    notePhotoFileId: `cloud://env/note-photos/bs_1/${index}.jpg`,
    startTime: "2026-06-26T08:00:00.000Z",
    deletedAt: null
  }));
  const batchSizes = [];
  const main = recordMain(createFakeDb({ ...baseData(), records }), {
    getTempFileUrls: async (ids) => {
      batchSizes.push(ids.length);
      if (ids.length === 1) throw new Error("CLOUD_STORAGE_UNAVAILABLE");
      return Object.fromEntries(ids.map((id) => [id, "https://temp.example/photo.jpg"]));
    }
  });
  const result = await main({ action: "listByDate", input: { babySpaceId: "bs_1", date: "2026-06-26" } });
  assert.equal(result.ok, true);
  assert.deepEqual(batchSizes, [50, 1]);
  assert.equal(result.data.records.length, 51);
  assert.equal(result.data.records.filter((record) => record.notePhotoUrl).length, 50);
  assert.ok(result.data.records.find((record) => record.notePhotoUrl === "").notePhotoFileId);
});

test("record.listByDate filters by China local day boundaries", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_0701_early",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 80,
        startTime: "2026-06-30T16:01:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_0701_late",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "pee",
        startTime: "2026-07-01T15:59:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_0702_early",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-07-01T16:01:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });

  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-07-01", dateEnd: "2026-07-01", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.timezoneOffsetMinutes, 480);
  assert.equal(result.data.rangeStartIso, "2026-06-30T16:00:00.000Z");
  assert.equal(result.data.rangeEndIso, "2026-07-01T16:00:00.000Z");
  assert.deepEqual(result.data.records.map((record) => record._id), ["r_0701_late", "r_0701_early"]);
  assert.equal(result.data.dailySummary.feedCount, 1);
  assert.equal(result.data.dailySummary.feedAmountMl, 80);
  assert.equal(result.data.dailySummary.peeCount, 1);
});

test("Sprint 7 record.listByDate supports date range summary and records", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_feed_in_range",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-06-24T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_sleep_cross_range",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-23T23:00:00.000Z",
        endTime: "2026-06-24T01:30:00.000Z",
        durationMinutes: 150,
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_feed_out_range",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 999,
        startTime: "2026-06-20T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });

  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-06-24", dateEnd: "2026-06-26", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.records.map((record) => record._id), ["r_feed_in_range", "r_sleep_cross_range"]);
  assert.equal(result.data.dateStart, "2026-06-24");
  assert.equal(result.data.dateEnd, "2026-06-26");
  assert.equal(result.data.dailySummary.feedAmountMl, 120);
  assert.equal(result.data.dailySummary.feedCount, 1);
  assert.equal(result.data.dailySummary.sleepMinutes, 150);
  assert.equal(result.data.dailySummary.sleepCount, 1);
});

test("Sprint 7 quick record page supports defaults, timers, sleep state and diaper details", () => {
  const babyTs = [
    fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts"), "utf8"),
    fs.readFileSync(path.join(rootDir, "src/miniprogram/utils/homePresentation.ts"), "utf8")
  ].join("\n");
  const babyWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxml"), "utf8");
  const babyJson = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.json"), "utf8");

  assert.match(babyTs, /hydrateFromHome/);
  assert.match(babyTs, /latestBottle/);
  assert.match(babyTs, /bottleFeedType: "formula"/);
  assert.match(babyWxml, /60ml/);
  assert.match(babyWxml, /90ml/);
  assert.match(babyWxml, /120ml/);
  assert.match(babyWxml, /150ml/);
  assert.match(babyWxml, /配方奶/);
  assert.match(babyWxml, /瓶喂母乳/);

  assert.match(babyTs, /formatSeconds/);
  assert.match(babyTs, /formatDate/);
  assert.doesNotMatch(babyTs, /birthday: new Date\(\)\.toISOString\(\)\.slice\(0, 10\)/);
  assert.match(babyTs, /breastLeftText/);
  assert.match(babyTs, /breastRightText/);
  assert.match(babyTs, /BREAST_FEED_LONG_SECONDS/);
  assert.match(babyTs, /Dialog\.confirm/);
  assert.match(babyWxml, /左侧开始 · \{\{breastLeftText\}\}/);
  assert.match(babyWxml, /右侧开始 · \{\{breastRightText\}\}/);
  assert.match(babyWxml, /结束并保存/);

  assert.match(babyTs, /sleepSecondsFromHome/);
  assert.match(babyTs, /SLEEP_LONG_SECONDS/);
  assert.doesNotMatch(babyWxml, /正在睡觉 · \{\{sleepElapsedText\}\}/);
  assert.doesNotMatch(babyWxml, /状态以服务端未结束睡眠记录为准/);
  assert.match(babyWxml, /结束睡觉/);
  assert.match(babyWxml, /sleepElapsedText/);

  assert.doesNotMatch(babyTs, /saveQuickPee/);
  assert.doesNotMatch(babyTs, /lastUndoRecordId/);
  assert.doesNotMatch(babyTs, /undoLastRecord/);
  assert.doesNotMatch(babyTs, /可撤销/);
  assert.match(babyTs, /normalizeDiaperDetailInput/);
  assert.match(babyTs, /saveDiaper[\s\S]*normalizeDiaperDetailInput\(diaperType/);
  assert.match(babyTs, /updateRecord\(babySpaceId, this\.data\.diaperEditingRecordId, patch\)/);
  assert.match(babyTs, /choosePoopPhoto/);
  assert.match(babyTs, /wx\.chooseMedia/);
  assert.match(babyTs, /wx\.cloud\.uploadFile/);
  assert.match(babyTs, /poopPhotoFileId/);
  assert.match(babyTs, /照片上传中，请稍后保存/);
  assert.match(babyWxml, /data-type="pee" bindtap="openDiaperDetail">尿尿/);
  assert.match(babyWxml, /data-type="poop" bindtap="openDiaperDetail">便便/);
  assert.match(babyWxml, /data-type="both" bindtap="openDiaperDetail">尿便/);
  assert.match(babyWxml, /大便照片/);
  assert.match(babyWxml, /上传\/拍照/);
  assert.match(babyWxml, /poopPhotoPreview|poop-photo-preview/);
  assert.doesNotMatch(babyWxml, /补充详情/);
  assert.doesNotMatch(babyWxml, /undo-bar/);
  assert.doesNotMatch(babyWxml, /undoVisible/);
  assert.match(babyWxml, /closeDiaperDetail/);
  assert.match(babyWxml, /保存尿片/);
  assert.match(babyWxml, /diaperNote/);
  assert.match(babyJson, /van-popup/);
});

test("Sprint 7 records tab supports daily summaries, history and full edit fields", () => {
  const recordsTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.ts"), "utf8");
  const recordsWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");

  assert.match(recordsTs, /buildSummaryMetrics/);
  assert.match(recordsTs, /dateStart/);
  assert.match(recordsTs, /dateEnd/);
  assert.match(recordsTs, /listRecordsByDate\([\s\S]*dateStart[\s\S]*dateEnd/);
  assert.match(recordsTs, /listRecordHistory/);
  assert.match(recordsTs, /businessDate/);
  assert.doesNotMatch(recordsTs, /String\(isoTime \|\| ""\)\.slice\(0, 10\)/);
  assert.match(recordsTs, /buildDisplayRecords/);
  assert.match(recordsTs, /poopPhotoFileId/);
  assert.doesNotMatch(recordsTs, /resolveTempFileUrls/);
  assert.match(recordsTs, /previewPoopPhoto/);
  assert.match(recordsTs, /wx\.previewImage/);
  assert.match(recordsTs, /formatRecordTime/);
  assert.match(recordsWxml, /summaryMetrics/);
  assert.match(recordsWxml, /dayGroups/);
  assert.match(recordsWxml, /record\.timeText/);
  assert.match(recordsWxml, /record\.poopPhotoUrl/);
  assert.match(recordsWxml, /record-photo-preview/);
  assert.match(recordsWxml, /bindtap="previewPoopPhoto"/);
  assert.doesNotMatch(recordsWxml, /\?\/(?:view|text|button)/);
  assert.doesNotMatch(recordsWxml, /record\.startTime/);
  assert.doesNotMatch(recordsTs, /manualSheetVisible|openManualSheet|createManualRecord/);
  assert.match(recordsTs, /normalizeDiaperDetailInput/);
  assert.match(recordsWxml, /quick-record-sheet/);

  assert.match(recordsTs, /editingRecordId/);
  assert.match(recordsTs, /editSheetVisible/);
  assert.match(recordsTs, /saveEditRecord/);
  assert.match(recordsTs, /editStartTimestamp/);
  assert.match(recordsTs, /editFeedType/);
  assert.match(recordsTs, /editBreastLeftMinutes/);
  assert.match(recordsTs, /editEndTimestamp/);
  assert.match(recordsTs, /editDiaperType/);
  assert.match(recordsTs, /onEditWeightInput/);
  assert.match(recordsTs, /onEditWeightInput[^\n]*editWeightKg: value/);
  assert.match(recordsTs, /onEditHeightInput/);
  assert.match(recordsTs, /onEditHeightInput[^\n]*editHeightCm: value/);
  assert.match(recordsTs, /onEditHeadCircumferenceInput/);
  assert.match(recordsTs, /onEditHeadCircumferenceInput[^\n]*editHeadCircumferenceCm: value/);
  assert.match(recordsTs, /请输入0-100范围内的数字，最多2位小数/);
  assert.match(recordsTs, /请输入0-200范围内的数字，最多2位小数/);
  assert.match(recordsTs, /editPoopPhotoFileId/);
  assert.match(recordsTs, /chooseEditPoopPhoto/);
  assert.match(recordsTs, /editPoopPhotoUploading/);
  assert.match(recordsTs, /poopPhotoFileId:[^\n]*this\.data\.editPoopPhotoFileId/);
  assert.match(recordsTs, /saveEditRecord[\s\S]*normalizeDiaperDetailInput/);
  assert.match(recordsTs, /deleteRecord\(babySpaceId, recordId\)/);
  assert.match(recordsTs, /collectAffectedDates/);
  assert.match(recordsTs, /refreshAffectedDates/);
  assert.match(recordsWxml, /editSheetVisible/);
  assert.match(recordsWxml, /value="\{\{editWeightKg\}\}" type="digit" bindinput="onEditWeightInput"/);
  assert.match(recordsWxml, /value="\{\{editHeightCm\}\}" type="digit" bindinput="onEditHeightInput"/);
  assert.match(recordsWxml, /value="\{\{editHeadCircumferenceCm\}\}" type="digit" bindinput="onEditHeadCircumferenceInput"/);
  assert.match(recordsWxml, /bindtap="chooseEditPoopPhoto"/);
  assert.match(recordsWxml, /bindtap="removeEditPoopPhoto"/);
  assert.match(recordsWxml, /editType === 'sleep' \|\| editType === 'breastFeed'/);
  assert.match(recordsWxml, /sheet-actions edit-actions/);
  assert.match(recordsWxml, /bindtap="saveEditRecord"/);
  assert.match(recordsTs, /onEditHeightInput[^\n]*sanitizeDecimalInput\(event\.detail\.value\)[^\n]*return value/);
  assert.match(recordsWxml, /deleteRecord/);
});

test("weight records can be created, listed, and exposed as latest home state", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_old_weight",
        babySpaceId: "bs_1",
        type: "weight",
        weightKg: 6.3,
        startTime: "2026-06-25T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });

  const created = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 6.8, startTime: "2026-06-26T08:00:00.000Z" }
  });
  const twoDecimalWeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 6.84, startTime: "2026-06-26T08:30:00.000Z" }
  });
  const threeDecimalWeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 6.845, startTime: "2026-06-26T08:40:00.000Z" }
  });
  const zeroWeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 0, startTime: "2026-06-26T07:00:00.000Z" }
  });
  const invalid = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 100.1, startTime: "2026-06-26T09:00:00.000Z" }
  });
  const listed = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });
  const home = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1", date: "2026-06-26" } });

  assert.equal(created.ok, true);
  assert.equal(created.data.record.type, "weight");
  assert.equal(created.data.record.weightKg, 6.8);
  assert.equal(zeroWeight.ok, true);
  assert.equal(zeroWeight.data.record.weightKg, 0);
  assert.equal(twoDecimalWeight.ok, true);
  assert.equal(twoDecimalWeight.data.record.weightKg, 6.84);
  assert.equal(threeDecimalWeight.ok, false);
  assert.equal(threeDecimalWeight.error.code, "WEIGHT_KG_OUT_OF_RANGE");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "WEIGHT_KG_OUT_OF_RANGE");
  assert.equal(listed.data.records[0].typeLabel, "体重");
  assert.equal(listed.data.records[0].detailLabel, "6.84 kg");
  assert.equal(home.data.currentState.lastWeight.weightKg, 6.84);
  assert.equal(home.data.currentState.lastWeight.detailLabel, "6.84 kg");
});

test("growth metric records can be created, listed, and exposed as latest home state", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_old_height",
        babySpaceId: "bs_1",
        type: "height",
        heightCm: 58,
        startTime: "2026-06-25T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_old_head",
        babySpaceId: "bs_1",
        type: "headCircumference",
        headCircumferenceCm: 39,
        startTime: "2026-06-25T08:30:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });

  const createdHeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "height", heightCm: 62, startTime: "2026-06-26T08:00:00.000Z" }
  });
  const twoDecimalHeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "height", heightCm: 61.75, startTime: "2026-06-26T08:30:00.000Z" }
  });
  const threeDecimalHeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "height", heightCm: 61.755, startTime: "2026-06-26T08:35:00.000Z" }
  });
  const zeroHeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "height", heightCm: 0, startTime: "2026-06-26T07:00:00.000Z" }
  });
  const invalidHeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "height", heightCm: 201, startTime: "2026-06-26T09:00:00.000Z" }
  });
  const createdHead = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "headCircumference", headCircumferenceCm: 41, startTime: "2026-06-26T08:10:00.000Z" }
  });
  const twoDecimalHead = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "headCircumference", headCircumferenceCm: 41.25, startTime: "2026-06-26T08:40:00.000Z" }
  });
  const threeDecimalHead = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "headCircumference", headCircumferenceCm: 41.255, startTime: "2026-06-26T08:45:00.000Z" }
  });
  const zeroHead = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "headCircumference", headCircumferenceCm: 0, startTime: "2026-06-26T07:10:00.000Z" }
  });
  const invalidHead = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "headCircumference", headCircumferenceCm: 101, startTime: "2026-06-26T09:10:00.000Z" }
  });
  const invalidWeight = await recordMain(db)({
    action: "create",
    input: { babySpaceId: "bs_1", type: "weight", weightKg: 100.1, startTime: "2026-06-26T09:20:00.000Z" }
  });
  const listed = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });
  const home = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1", date: "2026-06-26" } });

  assert.equal(createdHeight.ok, true);
  assert.equal(createdHeight.data.record.heightCm, 62);
  assert.equal(zeroHeight.ok, true);
  assert.equal(zeroHeight.data.record.heightCm, 0);
  assert.equal(twoDecimalHeight.ok, true);
  assert.equal(twoDecimalHeight.data.record.heightCm, 61.75);
  assert.equal(threeDecimalHeight.ok, false);
  assert.equal(threeDecimalHeight.error.code, "HEIGHT_CM_OUT_OF_RANGE");
  assert.equal(invalidHeight.ok, false);
  assert.equal(invalidHeight.error.code, "HEIGHT_CM_OUT_OF_RANGE");
  assert.equal(createdHead.ok, true);
  assert.equal(createdHead.data.record.headCircumferenceCm, 41);
  assert.equal(zeroHead.ok, true);
  assert.equal(zeroHead.data.record.headCircumferenceCm, 0);
  assert.equal(twoDecimalHead.ok, true);
  assert.equal(twoDecimalHead.data.record.headCircumferenceCm, 41.25);
  assert.equal(threeDecimalHead.ok, false);
  assert.equal(threeDecimalHead.error.code, "HEAD_CIRCUMFERENCE_CM_OUT_OF_RANGE");
  assert.equal(invalidHead.ok, false);
  assert.equal(invalidHead.error.code, "HEAD_CIRCUMFERENCE_CM_OUT_OF_RANGE");
  assert.equal(invalidWeight.ok, false);
  assert.equal(invalidWeight.error.code, "WEIGHT_KG_OUT_OF_RANGE");
  assert.equal(listed.data.records[0].typeLabel, "头围");
  assert.equal(listed.data.records[0].detailLabel, "41.25 cm");
  assert.equal(listed.data.records[1].typeLabel, "身高");
  assert.equal(listed.data.records[1].detailLabel, "61.75 cm");
  assert.equal(home.data.currentState.lastHeight.heightCm, 61.75);
  assert.equal(home.data.currentState.lastHeight.detailLabel, "61.75 cm");
  assert.equal(home.data.currentState.lastHeadCircumference.headCircumferenceCm, 41.25);
  assert.equal(home.data.currentState.lastHeadCircumference.detailLabel, "41.25 cm");
});

test("today quick record exposes growth cards with consistent editable metric layout", () => {
  const babyTs = [
    fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts"), "utf8"),
    fs.readFileSync(path.join(rootDir, "src/miniprogram/utils/homePresentation.ts"), "utf8")
  ].join("\n");
  const babyWxml = [
    fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8"),
    fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxml"), "utf8")
  ].join("\n");
  const babyWxss = [
    fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxss"), "utf8"),
    fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxss"), "utf8")
  ].join("\n");
  const summaryJs = fs.readFileSync(path.join(rootDir, "src/cloudfunctions/summary/handler.js"), "utf8");

  assert.match(babyTs, /weightKg: 3\.5/);
  assert.match(babyTs, /heightCm: 50/);
  assert.match(babyTs, /headCircumferenceCm: 35/);
  assert.match(babyTs, /formatMeasurement/);
  assert.match(babyTs, /onWeightInput/);
  assert.match(babyTs, /onHeightInput/);
  assert.match(babyTs, /onHeadCircumferenceInput/);
  assert.match(babyTs, /sanitizeDecimalInput/);
  assert.match(babyTs, /onWeightInput[^\n]*weightKg: value/);
  assert.match(babyTs, /onHeightInput[^\n]*heightCm: value/);
  assert.match(babyTs, /onHeadCircumferenceInput[^\n]*headCircumferenceCm: value/);
  assert.match(babyTs, /请输入0-\$\{max\}范围内的数字，最多2位小数/);
  assert.match(babyTs, /saveHeight\(\)[\s\S]*200/);
  assert.match(babyTs, /saveHeadCircumference\(\)[\s\S]*100/);
  assert.doesNotMatch(babyTs, /stepWeight/);
  assert.doesNotMatch(babyTs, /onWeightChange/);
  assert.match(babyTs, /saveWeight/);
  assert.match(babyTs, /saveHeight/);
  assert.match(babyTs, /saveHeadCircumference/);
  assert.match(babyTs, /saveWeight\(\) \{ this\.saveMetric\("weight"/);
  assert.match(babyTs, /saveHeight\(\) \{ this\.saveMetric\("height"/);
  assert.match(babyTs, /saveHeadCircumference\(\) \{ this\.saveMetric\("headCircumference"/);
  assert.match(babyTs, /weightText/);
  assert.match(babyTs, /heightText/);
  assert.match(babyTs, /headCircumferenceText/);

  assert.ok(
    babyWxml.indexOf("age-pill") < babyWxml.indexOf("weight-pill") &&
      babyWxml.indexOf("weight-pill") < babyWxml.indexOf("height-pill") &&
      babyWxml.indexOf("height-pill") < babyWxml.indexOf("head-circumference-pill") &&
      babyWxml.indexOf("head-circumference-pill") < babyWxml.indexOf("awake-pill"),
    "header pills should be ordered by age, weight, height, head circumference, awake state"
  );
  assert.match(babyWxml, /homeHeader\.weightText/);
  assert.match(babyWxml, /homeHeader\.heightText/);
  assert.match(babyWxml, /homeHeader\.headCircumferenceText/);
  assert.ok(
    babyWxml.indexOf("quick-section breast-card") < babyWxml.indexOf("quick-section bottle-card") &&
      babyWxml.indexOf("quick-section bottle-card") < babyWxml.indexOf("quick-section diaper-card") &&
      babyWxml.indexOf("quick-section diaper-card") < babyWxml.indexOf("quick-section sleep-card") &&
      babyWxml.indexOf("quick-section sleep-card") < babyWxml.indexOf("quick-section weight-card") &&
      babyWxml.indexOf("quick-section weight-card") < babyWxml.indexOf("quick-section height-card") &&
      babyWxml.indexOf("quick-section height-card") < babyWxml.indexOf("quick-section head-circumference-card"),
    "quick record cards should keep existing order and append height/head circumference after weight"
  );
  assert.match(babyWxml, /care-icon-weight/);
  assert.match(babyWxml, /care-icon-height/);
  assert.match(babyWxml, /care-icon-head-circumference/);
  assert.match(babyWxml, /体重/);
  assert.match(babyWxml, /身高/);
  assert.match(babyWxml, /头围/);
  assert.match(babyWxml, /记录宝宝体重/);
  assert.match(babyWxml, /记录宝宝身高/);
  assert.match(babyWxml, /记录宝宝头围/);
  assert.match(babyWxml, /type="digit"/);
  assert.match(babyWxml, /value="\{\{weightKg\}\}"/);
  assert.match(babyWxml, /value="\{\{heightCm\}\}"/);
  assert.match(babyWxml, /value="\{\{headCircumferenceCm\}\}"/);
  assert.match(babyWxml, /bindinput="onWeightInput"/);
  assert.match(babyWxml, /bindinput="onHeightInput"/);
  assert.match(babyWxml, /value="\{\{heightCm\}\}" type="digit" bindinput="onHeightInput"/);
  assert.match(babyTs, /onHeightInput[^\n]*sanitizeDecimalInput\(event\.detail\.value\)[^\n]*return value/);
  assert.match(babyWxml, /bindinput="onHeadCircumferenceInput"/);
  assert.match(babyWxml, /<text class="amount-unit">kg<\/text>/);
  assert.match(babyWxml, /<text class="amount-unit">cm<\/text>/);
  assert.doesNotMatch(babyWxml, /weight-card[\s\S]*van-slider/);
  assert.doesNotMatch(babyWxml, /height-card[\s\S]*van-slider/);
  assert.doesNotMatch(babyWxml, /head-circumference-card[\s\S]*van-slider/);
  assert.doesNotMatch(babyWxml, /data-delta="-0\.1" bindtap="stepWeight"/);
  assert.doesNotMatch(babyWxml, /data-delta="0\.1" bindtap="stepWeight"/);
  assert.doesNotMatch(babyWxml, /weight-card[\s\S]*feed-type-toggle/);

  assert.match(babyWxss, /\.care-icon-weight/);
  assert.match(babyWxss, /\.care-icon-weight \.care-mark/);
  assert.match(babyWxss, /\.care-icon-height/);
  assert.match(babyWxss, /\.care-icon-head-circumference/);
  assert.match(babyWxss, /\.growth-amount-field/);
  assert.match(babyWxss, /\.growth-input/);
  assert.doesNotMatch(babyWxss, /\.weight-slider-row|\.weight-scale/);
  assert.match(summaryJs, /fetchLatestStateRecords/);
  assert.match(summaryJs, /type: "weight"/);
  assert.match(summaryJs, /type: "height"/);
  assert.match(summaryJs, /type: "headCircumference"/);
  assert.match(summaryJs, /stateRecords: uniqueRecords\(\[\.\.\.summaryRecords, \.\.\.recentStateRecords, \.\.\.latestState\.records\]\)/);
});

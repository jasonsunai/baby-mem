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
      }
    };
  }

  return {
    collection(name) {
      if (!data[name]) {
        data[name] = [];
      }

      return query(name);
    }
  };
}

function baseHomeData() {
  return {
    users: [{ _id: "u_1", openid: "openid_1" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", avatarFileId: "cloud://avatar", deletedAt: null }],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin", relation: "father" }],
    records: [
      {
        _id: "r_feed",
        babySpaceId: "bs_1",
        type: "bottleFeed",
        feedType: "formula",
        amountMl: 120,
        startTime: "2026-06-26T08:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_sleep",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T09:00:00.000Z",
        endTime: "2026-06-26T10:30:00.000Z",
        durationMinutes: 90,
        createdBy: "u_1",
        deletedAt: null
      },
      {
        _id: "r_diaper",
        babySpaceId: "bs_1",
        type: "diaper",
        diaperType: "both",
        peeCount: 1,
        poopCount: 1,
        peeColor: "淡黄",
        poopColor: "黄",
        poopTexture: "糊状",
        startTime: "2026-06-26T11:00:00.000Z",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  };
}

test("summary.getHome formats Sprint 6 home records with labels and creator identity", async () => {
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db: createFakeDb(baseHomeData()),
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.baby.avatarFileId, "cloud://avatar");
  assert.equal(result.data.currentState.lastFeed.typeLabel, "瓶喂");
  assert.equal(result.data.currentState.lastFeed.detailLabel, "配方奶 120 ml");
  assert.equal(result.data.currentState.lastFeed.creatorRelationLabel, "爸爸");
  assert.equal(result.data.currentState.lastBottleFeed.typeLabel, "瓶喂");
  assert.equal(result.data.currentState.lastBreastFeed, null);
  assert.equal(result.data.currentState.lastSleep.detailLabel, "1小时30分钟");
  assert.equal(result.data.currentState.lastPee.detailLabel, "尿便 · 小便淡黄 · 大便黄 · 糊状");
  assert.deepEqual(result.data.recentRecords.map((record) => record.typeLabel), ["尿片", "睡眠", "瓶喂"]);
  assert.equal(result.data.recentRecords[0].creatorRelationLabel, "爸爸");
});

test("records page exposes Sprint 6 current state, daily timeline and quick entry", () => {
  const recordsTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.ts"), "utf8");
  const recordsWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");
  const quickTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts"), "utf8");
  const quickWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxml"), "utf8");
  const homePresentation = fs.readFileSync(path.join(rootDir, "src/miniprogram/utils/homePresentation.ts"), "utf8");
  const displayTime = fs.readFileSync(path.join(rootDir, "src/miniprogram/utils/displayTime.ts"), "utf8");

  assert.match(recordsTs, /buildHomeHeader/);
  assert.match(recordsTs, /buildLastRecords/);
  assert.doesNotMatch(recordsTs, /resolveTempFileUrls/);
  assert.match(recordsTs, /previewPoopPhoto/);
  assert.match(recordsTs, /wx\.previewImage/);
  assert.match(homePresentation, /formatMonthDayAge/);
  assert.match(homePresentation, /addCalendarMonths/);
  assert.match(homePresentation, /lastDay/);
  assert.match(homePresentation, /`\$\{months\}月\$\{Math\.floor/);
  assert.doesNotMatch(recordsTs, /Math\.floor\(dayAge \/ 30\)|未满月/);
  assert.match(recordsTs, /authReadyDone/);
  assert.match(recordsTs, /await app\.globalData\.authReady/);
  assert.match(displayTime, /不到 1 分钟前/);
  assert.match(displayTime, /小时.*分前/);
  assert.doesNotMatch(recordsTs, /刚刚/);
  assert.match(quickTs, /buildLocalDateTimeIso/);
  assert.match(quickTs, /new Date\(year, month - 1, day, hour, minute, 0, 0\)\.toISOString\(\)/);
  assert.doesNotMatch(quickTs, /T\$\{this\.data\.diaperTime as string\}:00\.000Z/);
  assert.match(quickTs, /type: "bottleFeed"/);
  assert.match(quickTs, /type: "breastFeed"/);
  assert.match(quickTs, /type: "sleep"/);
  assert.match(quickTs, /endSleep\(babySpaceId/);
  assert.match(recordsTs, /editLastRecord/);
  assert.match(recordsTs, /sourceRecordKey/);

  assert.match(recordsWxml, /home\.baby\.avatarUrl/);
  assert.doesNotMatch(recordsWxml, /home\.baby\.avatarFileId|home\.baby\.dayAge/);
  assert.match(recordsWxml, /home\.baby\.name/);
  assert.match(recordsWxml, /homeHeader\.monthAgeText/);
  assert.match(recordsWxml, /homeHeader\.statusText/);
  assert.match(recordsWxml, /lastRecords\.breastFeed/);
  assert.match(recordsWxml, /data-type="breastFeed" bindtap="editLastRecord"/);
  assert.match(recordsWxml, /lastRecords\.bottleFeed/);
  assert.match(recordsWxml, /data-type="bottleFeed" bindtap="editLastRecord"/);
  assert.match(recordsWxml, /lastRecords\.sleep/);
  assert.match(recordsWxml, /lastRecords\.pee/);
  assert.match(recordsWxml, /lastRecords\.poop/);
  assert.match(recordsWxml, /home\.currentState\.lastPoop\.poopPhotoUrl/);
  assert.match(recordsWxml, /dayGroups/);
  assert.match(recordsWxml, /record\.typeLabel/);
  assert.match(recordsWxml, /record\.timeText/);
  assert.match(recordsWxml, /record\.detailText/);
  assert.match(recordsWxml, /record\.poopPhotoUrl/);
  assert.match(recordsWxml, /bindtap="previewPoopPhoto"/);
  assert.match(recordsWxml, /record\.creatorText/);
  assert.match(quickWxml, /添加记录/);
  assert.match(recordsWxml, /quickRecordVisible/);
  assert.doesNotMatch(recordsWxml, /record\.startTime/);
});

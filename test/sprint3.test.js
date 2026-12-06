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

  function query(collectionName, whereClause = {}, limitValue = Infinity, offsetValue = 0) {
    return {
      where(nextWhere) {
        return query(collectionName, nextWhere, limitValue, offsetValue);
      },
      limit(nextLimit) {
        return query(collectionName, whereClause, nextLimit, offsetValue);
      },
      skip(nextOffset) {
        return query(collectionName, whereClause, limitValue, nextOffset);
      },
      async get() {
        return {
          data: data[collectionName].filter((item) => matches(item, whereClause)).slice(offsetValue, offsetValue + limitValue)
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

function createRangeLimitedFakeDb(initialData = {}) {
  const data = {
    users: [],
    babySpaces: [],
    members: [],
    records: [],
    ...initialData
  };
  const queryCounts = {};

  function makeCondition(op, value) {
    return {
      op,
      value,
      and(other) {
        return { op: "and", conditions: [this, other] };
      }
    };
  }

  function isRangeCondition(value) {
    if (!value || typeof value !== "object" || !value.op) {
      return false;
    }

    if (value.op === "and") {
      return value.conditions.some(isRangeCondition);
    }

    return value.op === "gte" || value.op === "lt";
  }

  function matchesValue(actual, expected) {
    if (!expected || typeof expected !== "object" || !expected.op) {
      return actual === expected;
    }

    if (expected.op === "and") {
      return expected.conditions.every((condition) => matchesValue(actual, condition));
    }
    if (expected.op === "gte") {
      return actual >= expected.value;
    }
    if (expected.op === "lt") {
      return actual < expected.value;
    }
    if (expected.op === "in") {
      return expected.value.includes(actual);
    }
    if (expected.op === "neq") {
      return actual !== expected.value;
    }

    return false;
  }

  function matches(record, query) {
    const rangeFields = Object.entries(query)
      .filter(([, value]) => isRangeCondition(value))
      .map(([key]) => key);
    if (new Set(rangeFields).size > 1) {
      return false;
    }

    return Object.entries(query).every(([key, value]) => matchesValue(record[key], value));
  }

  function query(collectionName, whereClause = {}, limitValue = Infinity, order = null, offsetValue = 0) {
    return {
      where(nextWhere) {
        return query(collectionName, nextWhere, limitValue, order, offsetValue);
      },
      limit(nextLimit) {
        return query(collectionName, whereClause, nextLimit, order, offsetValue);
      },
      skip(nextOffset) {
        return query(collectionName, whereClause, limitValue, order, nextOffset);
      },
      orderBy(field, direction) {
        return query(collectionName, whereClause, limitValue, { field, direction }, offsetValue);
      },
      async get() {
        queryCounts[collectionName] = (queryCounts[collectionName] || 0) + 1;
        let items = data[collectionName].filter((item) => matches(item, whereClause));
        if (order) {
          items = items.slice().sort((a, b) => {
            const compared = String(a[order.field] || "").localeCompare(String(b[order.field] || ""));
            return order.direction === "desc" ? -compared : compared;
          });
        }

        return {
          data: items.slice(offsetValue, offsetValue + limitValue)
        };
      }
    };
  }

  return {
    data,
    queryCounts,
    command: {
      gte: (value) => makeCondition("gte", value),
      lt: (value) => makeCondition("lt", value),
      in: (value) => makeCondition("in", value),
      neq: (value) => makeCondition("neq", value)
    },
    collection(name) {
      if (!data[name]) {
        data[name] = [];
      }

      return query(name);
    }
  };
}

test("summary current state keeps cross-day categories beyond the recent 50 records", async () => {
  const todayBottles = Array.from({ length: 55 }, (_, index) => ({
    _id: `r_bottle_${index}`,
    babySpaceId: "bs_1",
    type: "bottleFeed",
    amountMl: 60,
    startTime: `2026-06-26T${String(12 + Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}:00.000Z`,
    deletedAt: null
  }));
  const db = createRangeLimitedFakeDb({
    ...baseData(),
    records: [
      { _id: "r_breast_yesterday", babySpaceId: "bs_1", type: "breastFeed", startTime: "2026-06-25T08:00:00.000Z", endTime: "2026-06-25T08:20:00.000Z", breastLeftDurationMinutes: 20, deletedAt: null },
      { _id: "r_poop_old", babySpaceId: "bs_1", type: "diaper", diaperType: "poop", poopCount: 1, startTime: "2026-06-24T08:00:00.000Z", deletedAt: null },
      { _id: "r_pee_new", babySpaceId: "bs_1", type: "diaper", diaperType: "pee", peeCount: 1, startTime: "2026-06-25T09:00:00.000Z", deletedAt: null },
      ...todayBottles
    ]
  });
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({ db, getWXContext: () => ({ OPENID: "openid_1" }), today: () => "2026-06-26" });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastBreastFeed._id, "r_breast_yesterday");
  assert.equal(result.data.currentState.lastPee._id, "r_pee_new");
  assert.equal(result.data.currentState.lastPoop._id, "r_poop_old");
  assert.equal(result.data.recentRecords.length, 5);
});

function baseData(role = "member", userId = "u_1") {
  return {
    users: [{ _id: userId, openid: "openid_1", unionid: "" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", deletedAt: null }],
    members: [{ _id: "m_1", userId, babySpaceId: "bs_1", status: "active", role, relation: "father" }],
    records: []
  };
}

function recordMain(db, now = "2026-06-26T12:00:00.000Z") {
  const record = require("../src/cloudfunctions/record/handler");
  return record.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => now
  });
}

function summaryMain(db) {
  const summary = require("../src/cloudfunctions/summary/handler");
  return summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });
}

test("summary current state is sleeping only when open sleep exists", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_done",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T08:00:00.000Z",
        endTime: "2026-06-26T09:00:00.000Z",
        durationMinutes: 60,
        deletedAt: null
      }
    ]
  });
  const main = summaryMain(db);

  const awake = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });
  db.data.records.push({
    _id: "r_sleep_open",
    babySpaceId: "bs_1",
    type: "sleep",
    startTime: "2026-06-26T10:00:00.000Z",
    endTime: null,
    durationMinutes: 0,
    deletedAt: null
  });
  const sleeping = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(awake.data.currentState.awakeState, "awake");
  assert.equal(awake.data.currentState.sleepingRecordId, null);
  assert.equal(sleeping.data.currentState.awakeState, "sleeping");
  assert.equal(sleeping.data.currentState.sleepingRecordId, "r_sleep_open");
  assert.equal(sleeping.data.currentState.sleepingRecord._id, "r_sleep_open");
  assert.equal(sleeping.data.currentState.lastSleep._id, "r_sleep_done");
});

test("summary calculates last feed, last sleep, pee and poop including diaper both", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_feed_old", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-26T07:00:00.000Z", amountMl: 90, deletedAt: null },
      { _id: "r_feed_new", babySpaceId: "bs_1", type: "breastFeed", startTime: "2026-06-26T08:00:00.000Z", durationMinutes: 12, deletedAt: null },
      { _id: "r_sleep", babySpaceId: "bs_1", type: "sleep", startTime: "2026-06-26T09:00:00.000Z", endTime: "2026-06-26T10:00:00.000Z", durationMinutes: 60, deletedAt: null },
      { _id: "r_both", babySpaceId: "bs_1", type: "diaper", diaperType: "both", peeCount: 1, poopCount: 1, startTime: "2026-06-26T11:00:00.000Z", deletedAt: null }
    ]
  });
  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.data.currentState.lastFeed._id, "r_feed_new");
  assert.equal(result.data.currentState.lastSleep._id, "r_sleep");
  assert.equal(result.data.currentState.lastPee._id, "r_both");
  assert.equal(result.data.currentState.lastPoop._id, "r_both");
});

test("summary daily stats exclude soft-deleted records", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_bottle", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-26T07:00:00.000Z", amountMl: 120, deletedAt: null },
      { _id: "r_deleted", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-26T08:00:00.000Z", amountMl: 999, deletedAt: "2026-06-26T09:00:00.000Z" },
      { _id: "r_breast", babySpaceId: "bs_1", type: "breastFeed", startTime: "2026-06-26T09:00:00.000Z", durationMinutes: 20, deletedAt: null },
      { _id: "r_sleep", babySpaceId: "bs_1", type: "sleep", startTime: "2026-06-26T10:00:00.000Z", durationMinutes: 30, deletedAt: null },
      { _id: "r_both", babySpaceId: "bs_1", type: "diaper", diaperType: "both", peeCount: 1, poopCount: 1, startTime: "2026-06-26T11:00:00.000Z", deletedAt: null }
    ]
  });
  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.deepEqual(result.data.todaySummary, {
    feedAmountMl: 120,
    feedCount: 2,
    sleepMinutes: 30,
    sleepCount: 1,
    peeCount: 1,
    poopCount: 1
  });
});

test("record.listByDate filters by date and type", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_1", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-26T07:00:00.000Z", deletedAt: null },
      { _id: "r_2", babySpaceId: "bs_1", type: "diaper", startTime: "2026-06-26T08:00:00.000Z", deletedAt: null },
      { _id: "r_3", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-25T09:00:00.000Z", deletedAt: null }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "bottleFeed" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.records.map((record) => record._id), ["r_1"]);
  assert.equal(result.data.records[0].typeLabel, "瓶喂");
  assert.equal(result.data.records[0].creatorRelationLabel, "未填写身份");
});

test("record.listByDate returns Chinese labels and creator identity", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_feed", babySpaceId: "bs_1", type: "bottleFeed", feedType: "formula", amountMl: 100, startTime: "2026-06-26T07:00:00.000Z", createdBy: "u_1", deletedAt: null },
      { _id: "r_diaper", babySpaceId: "bs_1", type: "diaper", diaperType: "both", peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", startTime: "2026-06-26T08:00:00.000Z", createdBy: "u_1", deletedAt: null }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.records.map((record) => record.typeLabel), ["尿片", "瓶喂"]);
  assert.equal(result.data.records[0].detailLabel, "尿便 · 小便淡黄 · 大便黄 · 糊状");
  assert.equal(result.data.records[0].creatorRelationLabel, "爸爸");
});

test("record.listByDate splits cross-day sleep for daily display and counts each segment", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-07-01T15:00:00.000Z",
        endTime: "2026-07-01T18:25:00.000Z",
        durationMinutes: 205,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-07-01", dateEnd: "2026-07-02", filterType: "sleep" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.dailySummary.sleepMinutes, 205);
  assert.equal(result.data.dailySummary.sleepCount, 2);
  assert.deepEqual(
    result.data.records.map((record) => ({
      id: record.id,
      displayId: record.displayId,
      durationMinutes: record.durationMinutes,
      detailLabel: record.detailLabel
    })),
    [
      {
        id: "r_sleep_cross_day",
        displayId: "r_sleep_cross_day:sleep:2026-07-02",
        durationMinutes: 145,
        detailLabel: "2小时25分钟 · 跨天 · 连续时长 3小时25分钟"
      },
      {
        id: "r_sleep_cross_day",
        displayId: "r_sleep_cross_day:sleep:2026-07-01",
        durationMinutes: 60,
        detailLabel: "1小时0分钟 · 跨天 · 连续时长 3小时25分钟"
      }
    ]
  );
  assert.equal(result.data.records[0].originalStartTime, "2026-07-01T15:00:00.000Z");
  assert.equal(result.data.records[0].originalEndTime, "2026-07-01T18:25:00.000Z");
});

test("record.listByDate shows the first-day segment when filtering a cross-day sleep by start date", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-07-01T15:00:00.000Z",
        endTime: "2026-07-01T18:25:00.000Z",
        durationMinutes: 205,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-07-01", dateEnd: "2026-07-01", filterType: "sleep" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.dailySummary.sleepMinutes, 60);
  assert.equal(result.data.dailySummary.sleepCount, 1);
  assert.deepEqual(
    result.data.records.map((record) => ({
      id: record.id,
      displayId: record.displayId,
      durationMinutes: record.durationMinutes,
      detailLabel: record.detailLabel
    })),
    [
      {
        id: "r_sleep_cross_day",
        displayId: "r_sleep_cross_day:sleep:2026-07-01",
        durationMinutes: 60,
        detailLabel: "1小时0分钟 · 跨天 · 连续时长 3小时25分钟"
      }
    ]
  );
});

test("record.listByDate shows the second-day segment when filtering a cross-day sleep by end date", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-07-01T15:00:00.000Z",
        endTime: "2026-07-01T18:25:00.000Z",
        durationMinutes: 205,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-07-02", dateEnd: "2026-07-02", filterType: "sleep" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.dailySummary.sleepMinutes, 145);
  assert.equal(result.data.dailySummary.sleepCount, 1);
  assert.deepEqual(
    result.data.records.map((record) => ({
      id: record.id,
      displayId: record.displayId,
      durationMinutes: record.durationMinutes,
      detailLabel: record.detailLabel
    })),
    [
      {
        id: "r_sleep_cross_day",
        displayId: "r_sleep_cross_day:sleep:2026-07-02",
        durationMinutes: 145,
        detailLabel: "2小时25分钟 · 跨天 · 连续时长 3小时25分钟"
      }
    ]
  );
});

test("record.listByDate finds second-day sleep segment without relying on two range fields", async () => {
  const db = createRangeLimitedFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-07-02T13:41:00.000Z",
        endTime: "2026-07-02T17:17:00.000Z",
        durationMinutes: 216,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", dateStart: "2026-07-03", dateEnd: "2026-07-03", filterType: "sleep" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.dailySummary.sleepMinutes, 77);
  assert.equal(result.data.dailySummary.sleepCount, 1);
  assert.deepEqual(
    result.data.records.map((record) => ({
      id: record.id,
      displayId: record.displayId,
      durationMinutes: record.durationMinutes,
      detailLabel: record.detailLabel
    })),
    [
      {
        id: "r_sleep_cross_day",
        displayId: "r_sleep_cross_day:sleep:2026-07-03",
        durationMinutes: 77,
        detailLabel: "1小时17分钟 · 跨天 · 连续时长 3小时36分钟"
      }
    ]
  );
});

test("record.listByDate formats diaper details according to diaper type", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_pee", babySpaceId: "bs_1", type: "diaper", diaperType: "pee", peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", startTime: "2026-06-26T08:00:00.000Z", createdBy: "u_1", deletedAt: null },
      { _id: "r_poop", babySpaceId: "bs_1", type: "diaper", diaperType: "poop", peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", startTime: "2026-06-26T09:00:00.000Z", createdBy: "u_1", deletedAt: null }
    ]
  });
  const result = await recordMain(db)({
    action: "listByDate",
    input: { babySpaceId: "bs_1", date: "2026-06-26", filterType: "all" }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(
    result.data.records.map((record) => record.detailLabel),
    ["便便 · 大便黄 · 糊状", "尿尿 · 小便淡黄"]
  );
});

test("summary.getHome formats last and recent sleep duration as hours and minutes", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T07:00:00.000Z",
        endTime: "2026-06-26T10:25:00.000Z",
        durationMinutes: 205,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastSleep.detailLabel, "3小时25分钟");
  assert.equal(result.data.recentRecords[0].detailLabel, "3小时25分钟");
});

test("summary.getHome counts second-day sleep overlap without relying on two range fields", async () => {
  const db = createRangeLimitedFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_cross_day",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-07-02T13:41:00.000Z",
        endTime: "2026-07-02T17:17:00.000Z",
        durationMinutes: 216,
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1", date: "2026-07-03" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.todaySummary.sleepMinutes, 77);
  assert.equal(result.data.todaySummary.sleepCount, 1);
});

test("summary.getHome formats last and recent diaper details according to diaper type", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      { _id: "r_pee", babySpaceId: "bs_1", type: "diaper", diaperType: "pee", peeCount: 1, poopCount: 0, peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", startTime: "2026-06-26T08:00:00.000Z", createdBy: "u_1", deletedAt: null },
      { _id: "r_poop", babySpaceId: "bs_1", type: "diaper", diaperType: "poop", peeCount: 0, poopCount: 1, peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", startTime: "2026-06-26T09:00:00.000Z", createdBy: "u_1", deletedAt: null }
    ]
  });
  const result = await summaryMain(db)({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastPee.detailLabel, "尿尿 · 小便淡黄");
  assert.equal(result.data.currentState.lastPoop.detailLabel, "便便 · 大便黄 · 糊状");
  assert.deepEqual(
    result.data.recentRecords.map((record) => record.detailLabel),
    ["便便 · 大便黄 · 糊状", "尿尿 · 小便淡黄"]
  );
});

test("record.update and record.delete allow owner and reject other member", async () => {
  const db = createFakeDb({
    ...baseData("member", "u_1"),
    records: [
      { _id: "r_own", babySpaceId: "bs_1", type: "bottleFeed", feedType: "formula", amountMl: 100, startTime: "2026-06-26T07:00:00.000Z", endTime: null, createdBy: "u_1", deletedAt: null },
      { _id: "r_other", babySpaceId: "bs_1", type: "bottleFeed", feedType: "formula", amountMl: 100, startTime: "2026-06-26T08:00:00.000Z", endTime: null, createdBy: "u_2", deletedAt: null }
    ]
  });
  const main = recordMain(db);

  const updateOwn = await main({ action: "update", input: { babySpaceId: "bs_1", recordId: "r_own", patch: { amountMl: 150, note: "补充" } } });
  const deleteOther = await main({ action: "delete", input: { babySpaceId: "bs_1", recordId: "r_other" } });

  assert.equal(updateOwn.ok, true);
  assert.equal(db.data.records.find((record) => record._id === "r_own").amountMl, 150);
  assert.equal(deleteOther.ok, false);
  assert.equal(deleteOther.error.code, "PERMISSION_DENIED");
});

test("record.update keeps an ongoing sleep open until an edited end time is saved", async () => {
  const db = createFakeDb({
    ...baseData(),
    records: [
      {
        _id: "r_sleep_open_edit",
        babySpaceId: "bs_1",
        type: "sleep",
        startTime: "2026-06-26T05:30:00.000Z",
        endTime: null,
        durationMinutes: 0,
        note: "",
        createdBy: "u_1",
        deletedAt: null
      }
    ]
  });
  const main = recordMain(db, "2026-06-26T08:00:00.000Z");

  const continued = await main({
    action: "update",
    input: {
      babySpaceId: "bs_1",
      recordId: "r_sleep_open_edit",
      patch: { startTime: "2026-06-26T05:00:00.000Z", endTime: null, durationMinutes: 0 }
    }
  });
  const finished = await main({
    action: "update",
    input: {
      babySpaceId: "bs_1",
      recordId: "r_sleep_open_edit",
      patch: { startTime: "2026-06-26T05:00:00.000Z", endTime: "2026-06-26T06:30:00.000Z" }
    }
  });

  assert.equal(continued.ok, true);
  assert.equal(continued.data.record.endTime, null);
  assert.equal(continued.data.record.durationMinutes, 0);
  assert.equal(finished.ok, true);
  assert.equal(finished.data.record.endTime, "2026-06-26T06:30:00.000Z");
  assert.equal(finished.data.record.durationMinutes, 90);
});

test("record.update clears stale diaper detail fields when diaper type changes", async () => {
  const db = createFakeDb({
    ...baseData("admin", "u_1"),
    records: [
      { _id: "r_diaper", babySpaceId: "bs_1", type: "diaper", diaperType: "both", peeCount: 1, poopCount: 1, peeColor: "淡黄", poopColor: "黄", poopTexture: "糊状", poopPhotoFileId: "cloud://poop-photo", startTime: "2026-06-26T08:00:00.000Z", endTime: null, createdBy: "u_1", deletedAt: null }
    ]
  });
  const main = recordMain(db);

  const updateToPee = await main({ action: "update", input: { babySpaceId: "bs_1", recordId: "r_diaper", patch: { diaperType: "pee", peeColor: "无色" } } });
  const updateToPoop = await main({ action: "update", input: { babySpaceId: "bs_1", recordId: "r_diaper", patch: { diaperType: "poop", poopColor: "绿", poopTexture: "成形", poopPhotoFileId: "cloud://new-photo" } } });

  assert.equal(updateToPee.ok, true);
  assert.equal(updateToPee.data.record.peeColor, "无色");
  assert.equal(updateToPee.data.record.poopColor, "");
  assert.equal(updateToPee.data.record.poopTexture, "");
  assert.equal(updateToPee.data.record.poopPhotoFileId, "");
  assert.equal(updateToPoop.ok, true);
  assert.equal(updateToPoop.data.record.peeColor, "");
  assert.equal(updateToPoop.data.record.poopColor, "绿");
  assert.equal(updateToPoop.data.record.poopTexture, "成形");
  assert.equal(updateToPoop.data.record.poopPhotoFileId, "cloud://new-photo");
});

test("record.update and record.delete allow admin for all records", async () => {
  const db = createFakeDb({
    ...baseData("admin", "u_1"),
    records: [
      { _id: "r_other", babySpaceId: "bs_1", type: "bottleFeed", feedType: "formula", amountMl: 100, startTime: "2026-06-26T08:00:00.000Z", endTime: null, createdBy: "u_2", deletedAt: null }
    ]
  });
  const main = recordMain(db);

  const updateOther = await main({ action: "update", input: { babySpaceId: "bs_1", recordId: "r_other", patch: { amountMl: 180 } } });
  const deleteOther = await main({ action: "delete", input: { babySpaceId: "bs_1", recordId: "r_other" } });

  assert.equal(updateOther.ok, true);
  assert.equal(updateOther.data.record.amountMl, 180);
  assert.equal(deleteOther.ok, true);
  assert.ok(db.data.records[0].deletedAt);
});

test("record.listHistory finds the nearest seven-day window and preserves access rules", async () => {
  const notePhotoFileId = "cloud://env/note-photos/bs_1/first.jpg";
  const notePhotoUrl = "https://temp.example/first.jpg";
  const db = createRangeLimitedFakeDb({
    ...baseData(),
    records: [
      { _id: "r_deleted", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-07-05T04:00:00.000Z", amountMl: 120, createdBy: "u_1", deletedAt: "2026-07-06T00:00:00.000Z" },
      { _id: "r_anchor", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-07-01T04:00:00.000Z", amountMl: 90, createdBy: "u_1", deletedAt: null },
      { _id: "r_window", babySpaceId: "bs_1", type: "other", note: "第一次翻身", notePhotoFileId, startTime: "2026-06-25T04:00:00.000Z", createdBy: "u_1", deletedAt: null },
      { _id: "r_earlier", babySpaceId: "bs_1", type: "sleep", startTime: "2026-06-24T04:00:00.000Z", endTime: "2026-06-24T05:00:00.000Z", durationMinutes: 60, createdBy: "u_1", deletedAt: null }
    ]
  });
  const { createMain } = require("../src/cloudfunctions/record/handler");
  const main = createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    getTempFileUrls: async (ids) => {
      assert.deepEqual(ids, [notePhotoFileId]);
      return { [notePhotoFileId]: notePhotoUrl };
    }
  });
  const result = await main({
    action: "listHistory",
    input: {
      babySpaceId: "bs_1",
      beforeDate: "2026-07-12",
      dayWindow: 7,
      membersSnapshot: [{ userId: "u_1", relation: "mother" }]
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.dateEnd, "2026-07-01");
  assert.equal(result.data.dateStart, "2026-06-25");
  assert.equal(result.data.nextBeforeDate, "2026-06-25");
  assert.equal(result.data.hasMore, true);
  assert.deepEqual(result.data.records.map((record) => record._id), ["r_anchor", "r_window"]);
  assert.equal(result.data.records[1].notePhotoUrl, notePhotoUrl);
  assert.equal(result.data.records[0].creatorRelationLabel, "妈妈");
  assert.equal(db.queryCounts.members, 1, "membersSnapshot should avoid a second full members query");

  const pendingDb = createRangeLimitedFakeDb({
    ...baseData(),
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "pending", role: "member", relation: "father" }]
  });
  const denied = await recordMain(pendingDb)({
    action: "listHistory",
    input: { babySpaceId: "bs_1", beforeDate: "2026-07-12", dayWindow: 7 }
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "PERMISSION_DENIED");
});

test("records tab keeps the editable timeline while loading daily history", () => {
  const recordsTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.ts"), "utf8");
  const recordsWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");

  assert.match(recordsTs, /listRecordsByDate/);
  assert.match(recordsTs, /listRecordHistory/);
  assert.match(recordsTs, /editRecord/);
  assert.match(recordsTs, /openEditRecordFromRecord/);
  assert.match(recordsTs, /originalStartTime/);
  assert.match(recordsTs, /buildRecordDayGroups/);
  assert.doesNotMatch(recordsTs, /filterType:\s*"all"|createManualRecord/);
  assert.match(recordsTs, /deleteRecord/);
  assert.match(recordsWxml, /wx:key="displayId"/);
  assert.match(recordsWxml, /全部/);
  assert.match(recordsWxml, /上次记录/);
  assert.match(recordsWxml, /记录人/);
  assert.match(recordsWxml, /typeLabel/);
  assert.match(recordsWxml, /creatorRelationLabel/);
  assert.match(recordsWxml, /detailLabel/);
  assert.match(recordsWxml, /编辑/);
  assert.match(recordsWxml, /删除/);
  assert.match(recordsWxml, /quick-record-sheet/);
});

const assert = require("node:assert/strict");
const test = require("node:test");

function defaultRecords() {
  return [
    {
      _id: "sleep-three-days-ago",
      babySpaceId: "baby-1",
      type: "sleep",
      startTime: "2026-07-30T04:00:00.000Z",
      endTime: "2026-07-30T05:00:00.000Z",
      durationMinutes: 60,
      deletedAt: null
    },
    {
      _id: "sleep-today-1251",
      babySpaceId: "baby-1",
      type: "sleep",
      startTime: "2026-08-02T04:51:00.000Z",
      endTime: "2026-08-02T06:00:00.000Z",
      durationMinutes: 69,
      deletedAt: null
    }
  ];
}

function createDbWithBrokenOptimizedRecordQuery(records = defaultRecords()) {
  const data = {
    users: [{ _id: "user-1", openid: "openid-1" }],
    babySpaces: [{ _id: "baby-1", babyName: "安安", birthday: "2026-06-01", deletedAt: null }],
    members: [{ _id: "member-1", userId: "user-1", babySpaceId: "baby-1", status: "active", role: "admin" }],
    records
  };

  const command = {
    gte: (value) => ({ kind: "gte", value, and(other) { return { kind: "range", from: value, to: other.value }; } }),
    lt: (value) => ({ kind: "lt", value }),
    in: (value) => ({ kind: "in", value }),
    neq: (value) => ({ kind: "neq", value })
  };

  function matches(record, whereClause) {
    return Object.entries(whereClause).every(([key, value]) => {
      if (value && typeof value === "object" && value.kind) return true;
      return record[key] === value;
    });
  }

  function query(collectionName, whereClause = {}, limitValue = 100, ordered = false, offset = 0) {
    return {
      where(nextWhere) {
        return query(collectionName, nextWhere, limitValue, ordered, offset);
      },
      orderBy() {
        return query(collectionName, whereClause, limitValue, true, offset);
      },
      limit(nextLimit) {
        return query(collectionName, whereClause, nextLimit, ordered, offset);
      },
      skip(nextOffset) {
        return query(collectionName, whereClause, limitValue, ordered, nextOffset);
      },
      async get() {
        if (collectionName === "records" && (ordered || Object.hasOwn(whereClause, "deletedAt"))) {
          throw new Error("DATABASE_INDEX_NOT_FOUND");
        }
        return { data: data[collectionName].filter((record) => matches(record, whereClause)).slice(offset, offset + limitValue) };
      }
    };
  }

  return {
    command,
    collection(name) {
      return query(name);
    }
  };
}

test("summary.getHome falls back to full records when optimized queries fail", async () => {
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "baby-1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastSleep._id, "sleep-today-1251");
  assert.equal(result.data.currentState.lastSleep.endTime, "2026-08-02T06:00:00.000Z");
});

test("summary fallback scans past the first 100 records for the latest ended sleep", async () => {
  const filler = Array.from({ length: 99 }, (_, index) => ({
    _id: `feed-${index}`,
    babySpaceId: "baby-1",
    type: "bottleFeed",
    startTime: `2026-07-30T${String(index % 24).padStart(2, "0")}:00:00.000Z`,
    amountMl: 90,
    deletedAt: null
  }));
  const records = [defaultRecords()[0], ...filler, defaultRecords()[1]];
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(records),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "baby-1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastSleep._id, "sleep-today-1251");
});

test("summary exposes an ongoing sleep as the latest sleep without changing last completed sleep", async () => {
  const records = defaultRecords();
  records[1] = { ...records[1], endTime: null, durationMinutes: 0 };
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(records),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "baby-1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastSleep._id, "sleep-three-days-ago");
  assert.equal(result.data.currentState.sleepingRecord._id, "sleep-today-1251");
  assert.equal(result.data.currentState.latestSleep._id, "sleep-today-1251");
});

test("summary ignores future and invalid records until their effective time", async () => {
  const records = [
    {
      _id: "sleep-past",
      babySpaceId: "baby-1",
      type: "sleep",
      startTime: "2026-08-02T05:00:00.000Z",
      endTime: "2026-08-02T06:00:00.000Z",
      durationMinutes: 60,
      deletedAt: null
    },
    {
      _id: "sleep-invalid",
      babySpaceId: "baby-1",
      type: "sleep",
      startTime: "2032-07-29T12:10:00.000Z",
      endTime: "2026-07-29T13:48:03.155Z",
      durationMinutes: 1,
      deletedAt: null
    },
    {
      _id: "bottle-future",
      babySpaceId: "baby-1",
      type: "bottleFeed",
      startTime: "2026-08-02T09:00:00.000Z",
      amountMl: 120,
      deletedAt: null
    }
  ];
  const summary = require("../src/cloudfunctions/summary/handler");
  const beforeMain = summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(records),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02",
    now: () => "2026-08-02T08:00:00.000Z"
  });
  const afterMain = summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(records),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02",
    now: () => "2026-08-02T09:00:00.000Z"
  });

  const before = await beforeMain({ action: "getHome", input: { babySpaceId: "baby-1" } });
  const after = await afterMain({ action: "getHome", input: { babySpaceId: "baby-1" } });

  assert.equal(before.ok, true);
  assert.equal(before.data.currentState.latestSleep._id, "sleep-past");
  assert.equal(before.data.currentState.lastBottleFeed, null);
  assert.equal(before.data.todaySummary.feedCount, 0);
  assert.equal(before.data.recentRecords.some((record) => record._id === "sleep-invalid"), false);
  assert.equal(after.data.currentState.lastBottleFeed._id, "bottle-future");
  assert.equal(after.data.todaySummary.feedCount, 1);
});

test("summary waits for a future interval end before exposing it", async () => {
  const records = [{
    _id: "sleep-future-end",
    babySpaceId: "baby-1",
    type: "sleep",
    startTime: "2026-08-02T07:00:00.000Z",
    endTime: "2026-08-02T09:00:00.000Z",
    durationMinutes: 120,
    deletedAt: null
  }];
  const summary = require("../src/cloudfunctions/summary/handler");
  const runAt = async (now) => summary.createMain({
    db: createDbWithBrokenOptimizedRecordQuery(records),
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-02",
    now: () => now
  })({ action: "getHome", input: { babySpaceId: "baby-1" } });

  const before = await runAt("2026-08-02T08:00:00.000Z");
  const after = await runAt("2026-08-02T09:00:00.000Z");

  assert.equal(before.data.currentState.lastSleep, null);
  assert.equal(before.data.todaySummary.sleepCount, 0);
  assert.equal(after.data.currentState.lastSleep._id, "sleep-future-end");
  assert.equal(after.data.todaySummary.sleepCount, 1);
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const record = require("../src/cloudfunctions/record/handler");

function matches(item, where) {
  return Object.entries(where || {}).every(([key, expected]) => {
    if (expected && expected.__op === "in") return expected.values.includes(item[key]);
    return item[key] === expected;
  });
}

function createDb(seed, reads = []) {
  const data = Object.fromEntries(Object.entries(seed).map(([key, values]) => [key, [...values]]));
  function query(collectionName, state = {}) {
    return {
      where(where) { return query(collectionName, { ...state, where }); },
      orderBy(field, direction) { return query(collectionName, { ...state, order: [field, direction] }); },
      skip(offset) { return query(collectionName, { ...state, offset }); },
      limit(limit) { return query(collectionName, { ...state, limit }); },
      async get() {
        reads.push(collectionName);
        let rows = (data[collectionName] || []).filter((item) => matches(item, state.where));
        if (state.order) {
          const [field, direction] = state.order;
          rows.sort((left, right) => String(left[field] || "").localeCompare(String(right[field] || "")) * (direction === "desc" ? -1 : 1));
        }
        const offset = state.offset || 0;
        rows = rows.slice(offset, state.limit === undefined ? undefined : offset + state.limit);
        return { data: rows };
      }
    };
  }
  return {
    command: { in: (values) => ({ __op: "in", values }) },
    collection: (name) => query(name)
  };
}

function seedRecords(count = 105) {
  return Array.from({ length: count }, (_, index) => ({
    _id: `growth-${index}`,
    babySpaceId: "baby-1",
    type: index % 3 === 0 ? "weight" : index % 3 === 1 ? "height" : "headCircumference",
    startTime: new Date(Date.UTC(2026, 0, 1 + index)).toISOString(),
    weightKg: 3 + index / 10,
    heightCm: 50 + index / 10,
    headCircumferenceCm: 34 + index / 20,
    deletedAt: null,
    note: "must not leak"
  }));
}

function makeMain(records, memberStatus = "active", reads = []) {
  const db = createDb({
    users: [{ _id: "user-1", openid: "openid-1" }],
    members: [{ _id: "member-1", userId: "user-1", babySpaceId: "baby-1", status: memberStatus }],
    records
  }, reads);
  return record.createMain({ db, getWXContext: () => ({ OPENID: "openid-1" }) });
}

test("listGrowth checks active membership before reading records", async () => {
  const reads = [];
  const main = makeMain(seedRecords(2), "removed", reads);
  const result = await main({ action: "listGrowth", input: { babySpaceId: "baby-1" } });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
  assert.equal(reads.includes("records"), false);
});

test("listGrowth returns all paged growth records, ascending, excluding deleted and unrelated fields", async () => {
  const records = [
    ...seedRecords().reverse(),
    { _id: "deleted", babySpaceId: "baby-1", type: "weight", startTime: "2027-01-01T00:00:00.000Z", weightKg: 12, deletedAt: "2027-01-02T00:00:00.000Z" },
    { _id: "feed", babySpaceId: "baby-1", type: "bottleFeed", startTime: "2026-01-01T00:00:00.000Z", amountMl: 90, deletedAt: null }
  ];
  const main = makeMain(records);
  const result = await main({ action: "listGrowth", input: { babySpaceId: "baby-1" } });
  assert.equal(result.ok, true);
  assert.equal(result.data.records.length, 105);
  assert.deepEqual(new Set(result.data.records.map((item) => item.type)), new Set(["weight", "height", "headCircumference"]));
  assert.equal(result.data.records[0].id, "growth-0");
  assert.equal(result.data.records.at(-1).id, "growth-104");
  assert.equal("note" in result.data.records[0], false);
});

test("growth service uses a dedicated cache and all record writes invalidate it", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../src/miniprogram/services/recordService.ts"), "utf8");
  assert.match(source, /records:listGrowth:\$\{babySpaceId\}/);
  assert.match(source, /callCloudFunction<ListGrowthResult>\("record", "listGrowth"/);
  assert.match(source, /function invalidateRecordsCache[\s\S]*invalidateCacheByPrefix\(`records:listGrowth:\$\{babySpaceId\}`\)/);
  assert.match(source, /createRecord[\s\S]*invalidateRecordsCache\(input\.babySpaceId\)/);
  assert.match(source, /updateRecord[\s\S]*invalidateRecordsCache\(babySpaceId\)/);
  assert.match(source, /deleteRecord[\s\S]*invalidateRecordsCache\(babySpaceId\)/);
});

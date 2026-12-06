const assert = require("node:assert/strict");
const test = require("node:test");
const record = require("../src/cloudfunctions/record/handler");
const summary = require("../src/cloudfunctions/summary/handler");

function createDb() {
  const data = {
    users: [{ _id: "u1", openid: "openid-1" }],
    babySpaces: [{ _id: "bs1", babyName: "安安", birthday: "2026-01-01", gender: "unknown", deletedAt: null }],
    members: [{ _id: "m1", userId: "u1", babySpaceId: "bs1", status: "active", role: "admin" }],
    records: []
  };
  let id = 0;
  const matches = (item, where) => Object.entries(where || {}).every(([key, value]) => item[key] === value);
  const query = (name, where = {}, limitValue = Infinity) => ({
    where(next) { return query(name, next, limitValue); },
    limit(next) { return query(name, where, next); },
    orderBy() { return query(name, where, limitValue); },
    skip() { return query(name, where, limitValue); },
    async get() { return { data: data[name].filter((item) => matches(item, where)).slice(0, limitValue) }; },
    async add({ data: item }) { id += 1; data.records.push({ _id: `r${id}`, ...item }); return { _id: `r${id}` }; },
    async update({ data: patch }) { data[name] = data[name].map((item) => matches(item, where) ? { ...item, ...patch } : item); return { stats: {} }; }
  });
  return { data, collection(name) { return query(name); } };
}

function main(db) {
  return record.createMain({ db, getWXContext: () => ({ OPENID: "openid-1" }), now: () => "2026-08-22T08:00:00.000Z" });
}

test("supplement create accepts six enum values and formats the record", async () => {
  const labels = { ad: "AD", d3: "D3", probiotic: "益生菌", dha: "DHA", iron: "铁剂", calcium: "钙" };
  for (const supplementType of Object.keys(labels)) {
    const db = createDb();
    const result = await main(db)({ action: "create", input: { babySpaceId: "bs1", type: "supplement", supplementType } });
    assert.equal(result.ok, true, supplementType);
    assert.equal(result.data.record.type, "supplement");
    assert.equal(result.data.record.supplementType, supplementType);
    assert.equal(result.data.record.endTime, null);
    assert.equal(result.data.record.typeLabel, "补剂");
    assert.equal(result.data.record.detailLabel, labels[supplementType]);
  }
});

test("supplement rejects missing and unknown types", async () => {
  for (const supplementType of [undefined, "unknown"]) {
    const result = await main(createDb())({ action: "create", input: { babySpaceId: "bs1", type: "supplement", supplementType } });
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "INVALID_SUPPLEMENT_TYPE");
  }
});

test("supplement list, update and delete keep independent type", async () => {
  const db = createDb();
  const run = main(db);
  const created = await run({ action: "create", input: { babySpaceId: "bs1", type: "supplement", supplementType: "d3" } });
  const id = created.data.record.id;
  const listed = await run({ action: "listByDate", input: { babySpaceId: "bs1", date: "2026-08-22" } });
  assert.equal(listed.data.records[0].detailLabel, "D3");
  const updated = await run({ action: "update", input: { babySpaceId: "bs1", recordId: id, patch: { supplementType: "calcium", note: "晚餐后" } } });
  assert.equal(updated.data.record.type, "supplement");
  assert.equal(updated.data.record.supplementType, "calcium");
  assert.equal(updated.data.record.endTime, null);
  const relisted = await run({ action: "listByDate", input: { babySpaceId: "bs1", date: "2026-08-22" } });
  assert.equal(relisted.data.records[0].detailLabel, "钙");
  const deleted = await run({ action: "delete", input: { babySpaceId: "bs1", recordId: id } });
  assert.equal(deleted.data.record.type, "supplement");
  assert.equal(deleted.data.record.supplementType, "calcium");
});

test("summary formats supplement without changing care statistics", async () => {
  const db = createDb();
  const run = main(db);
  await run({ action: "create", input: { babySpaceId: "bs1", type: "supplement", supplementType: "calcium" } });
  const result = await summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-22",
    now: () => "2026-08-22T08:00:00.000Z"
  })({ action: "getHome", input: { babySpaceId: "bs1", date: "2026-08-22" } });
  assert.equal(result.ok, true);
  assert.equal(result.data.recentRecords[0].typeLabel, "补剂");
  assert.equal(result.data.recentRecords[0].detailLabel, "钙");
  assert.deepEqual(result.data.todayCareSummary, {
    breastFeedCount: 0,
    breastFeedMinutes: 0,
    bottleFeedCount: 0,
    bottleAmountMl: 0,
    sleepCount: 0,
    sleepMinutes: 0,
    peeCount: 0,
    poopCount: 0
  });
});

test("record and summary format the legacy other type as 简记", async () => {
  const db = createDb();
  const run = main(db);
  const created = await run({ action: "create", input: { babySpaceId: "bs1", type: "other", note: "今天第一次翻身" } });
  assert.equal(created.ok, true);
  assert.equal(created.data.record.type, "other");
  assert.equal(created.data.record.typeLabel, "简记");

  const result = await summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid-1" }),
    today: () => "2026-08-22",
    now: () => "2026-08-22T08:00:00.000Z"
  })({ action: "getHome", input: { babySpaceId: "bs1", date: "2026-08-22" } });
  assert.equal(result.data.recentRecords[0].type, "other");
  assert.equal(result.data.recentRecords[0].typeLabel, "简记");
});

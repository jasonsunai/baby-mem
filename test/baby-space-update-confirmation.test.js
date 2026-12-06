const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { createMain } = require("../src/cloudfunctions/babySpace/handler");

function matches(row, where) {
  return Object.entries(where || {}).every(([key, value]) => row[key] === value);
}

function createDb(seed, options = {}) {
  const data = Object.fromEntries(Object.entries(seed).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
  const reads = [];
  function query(collectionName, state = {}) {
    return {
      where(where) { return query(collectionName, { ...state, where }); },
      limit(limit) { return query(collectionName, { ...state, limit }); },
      async get() {
        reads.push({ collectionName, where: state.where || {} });
        let rows = (data[collectionName] || []).filter((row) => matches(row, state.where));
        if (state.limit !== undefined) rows = rows.slice(0, state.limit);
        return { data: rows.map((row) => ({ ...row })) };
      },
      async update({ data: patch }) {
        const rows = (data[collectionName] || []).filter((row) => matches(row, state.where));
        if (options.updateResult) return options.updateResult(rows, patch);
        for (const row of rows) {
          for (const [key, value] of Object.entries(patch)) {
            if (options.ignoreField === key) continue;
            row[key] = value;
          }
        }
        return { stats: { updated: rows.length } };
      }
    };
  }
  return {
    db: { collection: (name) => query(name) },
    data,
    reads
  };
}

function makeMain(db, now = () => "2026-08-24T10:00:00.000Z") {
  return createMain({
    db,
    getWXContext: () => ({ OPENID: "openid-1" }),
    now
  });
}

function seedBaby() {
  return {
    users: [{ _id: "user-1", openid: "openid-1" }],
    members: [{ _id: "member-1", userId: "user-1", babySpaceId: "baby-1", role: "admin", status: "active" }],
    babySpaces: [{
      _id: "baby-1",
      babyName: "安安",
      birthday: "2024-01-01",
      gender: "female",
      gestationalAgeDays: 224,
      avatarFileId: "",
      deletedAt: null
    }]
  };
}

async function update(main, patch = { gestationalAgeDays: 227 }) {
  return main({ action: "update", input: { babySpaceId: "baby-1", patch } });
}

function loadBabySpaceService(cloudResult) {
  const servicePath = path.resolve(__dirname, "../src/miniprogram/services/babySpaceService.ts");
  const originalLoad = Module._load;
  const invalidations = [];
  const session = { babySpaces: [{ id: "baby-1", name: "安安", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224, avatarFileId: "", memberRole: "admin", memberRelation: "mother", joinedAt: null }] };
  const app = { globalData: { session } };
  global.getApp = () => app;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== servicePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "./cloud") return { callCloudFunction: async () => cloudResult };
    if (request === "./dataCache") return {
      entries: {},
      getCached: () => Promise.resolve({}),
      getCachedEntry: () => null,
      invalidateCacheByPrefix: (prefix) => invalidations.push(prefix)
    };
    if (request === "./logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    if (request === "./legalConsent") return { createLegalConsentPayload: () => ({}) };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(servicePath)];
    return { service: require(servicePath), invalidations, app };
  } finally {
    Module._load = originalLoad;
  }
}

test("babySpace update returns the write-after-read database result", async () => {
  const fixture = createDb(seedBaby());
  const result = await update(makeMain(fixture.db), { gestationalAgeDays: 227, babyName: "安安2" });

  assert.equal(result.ok, true);
  assert.equal(result.data.babySpace.id, "baby-1");
  assert.equal(result.data.babySpace.gestationalAgeDays, 227);
  assert.equal(result.data.babySpace.babyName, "安安2");
  assert.equal(fixture.data.babySpaces[0].gestationalAgeDays, 227);
  assert.equal(fixture.reads.filter(({ collectionName }) => collectionName === "babySpaces").length, 2);
});

test("babySpace update rejects a zero update count and missing target distinctly", async () => {
  const notApplied = createDb(seedBaby(), { updateResult: () => ({ stats: { updated: 0 } }) });
  const notAppliedResult = await update(makeMain(notApplied.db));
  assert.equal(notAppliedResult.ok, false);
  assert.equal(notAppliedResult.error.code, "BABY_SPACE_UPDATE_NOT_APPLIED");

  const missing = createDb({ ...seedBaby(), babySpaces: [] }, { updateResult: () => ({ stats: { updated: 0 } }) });
  const missingResult = await update(makeMain(missing.db));
  assert.equal(missingResult.ok, false);
  assert.equal(missingResult.error.code, "BABY_SPACE_NOT_FOUND");
});

test("babySpace update rejects a write-after-read field mismatch", async () => {
  const fixture = createDb(seedBaby(), { ignoreField: "gestationalAgeDays" });
  const result = await update(makeMain(fixture.db));

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "BABY_SPACE_UPDATE_NOT_PERSISTED");
});

test("repeating the same gestational age is idempotent for gestational audit fields", async () => {
  let nowIndex = 0;
  const fixture = createDb(seedBaby());
  const main = makeMain(fixture.db, () => ["2026-08-24T10:00:00.000Z", "2026-08-24T11:00:00.000Z"][nowIndex++]);

  await update(main, { gestationalAgeDays: 227 });
  const firstAudit = {
    updatedAt: fixture.data.babySpaces[0].gestationalAgeUpdatedAt,
    updatedBy: fixture.data.babySpaces[0].gestationalAgeUpdatedBy
  };
  await update(main, { gestationalAgeDays: 227 });

  assert.deepEqual({
    updatedAt: fixture.data.babySpaces[0].gestationalAgeUpdatedAt,
    updatedBy: fixture.data.babySpaces[0].gestationalAgeUpdatedBy
  }, firstAudit);
});

test("client service patches session and invalidates caches only after confirmed response", async () => {
  const patch = { babyName: "安安2", gestationalAgeDays: 227 };
  const success = loadBabySpaceService({ babySpace: { id: "baby-1", babyName: "安安2", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 227, avatarFileId: "" } });
  await success.service.updateBabySpace("baby-1", patch);
  assert.equal(success.app.globalData.session.babySpaces[0].name, "安安2");
  assert.equal(success.app.globalData.session.babySpaces[0].gestationalAgeDays, 227);
  assert.ok(success.invalidations.includes("babySpace:list"));

  const mismatch = loadBabySpaceService({ babySpace: { id: "baby-1", babyName: "安安2", birthday: "2024-01-01", gender: "female", gestationalAgeDays: 224, avatarFileId: "" } });
  await assert.rejects(
    mismatch.service.updateBabySpace("baby-1", patch),
    (error) => error.code === "BABY_SPACE_UPDATE_UNCONFIRMED"
  );
  assert.equal(mismatch.app.globalData.session.babySpaces[0].name, "安安");
  assert.equal(mismatch.invalidations.length, 0);
});

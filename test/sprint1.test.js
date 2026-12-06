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
    const api = {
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

    return api;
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

test("auth.bootstrap creates user on first visit and returns stable session", async () => {
  const db = createFakeDb();
  const auth = require("../src/cloudfunctions/auth/handler");
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1", UNIONID: "union_1" }),
    now: () => "2026-06-26T00:00:00.000Z"
  });

  const result = await main({ action: "bootstrap" });

  assert.equal(result.ok, true);
  assert.equal(result.data.userId, "u_1");
  assert.equal(result.data.openid, "openid_1");
  assert.equal(result.data.unionid, "union_1");
  assert.equal(result.data.defaultBabySpaceId, null);
  assert.equal(db.data.users.length, 1);
  assert.equal(db.data.users[0].openid, "openid_1");
});

test("auth.bootstrap returns default active baby space when present", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_existing", openid: "openid_1", unionid: "" }],
    members: [{ _id: "m_1", userId: "u_existing", babySpaceId: "bs_1", status: "active" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", gender: "female", gestationalAgeDays: 224, avatarFileId: "", deletedAt: null }]
  });
  const auth = require("../src/cloudfunctions/auth/handler");
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" })
  });

  const result = await main({ action: "bootstrap" });

  assert.equal(result.ok, true);
  assert.equal(result.data.userId, "u_existing");
  assert.equal(result.data.defaultBabySpaceId, "bs_1");
  assert.equal(result.data.babySpaces[0].gestationalAgeDays, 224);
  assert.equal(db.data.users.length, 1);
});


test("auth.bootstrap returns user profile even when babySpace avatar temp URL resolution fails", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_existing", openid: "openid_1", unionid: "", nickname: "mom", avatarUrl: "cloud://user-avatar" }],
    members: [{ _id: "m_1", userId: "u_existing", babySpaceId: "bs_1", status: "active", role: "admin", relation: "mother" }],
    babySpaces: [{ _id: "bs_1", babyName: "baby", birthday: "2026-01-01", gender: "male", avatarFileId: "cloud://baby-avatar", createdBy: "u_existing", deletedAt: null }]
  });
  const auth = require("../src/cloudfunctions/auth/handler");
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    getTempFileUrls: async () => { throw new Error("TEMP_URL_FAILED"); }
  });

  const result = await main({ action: "bootstrap" });

  assert.equal(result.ok, true);
  assert.equal(result.data.userId, "u_existing");
  assert.equal(result.data.nickname, "mom");
  assert.equal(result.data.avatarUrl, "cloud://user-avatar");
  assert.equal(result.data.defaultBabySpaceId, "bs_1");
  assert.deepEqual(result.data.babySpaces, []);
});

test("auth.updateProfile stores WeChat nickname and avatar for member display", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_existing", openid: "openid_1", unionid: "", nickname: "", avatarUrl: "" }],
    members: [{ _id: "m_existing", userId: "u_existing", babySpaceId: "bs_1", displayName: "", avatarUrl: "" }]
  });
  const auth = require("../src/cloudfunctions/auth/handler");
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-06-26T09:00:00.000Z"
  });

  const result = await main({
    action: "updateProfile",
    input: { nickname: "妈妈", avatarUrl: "cloud://member-avatar" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.user.nickname, "妈妈");
  assert.equal(result.data.user.avatarUrl, "cloud://member-avatar");
  assert.equal(db.data.users[0].nickname, "妈妈");
  assert.equal(db.data.users[0].avatarUrl, "cloud://member-avatar");
  assert.equal(db.data.members[0].displayName, "妈妈");
  assert.equal(db.data.members[0].avatarUrl, "cloud://member-avatar");
});

test("auth.updateProfile preserves profile fields that were not submitted", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_existing", openid: "openid_1", unionid: "", nickname: "爸爸", avatarUrl: "cloud://old-avatar" }],
    members: [{ _id: "m_existing", userId: "u_existing", babySpaceId: "bs_1", displayName: "爸爸", avatarUrl: "cloud://old-avatar" }]
  });
  const auth = require("../src/cloudfunctions/auth/handler");
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-06-26T09:00:00.000Z"
  });

  const nicknameOnly = await main({
    action: "updateProfile",
    input: { nickname: "妈妈" }
  });

  assert.equal(nicknameOnly.ok, true);
  assert.equal(nicknameOnly.data.user.nickname, "妈妈");
  assert.equal(nicknameOnly.data.user.avatarUrl, "cloud://old-avatar");
  assert.equal(db.data.users[0].nickname, "妈妈");
  assert.equal(db.data.users[0].avatarUrl, "cloud://old-avatar");
  assert.equal(db.data.members[0].displayName, "妈妈");
  assert.equal(db.data.members[0].avatarUrl, "cloud://old-avatar");

  const avatarOnly = await main({
    action: "updateProfile",
    input: { avatarUrl: "cloud://new-avatar" }
  });

  assert.equal(avatarOnly.ok, true);
  assert.equal(avatarOnly.data.user.nickname, "妈妈");
  assert.equal(avatarOnly.data.user.avatarUrl, "cloud://new-avatar");
  assert.equal(db.data.users[0].nickname, "妈妈");
  assert.equal(db.data.users[0].avatarUrl, "cloud://new-avatar");
  assert.equal(db.data.members[0].displayName, "妈妈");
  assert.equal(db.data.members[0].avatarUrl, "cloud://new-avatar");
});

test("babySpace.create stores baby profile and makes creator active admin", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "", nickname: "妈妈" }]
  });
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  const main = babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-06-26T08:00:00.000Z"
  });

  const result = await main({
    action: "create",
    input: {
      babyName: "安安",
      birthday: "2026-06-01",
      gender: "female",
      gestationalAgeDays: 280,
      creatorRelation: "mother",
      avatarFileId: "cloud://avatar",
      legalConsent: { accepted: true }
    }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.babySpace.id, "bs_1");
  assert.equal(result.data.babySpace.babyName, "安安");
  assert.equal(result.data.babySpace.gestationalAgeDays, 280);
  assert.equal(result.data.member.role, "admin");
  assert.equal(result.data.member.status, "active");
  assert.equal(result.data.member.relation, "mother");
  assert.equal(db.data.babySpaces[0].createdBy, "u_1");
  assert.equal(db.data.babySpaces[0].creatorRelation, undefined);
  assert.equal(db.data.members[0].babySpaceId, "bs_1");
  assert.equal(db.data.members[0].relation, "mother");
});

test("babySpace.create validates gestational age to whole days from 28+0 through 42+6", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "", nickname: "妈妈" }]
  });
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  const main = babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-06-26T08:00:00.000Z"
  });
  const input = {
    babyName: "安安",
    birthday: "2026-06-01",
    gender: "female",
    creatorRelation: "mother",
    legalConsent: { accepted: true }
  };

  assert.equal((await main({ action: "create", input })).error.code, "GESTATIONAL_AGE_REQUIRED");
  assert.equal((await main({ action: "create", input: { ...input, gestationalAgeDays: 195 } })).error.code, "INVALID_GESTATIONAL_AGE");
  assert.equal((await main({ action: "create", input: { ...input, gestationalAgeDays: 301 } })).error.code, "INVALID_GESTATIONAL_AGE");
  assert.equal((await main({ action: "create", input: { ...input, gestationalAgeDays: 224.5 } })).error.code, "INVALID_GESTATIONAL_AGE");
  for (const gestationalAgeDays of [196, 258, 259, 300]) {
    const result = await main({ action: "create", input: { ...input, gestationalAgeDays, isPreterm: gestationalAgeDays >= 259 } });
    assert.equal(result.ok, true);
  }
  assert.deepEqual(db.data.babySpaces.map((space) => space.gestationalAgeDays), [196, 258, 259, 300]);
});

test("babySpace.list returns active baby spaces for current user", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "", nickname: "爸爸" }],
    babySpaces: [
      { _id: "bs_1", babyName: "安安", birthday: "2026-06-01", gender: "female", gestationalAgeDays: 224, avatarFileId: "", deletedAt: null },
      { _id: "bs_2", babyName: "乐乐", birthday: "2025-12-01", gender: "male", avatarFileId: "", deletedAt: null },
      { _id: "bs_deleted", babyName: "已删除", birthday: "2025-01-01", gender: "unknown", avatarFileId: "", deletedAt: "2026-06-26T00:00:00.000Z" }
    ],
    members: [
      { _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin", relation: "father" },
      { _id: "m_2", userId: "u_1", babySpaceId: "bs_2", status: "active", role: "member", relation: "father" },
      { _id: "m_3", userId: "u_1", babySpaceId: "bs_deleted", status: "active", role: "member", relation: "father" },
      { _id: "m_4", userId: "u_1", babySpaceId: "bs_pending", status: "pending", role: "member", relation: "father" }
    ]
  });
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  const main = babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" })
  });

  const result = await main({ action: "list" });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.babySpaces.map((space) => space.id), ["bs_1", "bs_2"]);
  assert.equal(result.data.babySpaces[0].name, "安安");
  assert.equal(result.data.babySpaces[0].gestationalAgeDays, 224);
  assert.equal(result.data.babySpaces[1].gestationalAgeDays, null);
  assert.equal(Object.hasOwn(db.data.babySpaces[1], "gestationalAgeDays"), false);
  assert.equal(result.data.babySpaces[0].memberRelation, "father");
});

test("babySpace.list resolves baby avatar file ids on the server for display", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "", nickname: "爸爸" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", gender: "female", avatarFileId: "cloud://baby-avatar", deletedAt: null }],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin", relation: "father" }]
  });
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  let requestedFileIds = [];
  const main = babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return { "cloud://baby-avatar": "https://temp.example/baby-avatar.jpg" };
    }
  });

  const result = await main({ action: "list" });

  assert.equal(result.ok, true);
  assert.deepEqual(requestedFileIds, ["cloud://baby-avatar"]);
  assert.equal(result.data.babySpaces[0].avatarFileId, "cloud://baby-avatar");
  assert.equal(result.data.babySpaces[0].avatarUrl, "https://temp.example/baby-avatar.jpg");
});

test("summary.getHome returns baby, empty current state, summary, and recent records", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "" }],
    babySpaces: [
      {
        _id: "bs_1",
        babyName: "安安",
        birthday: "2026-06-01",
        gender: "female",
        gestationalAgeDays: 224,
        avatarFileId: "",
        deletedAt: null
      }
    ],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin" }]
  });
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.baby, {
    id: "bs_1",
    name: "安安",
    birthday: "2026-06-01",
    gender: "female",
    gestationalAgeDays: 224,
    avatarFileId: "",
    avatarUrl: "",
    dayAge: 26
  });
  assert.deepEqual(result.data.currentState, {
    awakeState: "awake",
    sleepingRecordId: null,
    sleepingRecord: null,
    lastFeed: null,
    lastBreastFeed: null,
    lastBottleFeed: null,
    latestSleep: null,
    lastSleep: null,
    lastPee: null,
    lastPoop: null,
    lastWeight: null,
    lastHeight: null,
    lastHeadCircumference: null
  });
  assert.deepEqual(result.data.todaySummary, {
    feedAmountMl: 0,
    feedCount: 0,
    sleepMinutes: 0,
    sleepCount: 0,
    peeCount: 0,
    poopCount: 0
  });
  assert.deepEqual(result.data.recentRecords, []);
});

test("summary.getHome rejects non-active member", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", unionid: "" }],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", deletedAt: null }],
    members: [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "pending", role: "member" }]
  });
  const summary = require("../src/cloudfunctions/summary/handler");
  const main = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    today: () => "2026-06-26"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("Sprint 1 frontend skeleton contains baby summary and onboarding form", () => {
  const recordsWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");
  const recordsTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.ts"), "utf8");
  const onboardingWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/onboarding/index.wxml"), "utf8");
  const onboardingTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/onboarding/index.ts"), "utf8");

  assert.match(recordsTs, /getHome/);
  assert.match(recordsTs, /goMine/);
  assert.match(recordsWxml, /home\.baby\.name/);
  assert.match(recordsWxml, /homeHeader\.monthAgeText/);
  assert.match(recordsWxml, /暂无记录/);
  assert.match(recordsWxml, /去创建或加入/);
  assert.match(onboardingWxml, /宝宝昵称/);
  assert.match(onboardingWxml, /生日/);
  assert.match(onboardingWxml, /van-datetime-picker/);
  assert.match(onboardingWxml, /请选择宝宝生日/);
  assert.match(onboardingWxml, /性别/);
  assert.match(onboardingWxml, /创建人身份/);
  assert.match(onboardingTs, /"爸爸"/);
  assert.match(onboardingTs, /"妈妈"/);
  assert.match(onboardingTs, /"爷爷"/);
  assert.match(onboardingTs, /"奶奶"/);
  assert.match(onboardingTs, /"姥姥"/);
  assert.match(onboardingTs, /"姥爷"/);
  assert.match(onboardingTs, /"姨姨"/);
  assert.doesNotMatch(onboardingWxml, /头像文件 ID/);
  assert.match(onboardingTs, /createBabySpace/);
  assert.match(onboardingTs, /onBirthdayChange/);
  assert.match(onboardingTs, /creatorRelation: "father"/);
  assert.match(onboardingTs, /onCreatorRelationChange/);
  assert.match(onboardingTs, /creatorRelation: data\.creatorRelation/);
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

function createFakeDb(initialData = {}, options = {}) {
  const data = {
    users: [],
    babySpaces: [],
    members: [],
    records: [],
    invites: [],
    auditLogs: [],
    ...initialData
  };
  const counters = {};

  function nextId(name) {
    counters[name] = (counters[name] || 0) + 1;
    const prefix = { users: "u", babySpaces: "bs", members: "m", records: "r", invites: "inv" }[name] || name;
    return `${prefix}_${counters[name]}`;
  }

  function matches(record, query) {
    return Object.entries(query).every(([key, value]) => {
      if (value && value.__op === "in") {
        return value.values.includes(record[key]);
      }
      return record[key] === value;
    });
  }

  function query(collectionName, whereClause = {}, limitValue = Infinity) {
    return {
      where(nextWhere) {
        return query(collectionName, nextWhere, limitValue);
      },
      limit(nextLimit) {
        return query(collectionName, whereClause, nextLimit);
      },
      orderBy() {
        return this;
      },
      async get() {
        if (options.throwOnGet && options.throwOnGet(collectionName, whereClause)) {
          throw new Error(options.throwOnGet(collectionName, whereClause));
        }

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
    command: {
      in(values) {
        return { __op: "in", values };
      }
    },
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
    users: [
      { _id: "u_admin", openid: "openid_admin", nickname: "妈妈", avatarUrl: "" },
      { _id: "u_member", openid: "openid_member", nickname: "爸爸", avatarUrl: "" },
      { _id: "u_removed", openid: "openid_removed", nickname: "爷爷", avatarUrl: "" },
      { _id: "u_rejected", openid: "openid_rejected", nickname: "奶奶", avatarUrl: "" }
    ],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", createdBy: "u_admin", deletedAt: null }],
    members: [
      { _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active", displayName: "妈妈" },
      { _id: "m_member", babySpaceId: "bs_1", userId: "u_member", role: "member", status: "active", displayName: "爸爸" },
      { _id: "m_removed", babySpaceId: "bs_1", userId: "u_removed", role: "member", status: "removed", displayName: "爷爷" },
      { _id: "m_rejected", babySpaceId: "bs_1", userId: "u_rejected", role: "member", status: "rejected", displayName: "奶奶" }
    ],
    records: [{ _id: "r_1", babySpaceId: "bs_1", type: "bottleFeed", amountMl: 90, startTime: "2026-06-26T08:00:00.000Z", createdBy: "u_admin", deletedAt: null }]
  };
}

function legalConsent() {
  return { accepted: true };
}

test("member.list returns only active members", async () => {
  const member = require("../src/cloudfunctions/member/handler");
  const db = createFakeDb({
    ...baseData(),
    members: [
      ...baseData().members,
      { _id: "m_pending", babySpaceId: "bs_1", userId: "u_pending", role: "member", status: "pending", displayName: "姥姥" }
    ]
  });
  const main = member.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_admin" })
  });

  const result = await main({ action: "list", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.members.map((item) => item.status), ["active", "active"]);
});

test("member.overview returns active members and pending join requests in one call", async () => {
  const member = require("../src/cloudfunctions/member/handler");
  const db = createFakeDb({
    ...baseData(),
    members: [
      ...baseData().members,
      { _id: "m_pending", babySpaceId: "bs_1", userId: "u_pending", role: "member", status: "pending", displayName: "??", requestedAt: "2026-06-26T10:00:00.000Z" }
    ],
    users: [
      ...baseData().users,
      { _id: "u_pending", openid: "openid_pending", nickname: "??", avatarUrl: "" }
    ]
  });
  const main = member.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_admin" })
  });

  const result = await main({ action: "overview", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.members.map((item) => item.status), ["active", "active"]);
  assert.deepEqual(result.data.joinRequests.map((item) => item.status), ["pending"]);
});

test("member.overview hides join requests from non-admin members", async () => {
  const member = require("../src/cloudfunctions/member/handler");
  const db = createFakeDb({
    ...baseData(),
    members: [
      ...baseData().members,
      { _id: "m_pending", babySpaceId: "bs_1", userId: "u_pending", role: "member", status: "pending", displayName: "??", requestedAt: "2026-06-26T10:00:00.000Z" }
    ],
    users: [
      ...baseData().users,
      { _id: "u_pending", openid: "openid_pending", nickname: "??", avatarUrl: "" }
    ]
  });
  const main = member.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_member" })
  });

  const result = await main({ action: "overview", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.members.map((item) => item.status), ["active", "active"]);
  assert.equal(result.data.joinRequests.length, 0);
});

test("member.overview rejects non-active members", async () => {
  const member = require("../src/cloudfunctions/member/handler");
  const db = createFakeDb(baseData());
  const main = member.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_removed" })
  });

  const result = await main({ action: "overview", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("removed and rejected members can reapply through a valid invite", async () => {
  const invite = require("../src/cloudfunctions/invite/handler");
  const db = createFakeDb({
    ...baseData(),
    invites: [{
      _id: "inv_1",
      babySpaceId: "bs_1",
      tokenHash: invite.hashToken("plain_token"),
      createdBy: "u_admin",
      expiresAt: "2026-06-27T10:00:00.000Z",
      maxUses: 10,
      usedCount: 0,
      status: "active"
    }]
  });
  const removedMain = invite.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_removed" }),
    now: () => "2026-06-26T10:00:00.000Z"
  });
  const rejectedMain = invite.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_rejected" }),
    now: () => "2026-06-26T10:00:00.000Z"
  });

  const removed = await removedMain({ action: "accept", input: { token: "plain_token", relation: "grandpa", legalConsent: legalConsent() } });
  const rejected = await rejectedMain({ action: "accept", input: { token: "plain_token", relation: "grandma", legalConsent: legalConsent() } });

  assert.equal(removed.ok, true);
  assert.equal(removed.data.member.status, "pending");
  assert.equal(db.data.members.find((item) => item._id === "m_removed").status, "pending");
  assert.equal(rejected.ok, true);
  assert.equal(rejected.data.member.status, "pending");
});

test("summary.getHome verifies active membership before reading baby records", async () => {
  const summary = require("../src/cloudfunctions/summary/handler");
  const db = createFakeDb(baseData(), {
    throwOnGet(collectionName) {
      return collectionName === "records" ? "RECORDS_READ_BEFORE_PERMISSION" : "";
    }
  });
  const main = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_removed" }),
    today: () => "2026-06-26"
  });

  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("record.listByDate verifies active membership before reading records", async () => {
  const record = require("../src/cloudfunctions/record/handler");
  const db = createFakeDb(baseData(), {
    throwOnGet(collectionName) {
      return collectionName === "records" ? "RECORDS_READ_BEFORE_PERMISSION" : "";
    }
  });
  const main = record.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_removed" })
  });

  const result = await main({ action: "listByDate", input: { babySpaceId: "bs_1", date: "2026-06-26" } });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("frontend centralizes current baby access checks and permission-denied cleanup", () => {
  const currentBabySpace = read("src/miniprogram/services/currentBabySpace.ts");
  const sessionBootstrap = read("src/miniprogram/services/sessionBootstrap.ts");
  const cloudTs = read("src/miniprogram/services/cloud.ts");
  const recordsTs = read("src/miniprogram/pages/records/index.ts");

  assert.match(currentBabySpace, /function resolveAccessibleBabySpace/);
  assert.match(currentBabySpace, /forceRefresh\?: boolean/);
  assert.match(currentBabySpace, /const shouldForceRefresh = Boolean\(options\.forceRefresh \|\| \(!preferredBabySpaceId && !globalBabySpaceId && !sessionDefaultBabySpaceId\)\)/);
  assert.match(currentBabySpace, /listBabySpaces\(\{ forceRefresh: shouldForceRefresh \}\)/);
  assert.match(currentBabySpace, /clearCurrentBabySpace/);
  assert.match(currentBabySpace, /isAccessDeniedError/);
  assert.match(currentBabySpace, /invalidateHomeCache\(\)/);
  assert.match(currentBabySpace, /invalidateRecordsCache\(\)/);
  assert.match(currentBabySpace, /invalidateMemberCache\(\)/);
  assert.match(currentBabySpace, /invalidateBabySpaceCache\(\)/);

  assert.match(sessionBootstrap, /resolveAccessibleBabySpace/);
  assert.doesNotMatch(sessionBootstrap, /preferredBabySpaceId\s*\|\|\s*session\.defaultBabySpaceId/);
  assert.match(cloudTs, /code: string/);
  assert.match(cloudTs, /error\.code = code/);

  assert.match(recordsTs, /resolveAccessibleBabySpace/);
  assert.match(recordsTs, /handleAccessDenied/);
  assert.match(recordsTs, /home:\s*null/);
  assert.match(recordsTs, /quickRecordVisible:\s*false/);
});

test("records page keeps no-space handling usable for new users", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const recordsWxss = read("src/miniprogram/pages/records/index.wxss");
  assert.match(recordsTs, /noBabySpace:\s*true/);
  assert.match(recordsTs, /noAccessibleBabyMessage\(\)/);
  assert.match(recordsTs, /confirmButtonText:\s*"去处理"/);
  assert.match(recordsTs, /this\.goMine\(\)/);
  assert.match(recordsWxml, /暂无可访问的宝宝空间/);
  assert.match(recordsWxml, /bindtap="goMine"/);
  assert.match(recordsWxss, /\.access-placeholder/);
});

test("invite page separates pending rejected and removed member states", () => {
  const inviteTs = read("src/miniprogram/pages/invite/index.ts");
  const inviteWxml = read("src/miniprogram/pages/invite/index.wxml");
  const inviteFn = read("src/cloudfunctions/invite/handler.js");

  assert.match(inviteTs, /memberStatus === "pending"/);
  assert.match(inviteTs, /memberStatus === "rejected"/);
  assert.match(inviteTs, /memberStatus === "removed"/);
  assert.match(inviteTs, /申请已被拒绝/);
  assert.match(inviteTs, /已被移除，可重新申请/);
  assert.match(inviteWxml, /canApply/);
  assert.doesNotMatch(inviteFn, /MEMBER_REMOVED/);
});

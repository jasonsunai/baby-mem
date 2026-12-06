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
    invites: [],
    ...initialData
  };
  const counters = {};

  function nextId(name) {
    counters[name] = (counters[name] || 0) + 1;
    const prefix = { invites: "inv", members: "m" }[name] || name;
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

function baseData(currentUser = { _id: "u_admin", openid: "openid_admin" }) {
  return {
    users: [
      { _id: "u_admin", openid: "openid_admin", nickname: "妈妈", avatarUrl: "https://avatar.example/mom.png" },
      { _id: "u_member", openid: "openid_member", nickname: "爸爸", avatarUrl: "https://avatar.example/dad.png" },
      { _id: "u_new", openid: "openid_new", nickname: "奶奶", avatarUrl: "https://avatar.example/grandma.png" }
    ],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", createdBy: "u_admin", deletedAt: null }],
    members: [
      { _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active", displayName: "妈妈" },
      { _id: "m_member", babySpaceId: "bs_1", userId: "u_member", role: "member", status: "active", displayName: "爸爸" }
    ],
    currentUser
  };
}

function inviteMain(db, openid, now = "2026-06-26T10:00:00.000Z") {
  const invite = require("../src/cloudfunctions/invite/handler");
  return invite.createMain({
    db,
    getWXContext: () => ({ OPENID: openid }),
    now: () => now,
    generateToken: () => "plain_token"
  });
}

function inviteMainWithDefaultToken(db, openid, now = "2026-06-26T10:00:00.000Z") {
  const invite = require("../src/cloudfunctions/invite/handler");
  return invite.createMain({
    db,
    getWXContext: () => ({ OPENID: openid }),
    now: () => now
  });
}

function memberMain(db, openid, now = "2026-06-26T10:00:00.000Z", extraDeps = {}) {
  const member = require("../src/cloudfunctions/member/handler");
  return member.createMain({
    db,
    getWXContext: () => ({ OPENID: openid }),
    now: () => now,
    ...extraDeps
  });
}

function legalConsent() {
  return { accepted: true };
}

test("invite.create only allows admin and stores token hash", async () => {
  const db = createFakeDb(baseData());
  const adminResult = await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });
  const memberResult = await inviteMain(db, "openid_member")({ action: "create", input: { babySpaceId: "bs_1" } });

  assert.equal(adminResult.ok, true);
  assert.equal(adminResult.data.invite.token, "plain_token");
  assert.equal(db.data.invites.length, 1);
  assert.notEqual(db.data.invites[0].tokenHash, "plain_token");
  assert.equal(db.data.invites[0].expiresAt, "2026-06-27T10:00:00.000Z");
  assert.equal(adminResult.data.invite.maxUses, 10);
  assert.equal(db.data.invites[0].maxUses, 10);
  assert.equal(memberResult.ok, false);
  assert.equal(memberResult.error.code, "ADMIN_REQUIRED");
});

test("invite.create default token is 16 characters for sharing", async () => {
  const db = createFakeDb(baseData());
  const result = await inviteMainWithDefaultToken(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.invite.token.length, 16);
});

test("invite.resolve returns minimal information for non-member", async () => {
  const db = createFakeDb(baseData());
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const result = await inviteMain(db, "openid_new")({ action: "resolve", input: { token: "plain_token" } });

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.invite, {
    valid: true,
    status: "active",
    babySpaceId: null,
    memberStatus: "none",
    inviterUserId: "u_admin",
    requiresApproval: true,
    profileRequired: false
  });
});

test("invite.resolve creates first-visit shared-link user and asks for profile", async () => {
  const db = createFakeDb(baseData());
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const result = await inviteMain(db, "openid_first_visit")({ action: "resolve", input: { token: "plain_token" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.invite.valid, true);
  assert.equal(result.data.invite.memberStatus, "none");
  assert.equal(result.data.invite.profileRequired, true);
  assert.equal(db.data.users.some((user) => user.openid === "openid_first_visit"), true);
});

test("invite.accept allows first-visit user to request before profile setup", async () => {
  const db = createFakeDb({
    ...baseData(),
    users: [
      { _id: "u_admin", openid: "openid_admin", nickname: "妈妈", avatarUrl: "https://avatar.example/mom.png" },
      { _id: "u_blank", openid: "openid_blank", nickname: "", avatarUrl: "" }
    ]
  });
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const resolveResult = await inviteMain(db, "openid_blank")({ action: "resolve", input: { token: "plain_token" } });
  const acceptResult = await inviteMain(db, "openid_blank")({ action: "accept", input: { token: "plain_token", legalConsent: legalConsent() } });

  assert.equal(resolveResult.ok, true);
  assert.equal(resolveResult.data.invite.profileRequired, true);
  assert.equal(acceptResult.ok, true);
  assert.equal(acceptResult.data.member.status, "pending");
  assert.equal(db.data.members.some((member) => member.userId === "u_blank" && member.status === "pending"), true);
});

test("invite.resolve returns babySpaceId for active member link reopen", async () => {
  const db = createFakeDb(baseData());
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const result = await inviteMain(db, "openid_member")({ action: "resolve", input: { token: "plain_token" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.invite.memberStatus, "active");
  assert.equal(result.data.invite.babySpaceId, "bs_1");
});

test("invite.accept creates pending member and pending cannot read summary", async () => {
  const db = createFakeDb(baseData());
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const acceptResult = await inviteMain(db, "openid_new")({ action: "accept", input: { token: "plain_token", legalConsent: legalConsent() } });
  const summary = require("../src/cloudfunctions/summary/handler");
  const summaryMain = summary.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_new" }),
    today: () => "2026-06-26"
  });
  const summaryResult = await summaryMain({ action: "getHome", input: { babySpaceId: "bs_1" } });

  assert.equal(acceptResult.ok, true);
  assert.equal(acceptResult.data.member.status, "pending");
  assert.equal(acceptResult.data.member.role, "member");
  assert.equal(summaryResult.ok, false);
  assert.equal(summaryResult.error.code, "PERMISSION_DENIED");
});

test("invite.accept pending member is visible to admin requests but not active member list", async () => {
  const db = createFakeDb(baseData());
  await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });

  const acceptResult = await inviteMain(db, "openid_new")({ action: "accept", input: { token: "plain_token", relation: "grandma", legalConsent: legalConsent() } });
  const adminMain = memberMain(db, "openid_admin");
  const requestsResult = await adminMain({ action: "listJoinRequests", input: { babySpaceId: "bs_1" } });
  const membersResult = await adminMain({ action: "list", input: { babySpaceId: "bs_1" } });

  assert.equal(acceptResult.ok, true);
  assert.equal(requestsResult.ok, true);
  assert.equal(membersResult.ok, true);
  assert.equal(requestsResult.data.members.length, 1);
  assert.equal(requestsResult.data.members[0].userId, "u_new");
  assert.equal(requestsResult.data.members[0].status, "pending");
  assert.equal(requestsResult.data.members[0].displayName, "奶奶");
  assert.equal(membersResult.data.members.some((member) => member.userId === "u_new" && member.status === "pending"), false);
});

test("member approval activates pending member and rejection keeps access denied", async () => {
  const db = createFakeDb({
    ...baseData(),
    members: [
      { _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active" },
      { _id: "m_pending", babySpaceId: "bs_1", userId: "u_new", role: "member", status: "pending" },
      { _id: "m_reject", babySpaceId: "bs_1", userId: "u_member", role: "member", status: "pending" }
    ]
  });
  const main = memberMain(db, "openid_admin");

  const approve = await main({ action: "approveJoinRequest", input: { babySpaceId: "bs_1", memberId: "m_pending" } });
  const reject = await main({ action: "rejectJoinRequest", input: { babySpaceId: "bs_1", memberId: "m_reject" } });

  assert.equal(approve.ok, true);
  assert.equal(approve.data.member.status, "active");
  assert.equal(approve.data.member.role, "member");
  assert.equal(reject.ok, true);
  assert.equal(reject.data.member.status, "rejected");
});

test("member.list backfills creator relation for legacy data", async () => {
  const db = createFakeDb(baseData());
  const result = await memberMain(db, "openid_admin")({
    action: "list",
    input: { babySpaceId: "bs_1" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.members.find((member) => member._id === "m_admin").relation, "father");
  assert.equal(result.data.members.find((member) => member._id === "m_member").displayName, "爸爸");
  assert.equal(result.data.members.find((member) => member._id === "m_member").avatarUrl, "https://avatar.example/dad.png");
});

test("member.list resolves cloud avatar file ids on the server for display", async () => {
  const data = baseData();
  data.users.find((user) => user._id === "u_member").avatarUrl = "cloud://member-avatar";
  data.members.find((member) => member._id === "m_member").avatarUrl = "cloud://stale-member-avatar";
  const db = createFakeDb(data);
  let requestedFileIds = [];
  const result = await memberMain(db, "openid_admin", "2026-06-26T10:00:00.000Z", {
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return { "cloud://member-avatar": "https://temp.example/member-avatar.jpg" };
    }
  })({
    action: "list",
    input: { babySpaceId: "bs_1" }
  });

  assert.equal(result.ok, true);
  const member = result.data.members.find((item) => item._id === "m_member");
  assert.deepEqual(requestedFileIds, ["cloud://member-avatar"]);
  assert.equal(member.avatarFileId, "cloud://member-avatar");
  assert.equal(member.avatarUrl, "https://temp.example/member-avatar.jpg");
});

test("member.listJoinRequests falls back to empty avatar display URL when server temp URL resolution fails", async () => {
  const data = {
    ...baseData(),
    users: [
      ...baseData().users,
      { _id: "u_pending", openid: "openid_pending", nickname: "爷爷", avatarUrl: "cloud://pending-avatar" }
    ],
    members: [
      ...baseData().members,
      {
        _id: "m_pending",
        babySpaceId: "bs_1",
        userId: "u_pending",
        role: "member",
        status: "pending",
        relation: "grandpa",
        displayName: "爷爷",
        avatarUrl: "cloud://old-pending-avatar"
      }
    ]
  };
  const db = createFakeDb(data);
  let requestedFileIds = [];
  const result = await memberMain(db, "openid_admin", "2026-06-26T10:00:00.000Z", {
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return {};
    }
  })({
    action: "listJoinRequests",
    input: { babySpaceId: "bs_1" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.members.length, 1);
  assert.deepEqual(requestedFileIds, ["cloud://pending-avatar"]);
  assert.equal(result.data.members[0].avatarFileId, "cloud://pending-avatar");
  assert.equal(result.data.members[0].avatarUrl, "");
});

test("member.resolveAvatarUrls resolves cloud avatar file ids for active members", async () => {
  const db = createFakeDb(baseData());
  let requestedFileIds = [];
  const result = await memberMain(db, "openid_admin", "2026-06-26T10:00:00.000Z", {
    getTempFileUrls: async (fileIds) => {
      requestedFileIds = fileIds;
      return fileIds.reduce((urls, fileId) => {
        urls[fileId] = `https://temp.example/${encodeURIComponent(fileId)}`;
        return urls;
      }, {});
    }
  })({
    action: "resolveAvatarUrls",
    input: {
      babySpaceId: "bs_1",
      fileIds: ["cloud://member-avatar", "https://avatar.example/already.png", "cloud://member-avatar", ""]
    }
  });

  assert.equal(result.ok, true);
  assert.deepEqual(requestedFileIds, ["cloud://member-avatar"]);
  assert.equal(result.data.urls["cloud://member-avatar"], "https://temp.example/cloud%3A%2F%2Fmember-avatar");
});

test("member.resolveAvatarUrls rejects non-active members", async () => {
  const db = createFakeDb(baseData());
  const result = await memberMain(db, "openid_new", "2026-06-26T10:00:00.000Z", {
    getTempFileUrls: async () => ({})
  })({
    action: "resolveAvatarUrls",
    input: {
      babySpaceId: "bs_1",
      fileIds: ["cloud://member-avatar"]
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("member.updateRelation lets admin edit member identity", async () => {
  const db = createFakeDb(baseData());
  const main = memberMain(db, "openid_admin");

  const result = await main({
    action: "updateRelation",
    input: { babySpaceId: "bs_1", memberId: "m_member", relation: "grandma" }
  });
  const invalid = await main({
    action: "updateRelation",
    input: { babySpaceId: "bs_1", memberId: "m_member", relation: "invalid" }
  });

  assert.equal(result.ok, true);
  assert.equal(result.data.member.relation, "grandma");
  assert.equal(db.data.members.find((member) => member._id === "m_member").relation, "grandma");
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, "INVALID_RELATION");
});

test("member management protects last admin and allows admin role changes/removal", async () => {
  const db = createFakeDb(baseData());
  const main = memberMain(db, "openid_admin");

  const removeMember = await main({ action: "remove", input: { babySpaceId: "bs_1", memberId: "m_member" } });
  assert.equal(removeMember.ok, true);
  assert.equal(removeMember.data.member.status, "removed");

  const roleDb = createFakeDb(baseData());
  const roleMain = memberMain(roleDb, "openid_admin");

  const promote = await roleMain({ action: "updateRole", input: { babySpaceId: "bs_1", memberId: "m_member", role: "admin" } });
  const demoteSelf = await roleMain({ action: "updateRole", input: { babySpaceId: "bs_1", memberId: "m_admin", role: "member" } });

  assert.equal(promote.ok, true);
  assert.equal(promote.data.member.role, "admin");
  assert.equal(demoteSelf.ok, true);
  assert.equal(demoteSelf.data.member.role, "member");

  const lastAdminDb = createFakeDb({
    ...baseData(),
    members: [{ _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active" }]
  });
  const lastAdmin = await memberMain(lastAdminDb, "openid_admin")({
    action: "updateRole",
    input: { babySpaceId: "bs_1", memberId: "m_admin", role: "member" }
  });
  assert.equal(lastAdmin.ok, false);
  assert.equal(lastAdmin.error.code, "LAST_ADMIN_REQUIRED");
});

test("member actions require admin and active membership", async () => {
  const db = createFakeDb(baseData());
  const nonAdmin = await memberMain(db, "openid_member")({
    action: "listJoinRequests",
    input: { babySpaceId: "bs_1" }
  });

  assert.equal(nonAdmin.ok, false);
  assert.equal(nonAdmin.error.code, "ADMIN_REQUIRED");
});

test("family and invite pages expose Sprint 4 collaboration controls", () => {
  const mineTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/mine/index.ts"), "utf8");
  const mineWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/mine/index.wxml"), "utf8");
  const memberTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/member/index.ts"), "utf8");
  const memberWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/member/index.wxml"), "utf8");
  const familyTs = mineTs + memberTs;
  const familyWxml = mineWxml + memberWxml;
  const inviteTs = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/invite/index.ts"), "utf8");
  const inviteWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/invite/index.wxml"), "utf8");

  assert.match(familyTs, /createInvite/);
  assert.match(familyTs, /listBabySpaces/);
  assert.match(familyTs, /await app\.globalData\.authReady/);
  assert.match(familyTs, /chooseBabySpaceId/);
  assert.match(familyTs, /savePreferredBabySpaceId/);
  assert.match(familyTs, /currentSpace\?\.canManage/);
  assert.match(familyTs, /getFamilyOverview\(babySpaceId/);
  assert.match(familyTs, /babySpaces/);
  assert.match(familyTs, /displayMembers/);
  assert.match(familyTs, /relationLabels/);
  assert.match(familyTs, /goCreateBaby/);
  assert.match(familyTs, /setCurrentBaby/);
  assert.match(familyTs, /openMemberManage/);
  assert.match(familyTs, /memberManageVisible/);
  assert.match(familyTs, /navigateTo\(\{ url: "\/pages\/onboarding\/index" \}\)/);
  assert.match(familyTs, /approveJoinRequest/);
  assert.match(familyTs, /rejectJoinRequest/);
  assert.match(familyTs, /updateRole/);
  assert.match(familyTs, /updateRelation/);
  assert.match(familyTs, /changeMemberRelation/);
  assert.match(familyTs, /removeMember/);
  assert.match(familyTs, /deleteBaby[\s\S]*setData\(\{\s*editBabyVisible:\s*false\s*\}\)[\s\S]*setTimeout\(\(\) => \{[\s\S]*Dialog\.confirm/);
  assert.match(familyWxml, /当前宝宝/);
  assert.match(familyWxml, /创建宝宝资料/);
  assert.match(familyWxml, /babySpaces/);
  assert.match(familyWxml, /当前/);
  assert.match(familyWxml, /设为当前/);
  assert.match(memberWxml, /邀请家人/);
  assert.match(memberWxml, /申请列表/);
  assert.match(mineWxml, /bindtap="goMemberPage"/);
  assert.doesNotMatch(mineWxml, /class="invite-row"/);
  assert.match(familyWxml, /displayMembers/);
  assert.match(familyWxml, /member-tags/);
  assert.match(familyWxml, /{{item\.relationLabel}}/);
  assert.match(familyWxml, /成员管理/);
  assert.match(familyWxml, /van-popup show="\{\{memberManageVisible\}\}"/);
  assert.match(familyWxml, /管理/);
  assert.match(familyWxml, /relationColumns/);
  assert.match(familyWxml, /openRelationPicker/);
  assert.match(familyWxml, /relationLabel/);
  assert.match(familyWxml, /设为管理员/);
  assert.match(familyWxml, /移除/);
  assert.match(inviteTs, /resolveInvite/);
  assert.match(inviteTs, /await app\.globalData\.authReady/);
  assert.match(inviteTs, /acceptInvite/);
  assert.match(inviteWxml, /申请加入/);
  assert.match(inviteWxml, /邀请码：\{\{token\}\}/);
});

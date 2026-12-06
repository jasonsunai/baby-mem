const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

function createFakeDb(initialData = {}) {
  const data = {
    users: [],
    babySpaces: [],
    members: [],
    invites: [],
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
    users: [
      { _id: "u_admin", openid: "openid_admin", nickname: "妈妈", avatarUrl: "https://avatar.example/mom.png" },
      { _id: "u_member", openid: "openid_member", nickname: "爸爸", avatarUrl: "https://avatar.example/dad.png" },
      { _id: "u_new", openid: "openid_new", nickname: "奶奶", avatarUrl: "https://avatar.example/grandma.png" }
    ],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", gender: "female", avatarFileId: "cloud://avatar", createdBy: "u_admin", deletedAt: null }],
    members: [
      { _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active", relation: "mother" },
      { _id: "m_member", babySpaceId: "bs_1", userId: "u_member", role: "member", status: "active", relation: "father" }
    ]
  };
}

function babySpaceMain(db, openid, now = "2026-06-27T10:00:00.000Z") {
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  return babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: openid }),
    now: () => now
  });
}

function inviteMain(db, openid, now = "2026-06-27T10:00:00.000Z") {
  const invite = require("../src/cloudfunctions/invite/handler");
  return invite.createMain({
    db,
    getWXContext: () => ({ OPENID: openid }),
    now: () => now,
    generateToken: () => "plain_token"
  });
}

function legalConsent() {
  return { accepted: true };
}

test("Sprint 8 babySpace update and delete require admin and soft delete space", async () => {
  const db = createFakeDb(baseData());
  const admin = babySpaceMain(db, "openid_admin");
  const member = babySpaceMain(db, "openid_member");

  const update = await admin({ action: "update", input: { babySpaceId: "bs_1", patch: { babyName: "乐乐", birthday: "2026-06-02", gender: "male", gestationalAgeDays: 224 } } });
  const sameGestationalAge = await babySpaceMain(db, "openid_admin", "2026-06-28T10:00:00.000Z")({
    action: "update",
    input: { babySpaceId: "bs_1", patch: { babyName: "乐乐二", gestationalAgeDays: 224 } }
  });
  const denied = await member({ action: "update", input: { babySpaceId: "bs_1", patch: { babyName: "不允许" } } });
  const deleted = await admin({ action: "delete", input: { babySpaceId: "bs_1" } });

  assert.equal(update.ok, true);
  assert.equal(sameGestationalAge.ok, true);
  assert.equal(db.data.babySpaces[0].babyName, "乐乐二");
  assert.equal(db.data.babySpaces[0].gestationalAgeDays, 224);
  assert.equal(db.data.babySpaces[0].gestationalAgeUpdatedAt, "2026-06-27T10:00:00.000Z");
  assert.equal(db.data.babySpaces[0].gestationalAgeUpdatedBy, "u_admin");
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "ADMIN_REQUIRED");
  assert.equal(deleted.ok, true);
  assert.ok(db.data.babySpaces[0].deletedAt);
  assert.equal(db.data.members[0].status, "removed");
});

test("Sprint 8 invite revoke disables accept and accept stores selected relation", async () => {
  const db = createFakeDb(baseData());
  const created = await inviteMain(db, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });
  const accepted = await inviteMain(db, "openid_new")({ action: "accept", input: { token: "plain_token", relation: "grandma", legalConsent: legalConsent() } });

  assert.equal(accepted.ok, true);
  assert.equal(accepted.data.member.relation, "grandma");
  assert.equal(accepted.data.member.displayName, "奶奶");
  assert.equal(accepted.data.member.avatarUrl, "https://avatar.example/grandma.png");

  const revokeDb = createFakeDb(baseData());
  await inviteMain(revokeDb, "openid_admin")({ action: "create", input: { babySpaceId: "bs_1" } });
  const revoked = await inviteMain(revokeDb, "openid_admin")({ action: "revoke", input: { token: "plain_token" } });
  const resolved = await inviteMain(revokeDb, "openid_new")({ action: "resolve", input: { token: "plain_token" } });
  const denied = await inviteMain(revokeDb, "openid_new")({ action: "accept", input: { token: "plain_token" } });

  assert.equal(created.ok, true);
  assert.equal(revoked.ok, true);
  assert.equal(resolved.data.invite.status, "revoked");
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, "INVITE_UNAVAILABLE");
});

test("Sprint 8 pages expose avatar upload, baby management, share invite and permission visibility", () => {
  const onboardingTs = read("src/miniprogram/pages/onboarding/index.ts");
  const onboardingWxml = read("src/miniprogram/pages/onboarding/index.wxml");
  const familyJson = JSON.parse(read("src/miniprogram/pages/mine/index.json"));
  const mineTs = read("src/miniprogram/pages/mine/index.ts");
  const mineWxml = read("src/miniprogram/pages/mine/index.wxml");
  const memberTs = read("src/miniprogram/pages/member/index.ts");
  const memberWxml = read("src/miniprogram/pages/member/index.wxml");
  const familyTs = mineTs + memberTs;
  const familyWxml = mineWxml + memberWxml;
  const familyWxss = read("src/miniprogram/pages/mine/index.wxss");
  const inviteTs = read("src/miniprogram/pages/invite/index.ts");
  const inviteWxml = read("src/miniprogram/pages/invite/index.wxml");

  assert.match(onboardingTs, /chooseAvatar/);
  assert.match(onboardingTs, /wx\.chooseMedia/);
  assert.match(onboardingTs, /wx\.cloud\.uploadFile/);
  assert.match(onboardingTs, /头像上传失败/);
  assert.match(onboardingWxml, /上传头像/);
  assert.match(onboardingWxml, /src="\{\{avatarTempPath\}\}"/);
  assert.doesNotMatch(onboardingWxml, /avatarTempPath \|\| avatarFileId/);

  assert.match(familyTs, /updateBabySpace/);
  assert.match(familyTs, /deleteBabySpace/);
  assert.match(familyTs, /canManageCurrentBaby/);
  assert.match(familyTs, /editBabyVisible: false/);
  assert.match(familyTs, /editBabyVisible: true/);
  assert.match(familyTs, /openEditBirthdayPicker/);
  assert.match(familyTs, /onEditGenderConfirm/);
  assert.match(familyTs, /chooseEditAvatar/);
  assert.match(familyTs, /onShareAppMessage/);
  assert.match(familyTs, /onShareTimeline/);
  assert.match(familyTs, /revokeInvite/);
  assert.match(mineWxml, /bindtap="goMemberPage"/);
  assert.match(memberWxml, /open-type="share"/);
  assert.match(familyWxml, /baby-avatar/);
  assert.match(familyWxml, /van-popup show="\{\{editBabyVisible\}\}"/);
  assert.match(familyWxml, /edit-baby-panel/);
  assert.match(familyWxml, /宝宝昵称/);
  assert.match(familyWxml, /请选择宝宝生日/);
  assert.match(familyWxml, /van-datetime-picker/);
  assert.match(familyWxml, /columns="\{\{genderColumns\}\}"/);
  assert.match(familyWxml, /上传头像/);
  assert.match(familyWxml, /open-type="share"/);
  assert.match(familyWxml, /撤销邀请/);
  assert.match(familyWxml, /wx:if="\{\{item\.canManage\}\}"/);
  assert.match(familyWxml, /wx:if="\{\{canManageCurrentBaby\}\}"/);
  assert.match(familyWxml, /可查看当前宝宝数据/);
  assert.match(familyWxss, /max-height: 82vh/);
  assert.equal(familyJson.usingComponents["van-datetime-picker"], "@vant/weapp/datetime-picker/index");

  assert.match(inviteTs, /relationValues/);
  assert.match(inviteTs, /acceptInvite\(token, this\.data\.relation/);
  assert.match(inviteTs, /邀请已撤销/);
  assert.match(inviteTs, /redirectToJoinedBaby/);
  assert.match(inviteTs, /globalData\.defaultBabySpaceId = babySpaceId/);
  assert.match(inviteTs, /wx\.switchTab\(\{ url: "\/pages\/records\/index" \}\)/);
  assert.match(inviteWxml, /我的身份/);
  assert.match(inviteWxml, /van-picker/);
});

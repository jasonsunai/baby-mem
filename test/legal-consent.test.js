const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { createLegalConsentPayload } = require("../src/miniprogram/services/legalConsent.ts");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

function createFakeDb(initialData = {}) {
  const data = {
    users: [],
    babySpaces: [],
    members: [],
    invites: [],
    auditLogs: [],
    ...initialData
  };
  const counters = {};

  function nextId(name) {
    counters[name] = (counters[name] || 0) + 1;
    const prefix = {
      babySpaces: "bs",
      members: "m",
      invites: "inv",
      auditLogs: "audit"
    }[name] || name;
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

test("babySpace.create requires legal consent and records the accepted document versions", async () => {
  const db = createFakeDb({
    users: [{ _id: "u_1", openid: "openid_1", nickname: "妈妈", avatarUrl: "" }]
  });
  const babySpace = require("../src/cloudfunctions/babySpace/handler");
  const main = babySpace.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-11-28T10:00:00.000Z"
  });

  const input = {
    babyName: "安安",
    birthday: "2026-06-01",
    gender: "female",
    gestationalAgeDays: 280,
    creatorRelation: "mother"
  };
  const rejected = await main({ action: "create", input });
  const accepted = await main({
    action: "create",
    input: {
      ...input,
      legalConsent: createLegalConsentPayload(true)
    }
  });

  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "LEGAL_CONSENT_REQUIRED");
  assert.equal(db.data.babySpaces.length, 1);
  assert.equal(accepted.ok, true);
  assert.equal(db.data.auditLogs.length, 1);
  assert.equal(db.data.auditLogs[0].type, "legalConsent");
  assert.equal(db.data.auditLogs[0].action, "babySpace.create");
  assert.equal(db.data.auditLogs[0].userId, "u_1");
  assert.equal(db.data.auditLogs[0].babySpaceId, "bs_1");
  assert.equal(db.data.auditLogs[0].agreementVersion, "2026-11-28");
  assert.equal(db.data.auditLogs[0].privacyPolicyVersion, "2026-11-28");
  assert.equal(db.data.auditLogs[0].acceptedAt, "2026-11-28T10:00:00.000Z");
});

test("invite.accept requires legal consent and records the join consent separately", async () => {
  const db = createFakeDb({
    users: [
      { _id: "u_admin", openid: "openid_admin", nickname: "妈妈", avatarUrl: "" },
      { _id: "u_new", openid: "openid_new", nickname: "奶奶", avatarUrl: "" }
    ],
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-06-01", deletedAt: null }],
    members: [{ _id: "m_admin", babySpaceId: "bs_1", userId: "u_admin", role: "admin", status: "active" }]
  });
  const invite = require("../src/cloudfunctions/invite/handler");
  const adminMain = invite.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_admin" }),
    now: () => "2026-07-03T10:00:00.000Z",
    generateToken: () => "plain_token"
  });
  const newUserMain = invite.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_new" }),
    now: () => "2026-07-03T10:05:00.000Z",
    generateToken: () => "unused_token"
  });

  await adminMain({ action: "create", input: { babySpaceId: "bs_1" } });
  const rejected = await newUserMain({ action: "accept", input: { token: "plain_token", relation: "grandma" } });
  const accepted = await newUserMain({
    action: "accept",
    input: {
      token: "plain_token",
      relation: "grandma",
      legalConsent: {
        accepted: true,
        agreementVersion: "2026-07-03",
        privacyPolicyVersion: "2026-07-03"
      }
    }
  });

  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, "LEGAL_CONSENT_REQUIRED");
  assert.equal(accepted.ok, true);
  assert.equal(accepted.data.member.status, "pending");
  assert.equal(db.data.auditLogs.length, 1);
  assert.equal(db.data.auditLogs[0].type, "legalConsent");
  assert.equal(db.data.auditLogs[0].action, "invite.accept");
  assert.equal(db.data.auditLogs[0].userId, "u_new");
  assert.equal(db.data.auditLogs[0].babySpaceId, "bs_1");
  assert.equal(db.data.auditLogs[0].memberId, "m_1");
  assert.equal(db.data.auditLogs[0].inviteId, "inv_1");
  assert.equal(db.data.auditLogs[0].agreementVersion, "2026-07-03");
  assert.equal(db.data.auditLogs[0].privacyPolicyVersion, "2026-07-03");
  assert.equal(db.data.auditLogs[0].acceptedAt, "2026-07-03T10:05:00.000Z");
});

test("miniprogram exposes legal documents from mine about and gates create or join actions", () => {
  const appJson = readJson("src/miniprogram/app.json");
  const familyWxml = read("src/miniprogram/pages/mine/index.wxml");
  const familyTs = read("src/miniprogram/pages/mine/index.ts");
  const aboutWxml = read("src/miniprogram/pages/about/index.wxml");
  const aboutTs = read("src/miniprogram/pages/about/index.ts");
  const onboardingWxml = read("src/miniprogram/pages/onboarding/index.wxml");
  const onboardingTs = read("src/miniprogram/pages/onboarding/index.ts");
  const onboardingWxss = read("src/miniprogram/pages/onboarding/index.wxss");
  const inviteWxml = read("src/miniprogram/pages/invite/index.wxml");
  const inviteTs = read("src/miniprogram/pages/invite/index.ts");
  const babySpaceService = read("src/miniprogram/services/babySpaceService.ts");
  const inviteService = read("src/miniprogram/services/inviteService.ts");

  assert.ok(appJson.pages.includes("pages/legal/index"));
  assert.ok(appJson.pages.includes("pages/about/index"));
  assert.match(familyWxml, /<text class="section-title">关于<\/text>/);
  assert.match(familyWxml, /bindtap="goAboutPage"/);
  assert.match(familyTs, /pages\/about\/index/);
  assert.match(aboutWxml, /bindtap="openUserAgreement"[\s\S]*用户协议/);
  assert.match(aboutWxml, /bindtap="openPrivacyPolicy"[\s\S]*隐私政策/);
  assert.match(aboutTs, /navigateToLegalDocument\("agreement"\)/);
  assert.match(aboutTs, /navigateToLegalDocument\("privacy"\)/);
  assert.match(familyTs, /navigateToLegalDocument\("privacy"\)/);

  assert.match(onboardingWxml, /legal-consent-row/);
  assert.match(onboardingWxml, /您已阅读并同意/);
  assert.match(onboardingWxml, /《用户协议》/);
  assert.match(onboardingWxml, /《隐私政策》/);
  assert.match(onboardingWxml, /disabled="\{\{!legalConsentAccepted \|\| submitting\}\}"/);
  assert.match(onboardingTs, /legalConsentAccepted: false/);
  assert.match(onboardingTs, /toggleLegalConsent/);
  assert.match(onboardingTs, /Toast\.show\("请先阅读并同意用户协议和隐私政策"\)/);
  assert.match(onboardingTs, /legalConsentAccepted: data\.legalConsentAccepted/);
  assert.match(onboardingWxss, /\.legal-consent-row/);

  assert.match(inviteWxml, /legal-consent-row/);
  assert.match(inviteWxml, /disabled="\{\{!legalConsentAccepted\}\}"/);
  assert.match(inviteTs, /legalConsentAccepted: false/);
  assert.match(inviteTs, /toggleLegalConsent/);
  assert.match(inviteTs, /Toast\.show\("请先阅读并同意用户协议和隐私政策"\)/);
  assert.match(inviteTs, /acceptInvite\(token, this\.data\.relation as MemberRelation, this\.data\.legalConsentAccepted as boolean\)/);

  assert.match(babySpaceService, /createLegalConsentPayload/);
  assert.match(babySpaceService, /legalConsent: createLegalConsentPayload\(input\.legalConsentAccepted\)/);
  assert.match(inviteService, /createLegalConsentPayload/);
  assert.match(inviteService, /legalConsent: createLegalConsentPayload\(legalConsentAccepted\)/);
});

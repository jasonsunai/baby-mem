const assert = require("node:assert/strict");
const test = require("node:test");

const auth = require("../src/cloudfunctions/auth/handler");

function createDb(options = {}) {
  const data = {
    users: [options.user || { _id: "u_1", openid: "openid_1", unionid: "", nickname: "旧昵称", avatarUrl: "cloud://old" }],
    members: options.members || [{ _id: "m_1", userId: "u_1", babySpaceId: "bs_1", status: "active", role: "admin", displayName: "旧昵称", avatarUrl: "cloud://old" }],
    babySpaces: options.babySpaces || []
  };
  const matches = (item, where) => Object.entries(where).every(([key, value]) => item[key] === value);
  const query = (name, where = {}, limitValue = Infinity) => ({
    where(nextWhere) { return query(name, nextWhere, limitValue); },
    limit(nextLimit) { return query(name, where, nextLimit); },
    async get() { return { data: data[name].filter((item) => matches(item, where)).slice(0, limitValue) }; },
    async update({ data: patch }) {
      if (name === "members" && options.mirrorError) throw new Error("MIRROR_DOWN");
      data[name] = data[name].map((item) => (matches(item, where)
        ? (name === "users" && options.transformUser ? options.transformUser({ ...item, ...patch }) : { ...item, ...patch })
        : item));
      return { stats: { updated: options.updateCount ?? 1 } };
    },
    async add({ data: item }) {
      const record = { _id: "u_new", ...item };
      data[name].push(record);
      return { _id: record._id };
    }
  });
  return { data, collection(name) { return query(name); } };
}

function createMain(options = {}) {
  return auth.createMain({
    db: createDb(options),
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-08-29T10:00:00.000Z",
    getTempFileUrls: options.getTempFileUrls || (async () => ({}))
  });
}

test("auth.updateProfile confirms users write by rereading database and returns separate avatar fields", async () => {
  const db = createDb();
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    now: () => "2026-08-29T10:00:00.000Z",
    getTempFileUrls: async (fileIds) => ({ [fileIds[0]]: "https://temp.example/avatar.jpg" })
  });

  const result = await main({ action: "updateProfile", input: { nickname: "新昵称", avatarFileId: "cloud://new" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.confirmed, true);
  assert.equal(result.data.user.nickname, "新昵称");
  assert.equal(result.data.user.avatarUrl, "cloud://new");
  assert.equal(result.data.user.avatarFileId, "cloud://new");
  assert.equal(result.data.user.avatarDisplayUrl, "https://temp.example/avatar.jpg");
  assert.equal(result.data.memberMirrorSynced, true);
  assert.equal(db.data.users[0].avatarUrl, "cloud://new");
});

test("auth.updateProfile rejects empty patches, invalid temporary URLs, zero updates, and readback mismatch", async () => {
  assert.equal((await createMain()({ action: "updateProfile", input: {} })).error.code, "PROFILE_PATCH_EMPTY");
  assert.equal((await createMain()({ action: "updateProfile", input: { avatarFileId: "https://temp.example/avatar.jpg" } })).error.code, "PROFILE_AVATAR_INVALID");
  assert.equal((await createMain({ updateCount: 0 })({ action: "updateProfile", input: { nickname: "新昵称" } })).error.code, "PROFILE_UPDATE_NOT_APPLIED");
  assert.equal((await createMain({ transformUser: (user) => ({ ...user, nickname: "另一个昵称" }) })({ action: "updateProfile", input: { nickname: "新昵称" } })).error.code, "PROFILE_UPDATE_UNCONFIRMED");
});

test("auth.updateProfile keeps confirmed users data when member mirror fails", async () => {
  const main = createMain({ mirrorError: true });
  const result = await main({ action: "updateProfile", input: { nickname: "新昵称" } });

  assert.equal(result.ok, true);
  assert.equal(result.data.confirmed, true);
  assert.equal(result.data.memberMirrorSynced, false);
  assert.equal(result.data.user.nickname, "新昵称");
});

test("auth.bootstrap returns user avatar display URL independently from baby spaces", async () => {
  const main = createMain({
    getTempFileUrls: async (fileIds) => {
      assert.deepEqual(fileIds, ["cloud://old"]);
      return { "cloud://old": "https://temp.example/avatar.jpg" };
    }
  });
  const result = await main({ action: "bootstrap" });

  assert.equal(result.ok, true);
  assert.equal(result.data.avatarUrl, "cloud://old");
  assert.equal(result.data.avatarFileId, "cloud://old");
  assert.equal(result.data.avatarDisplayUrl, "https://temp.example/avatar.jpg");
});

test("auth.bootstrap resolves user and baby avatars in one batch", async () => {
  const db = createDb({
    babySpaces: [{ _id: "bs_1", babyName: "安安", birthday: "2026-01-01", deletedAt: null, avatarFileId: "cloud://baby" }]
  });
  let calls = 0;
  let requestedFileIds;
  const main = auth.createMain({
    db,
    getWXContext: () => ({ OPENID: "openid_1" }),
    getTempFileUrls: async (fileIds) => {
      calls += 1;
      requestedFileIds = fileIds;
      return {
        "cloud://old": "https://temp.example/user.jpg",
        "cloud://baby": "https://temp.example/baby.jpg"
      };
    }
  });

  const result = await main({ action: "bootstrap" });

  assert.equal(result.ok, true);
  assert.equal(calls, 1);
  assert.deepEqual(requestedFileIds, ["cloud://old", "cloud://baby"]);
  assert.equal(result.data.avatarDisplayUrl, "https://temp.example/user.jpg");
  assert.equal(result.data.babySpaces[0].avatarUrl, "https://temp.example/baby.jpg");
});

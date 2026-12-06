const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const entryPath = path.resolve(__dirname, "../src/cloudfunctions/auth/index.js");

function loadEntry(sdk) {
  delete require.cache[entryPath];
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === "wx-server-sdk") return sdk;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    return require(entryPath);
  } finally {
    Module._load = originalLoad;
  }
}

test("auth initializes before invokes and preserves per-request user and avatar URLs", async () => {
  const logs = [];
  const originalLog = console.log;
  console.log = (...items) => logs.push(items);
  let openid = "open-a";
  let initCalls = 0;
  let databaseCalls = 0;
  let avatarCalls = 0;
  let avatarFailure = false;
  const users = {
    "open-a": { _id: "user-a", openid: "open-a", nickname: "A", avatarUrl: "cloud://user-a" },
    "open-b": { _id: "user-b", openid: "open-b", nickname: "B", avatarUrl: "cloud://user-b" }
  };
  const db = {
    command: { in: (ids) => ids },
    collection(name) {
      let query = {};
      const collection = {
        where(value) { query = value; return collection; },
        limit() { return collection; },
        async get() {
          if (name === "users") return { data: [users[query.openid]].filter(Boolean) };
          if (name === "members") return { data: [{ userId: query.userId, babySpaceId: "baby-1", role: "admin", status: "active" }] };
          if (name === "babySpaces") return { data: [{ _id: "baby-1", babyName: "宝", birthday: "2025-01-01", avatarFileId: "cloud://baby" }] };
          throw new Error(`Unexpected collection: ${name}`);
        }
      };
      return collection;
    }
  };
  const sdk = {
    DYNAMIC_CURRENT_ENV: "test",
    init() { initCalls += 1; },
    database() { databaseCalls += 1; return db; },
    getWXContext() { return { OPENID: openid }; },
    async getTempFileURL({ fileList }) {
      avatarCalls += 1;
      if (avatarFailure) throw new Error("URL_FAILED");
      return { fileList: fileList.map((fileID) => ({ fileID, tempFileURL: `https://img.test/${fileID.slice(8)}` })) };
    }
  };

  try {
    const entry = loadEntry(sdk);
    assert.equal(initCalls, 1);
    assert.equal(databaseCalls, 1);
    const ping = await entry.main({ action: "ping" }, { requestId: "req-ping" });
    assert.deepEqual(ping, { ok: true, data: { functionName: "auth", action: "ping" }, error: null });
    const first = await entry.main({ action: "bootstrap" }, { requestId: "req-a" });
    openid = "open-b";
    const second = await entry.main({ action: "bootstrap" }, { requestId: "req-b" });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(first.data.userId, "user-a");
    assert.equal(second.data.userId, "user-b");
    assert.equal(first.data.avatarDisplayUrl, "https://img.test/user-a");
    assert.equal(second.data.avatarDisplayUrl, "https://img.test/user-b");
    assert.equal(first.data.babySpaces[0].avatarUrl, "https://img.test/baby");
    avatarFailure = true;
    const degraded = await entry.main({ action: "bootstrap" }, { requestId: "req-fallback" });
    assert.equal(degraded.ok, true);
    assert.equal(degraded.data.avatarDisplayUrl, "");
    assert.equal(degraded.data.babySpaces[0].avatarUrl, "");
    assert.equal(initCalls, 1);
    assert.equal(databaseCalls, 1);
    assert.equal(avatarCalls, 3);
    assert.ok(logs.some(([line]) => line.includes("auth.init.sdk_require.start")));
    assert.ok(logs.some(([line]) => line.includes("auth.init.ready")));
    assert.ok(logs.some(([line, fields]) => line.includes("auth.entry.handler_settled") && fields.requestId === "req-b" && fields.entryMs >= 0));
    assert.equal(Object.hasOwn(second.data, "entryMs"), false);
  } finally {
    console.log = originalLog;
    delete require.cache[entryPath];
  }
});

test("auth fails module initialization when cloud SDK initialization fails", () => {
  const originalError = console.error;
  console.error = () => {};
  try {
    assert.throws(() => loadEntry({ DYNAMIC_CURRENT_ENV: "test", init() { throw new Error("INIT_FAILED"); } }), /INIT_FAILED/);
    assert.equal(require.cache[entryPath], undefined);
  } finally {
    console.error = originalError;
  }
});

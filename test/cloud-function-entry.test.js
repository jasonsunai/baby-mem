const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const cloudRoot = path.resolve(__dirname, "../src/cloudfunctions");
const names = fs.readdirSync(cloudRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "auth" && fs.existsSync(path.join(cloudRoot, entry.name, "index.js")))
  .map((entry) => entry.name)
  .sort();

function loadEntry(entryPath, sdk) {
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

for (const name of names) {
  test(`${name} initializes before ping, reuses SDK, and keeps request identity dynamic`, async () => {
    const entryPath = path.resolve(__dirname, `../src/cloudfunctions/${name}/index.js`);
    const logs = [];
    const originalLog = console.log;
    console.log = (...items) => logs.push(items);
    let initCalls = 0;
    let databaseCalls = 0;
    let contextCalls = 0;
    let openid = "user-a";
    const db = {
      collection(collectionName) {
        let query = {};
        const collection = {
          where(value) { query = value; return collection; },
          limit() { return collection; },
          async get() {
            if (collectionName === "users") return { data: [{ _id: query.openid, openid: query.openid }] };
            throw new Error(`Unexpected collection: ${collectionName}`);
          }
        };
        return collection;
      }
    };
    const sdk = {
      DYNAMIC_CURRENT_ENV: "test",
      init() { initCalls += 1; },
      database() { databaseCalls += 1; return db; },
      getWXContext() { contextCalls += 1; return { OPENID: openid }; }
    };

    try {
      const entry = loadEntry(entryPath, sdk);
      assert.equal(initCalls, 1);
      assert.equal(databaseCalls, 1);
      assert.deepEqual(await entry.main({ action: "ping" }, { requestId: "req-ping" }), {
        ok: true, data: { functionName: name, action: "ping" }, error: null
      });
      assert.equal(contextCalls, 0);
      const first = await entry.main({ action: "unsupported", input: { babySpaceId: "baby-1" } }, { requestId: "req-a" });
      openid = "user-b";
      const second = await entry.main({ action: "unsupported", input: { babySpaceId: "baby-1" } }, { requestId: "req-b" });
      assert.equal(first.error.code, "UNKNOWN_ACTION");
      assert.equal(second.error.code, "UNKNOWN_ACTION");
      assert.equal(initCalls, 1);
      assert.equal(databaseCalls, 1);
      assert.equal(contextCalls, name === "summary" ? 0 : 2);
      assert.ok(logs.some(([line]) => line.includes(`${name}.init.ready`)));
      assert.ok(logs.some(([line, fields]) => line.includes(`${name}.entry.handler_settled`) && fields.requestId === "req-b"));
      assert.equal(Object.hasOwn(second, "entryMs"), false);
    } finally {
      console.log = originalLog;
      delete require.cache[entryPath];
    }
  });

  test(`${name} exposes module initialization failure`, () => {
    const entryPath = path.resolve(__dirname, `../src/cloudfunctions/${name}/index.js`);
    const originalError = console.error;
    console.error = () => {};
    try {
      assert.throws(() => loadEntry(entryPath, {
        DYNAMIC_CURRENT_ENV: "test",
        init() { throw new Error("INIT_FAILED"); }
      }), /INIT_FAILED/);
      assert.equal(require.cache[entryPath], undefined);
    } finally {
      console.error = originalError;
    }
  });
}

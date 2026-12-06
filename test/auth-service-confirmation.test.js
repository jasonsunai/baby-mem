const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..");
const servicePath = path.join(root, "src/miniprogram/services/authService.ts");
let callCloudFunctionImpl;
let authService;

function loadService() {
  const originalLoad = Module._load;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== servicePath) return originalLoad.call(this, request, parent, isMain);
    if (request === "./cloud") return { callCloudFunction: (...args) => callCloudFunctionImpl(...args) };
    if (request === "./logger") return { createLogger: () => ({ info() {}, warn() {}, error() {} }) };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve(servicePath)];
    authService = require(servicePath);
  } finally {
    Module._load = originalLoad;
  }
}

test.before(() => loadService());

test("auth service sends new avatarFileId and accepts only confirmed database response", async () => {
  let request;
  callCloudFunctionImpl = async (name, action, input) => {
    request = { name, action, input };
    return {
      confirmed: true,
      memberMirrorSynced: true,
      user: {
        userId: "u_1",
        openid: "openid_1",
        unionid: "",
        nickname: "妈妈",
        avatarUrl: "cloud://new",
        avatarFileId: "cloud://new",
        avatarDisplayUrl: "https://temp.example/new.jpg",
        updatedAt: "2026-08-29T10:00:00.000Z"
      }
    };
  };

  const result = await authService.updateProfile({ nickname: "妈妈", avatarFileId: "cloud://new" });

  assert.deepEqual(request, { name: "auth", action: "updateProfile", input: { nickname: "妈妈", avatarFileId: "cloud://new" } });
  assert.equal(result.confirmed, true);
  assert.equal(result.user.avatarUrl, "cloud://new");
});

test("auth service rejects response echo without confirmed persistence fields", async () => {
  callCloudFunctionImpl = async () => ({ user: { nickname: "妈妈", avatarUrl: "cloud://new" } });

  await assert.rejects(
    authService.updateProfile({ nickname: "妈妈" }),
    (error) => error.code === "PROFILE_SAVE_UNCONFIRMED"
  );
});

test("auth service preserves legacy avatarUrl request compatibility", async () => {
  let input;
  callCloudFunctionImpl = async (name, action, request) => {
    input = request;
    return {
      confirmed: true,
      user: {
        userId: "u_1",
        openid: "openid_1",
        unionid: "",
        nickname: "妈妈",
        avatarUrl: "cloud://old",
        avatarFileId: "cloud://old",
        avatarDisplayUrl: "https://temp.example/old.jpg",
        updatedAt: "2026-08-29T10:00:00.000Z"
      }
    };
  };

  await authService.updateProfile({ avatarUrl: "cloud://old" });
  assert.deepEqual(input, { avatarUrl: "cloud://old" });
});

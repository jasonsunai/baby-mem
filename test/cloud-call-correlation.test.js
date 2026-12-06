const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const cloudPath = path.resolve(__dirname, "../src/miniprogram/services/cloud.ts");
const logs = [];
const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (parent?.filename === cloudPath && request === "./logger") {
    return { createLogger: () => ({
      info: (event, message, fields) => logs.push({ event, fields }),
      error: (event, message, fields) => logs.push({ event, fields })
    }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};
let callCloudFunction;
try {
  ({ callCloudFunction } = require(cloudPath));
} finally {
  Module._load = originalLoad;
}

test("cloud logs actual SDK requestID without changing successful data", async () => {
  logs.length = 0;
  global.wx = { cloud: { callFunction({ success }) {
    success({ requestID: "sdk-123", result: { ok: true, data: { members: [1] }, error: null } });
  } } };
  const result = await callCloudFunction("member", "overview", { babySpaceId: "baby-a", avatarUrl: "signed-url" });
  assert.deepEqual(result, { members: [1] });
  assert.equal(logs.find((entry) => entry.event === "cloud.call.ok").fields.sdkRequestID, "sdk-123");
  assert.deepEqual(logs.find((entry) => entry.event === "cloud.call.start").fields.input, {
    keys: ["babySpaceId", "avatarUrl"], babySpaceId: "baby-a"
  });
  assert.doesNotMatch(JSON.stringify(logs), /signed-url/);
});

test("cloud business failure keeps error code and details, and logs requestID", async () => {
  logs.length = 0;
  const details = { recordId: "sleep-1", startTime: "2026-11-20T05:20:00.000Z" };
  global.wx = { cloud: { callFunction({ success }) {
    success({ requestID: "sdk-failed", result: { ok: false, data: null, error: { code: "SLEEP_ALREADY_OPEN", details } } });
  } } };
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(callCloudFunction("record", "create"), (error) => {
      assert.equal(error.code, "SLEEP_ALREADY_OPEN");
      assert.deepEqual(error.details, details);
      return true;
    });
  } finally {
    console.error = originalError;
  }
  assert.equal(logs.find((entry) => entry.event === "cloud.call.failed").fields.sdkRequestID, "sdk-failed");
});

test("cloud transport failure preserves message and accepts missing requestID", async () => {
  logs.length = 0;
  global.wx = { cloud: { callFunction({ fail }) { fail({ errMsg: "ESOCKETTIMEDOUT" }); } } };
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(callCloudFunction("babySpace", "list"), /ESOCKETTIMEDOUT/);
  } finally {
    console.error = originalError;
  }
  assert.equal(logs.find((entry) => entry.event === "cloud.call.transport_failed").fields.sdkRequestID, "");
});

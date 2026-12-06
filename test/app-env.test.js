const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const appPath = path.resolve(__dirname, "../src/miniprogram/app.ts");
const envPath = path.resolve(__dirname, "../src/miniprogram/config/env.ts");
const env = require(envPath);

test("develop and trial select dev while release selects prod", (t) => {
  t.after(() => { delete global.__wxConfig; });
  for (const envVersion of ["develop", "trial"]) {
    global.__wxConfig = { envVersion };
    assert.equal(env.getRuntimeEnv(), "dev");
  }

  global.__wxConfig = { envVersion: "release" };
  assert.equal(env.getRuntimeEnv(), "prod");
});

test("release without a prod environment stops before cloud initialization", (t) => {
  let app;
  global.App = (definition) => { app = definition; };
  global.__wxConfig = { envVersion: "release" };
  global.wx = { cloud: { init: () => assert.fail("release must not initialize cloud without a prod environment ID") } };
  t.after(() => {
    delete global.App;
    delete global.__wxConfig;
    delete global.wx;
    delete require.cache[appPath];
  });

  const originalLoad = Module._load;
  t.mock.method(Module, "_load", function (request, parent, isMain) {
    if (parent?.filename === appPath && request === "./config/env") {
      return { ...env, getCloudEnvId: (mode) => mode === "dev" ? "test-dev-env" : "" };
    }
    if (parent?.filename === appPath && request === "./services/logger") {
      return { createLogger: () => ({ info() {}, error() {} }) };
    }
    if (parent?.filename === appPath && request === "./services/sessionBootstrap") {
      return { startAuthBootstrap: () => assert.fail("release must not start authentication without a prod environment ID") };
    }
    return originalLoad.call(this, request, parent, isMain);
  });

  require(appPath);
  app.onLaunch();

  assert.equal(app.globalData.appEnv, "prod");
  assert.equal(app.globalData.authLoadState, "error");
  assert.equal(app.globalData.authErrorCode, "CLOUD_ENV_MISSING");
  assert.equal(app.globalData.authReadyDone, true);
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function loadQuickRecordComponent() {
  const originalLoad = Module._load;
  const originalTsExtension = require.extensions[".ts"];
  const originalComponent = global.Component;
  let definition;

  require.extensions[".ts"] = require.extensions[".js"];
  Module._load = function (request, parent, isMain) {
    if (request === "../../services/recordService") return { createRecord() {}, endSleep() {} };
    if (request === "../../services/cloudFile") return {};
    if (request === "../../services/currentBabySpace") return { handleAccessDenied() { return false; } };
    if (request === "../../services/logger") return { createLogger() { return { error() {} }; } };
    if (request === "../../services/dialog") return {};
    if (request === "../../services/toast") return {};
    return originalLoad.call(this, request, parent, isMain);
  };
  global.Component = (config) => { definition = config; };

  try {
    const componentPath = path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts");
    delete require.cache[componentPath];
    require(componentPath);
    return definition;
  } finally {
    Module._load = originalLoad;
    if (originalTsExtension) require.extensions[".ts"] = originalTsExtension;
    else delete require.extensions[".ts"];
    if (originalComponent) global.Component = originalComponent;
    else delete global.Component;
  }
}

test("growth inputs use WeChat decimal keyboard and preserve decimal intermediate values", () => {
  const quickWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.wxml"), "utf8");
  const recordsWxml = fs.readFileSync(path.join(rootDir, "src/miniprogram/pages/records/index.wxml"), "utf8");

  assert.match(quickWxml, /value="\{\{heightCm\}\}" type="digit" bindinput="onHeightInput"/);
  assert.match(recordsWxml, /value="\{\{editHeightCm\}\}" type="digit" bindinput="onEditHeightInput"/);

  const component = loadQuickRecordComponent();
  const context = {
    data: { heightCm: 50 },
    setData(patch) { Object.assign(this.data, patch); }
  };

  assert.equal(component.methods.onHeightInput.call(context, { detail: { value: "58." } }), "58.");
  assert.equal(context.data.heightCm, "58.");
  assert.equal(component.methods.onHeightInput.call(context, { detail: { value: "58.25" } }), "58.25");
  assert.equal(context.data.heightCm, "58.25");
});

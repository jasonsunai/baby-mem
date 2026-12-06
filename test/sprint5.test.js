const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

function readJson(relativePath) {
  return JSON.parse(read(relativePath));
}

test("Sprint 5 installs Vant Weapp and keeps DevTools npm build documented", () => {
  const packageJson = readJson("package.json");
  const packageLock = readJson("package-lock.json");
  const readme = read("README.md");

  assert.equal(packageJson.dependencies["@vant/weapp"], "^1.11.7");
  assert.equal(packageLock.packages["node_modules/@vant/weapp"].version, "1.11.7");
  assert.match(readme, /工具 -> 构建 npm/);
  assert.match(readme, /src\/miniprogram/);
});

test("Sprint 5 config maps root npm packages into miniprogramRoot", () => {
  const projectConfig = readJson("project.config.json");

  assert.equal(projectConfig.miniprogramRoot, "src/miniprogram/");
  assert.equal(projectConfig.setting.packNpmManually, true);
  assert.deepEqual(projectConfig.setting.packNpmRelationList, [
    {
      packageJsonPath: "./package.json",
      miniprogramNpmDistDir: "./src/miniprogram/"
    }
  ]);
});

test("Sprint 5 page json files register Vant components where needed", () => {
  const quickRecord = readJson("src/miniprogram/components/quick-record-sheet/index.json").usingComponents;
  const records = readJson("src/miniprogram/pages/records/index.json").usingComponents;
  const family = readJson("src/miniprogram/pages/mine/index.json").usingComponents;
  const member = readJson("src/miniprogram/pages/member/index.json").usingComponents;
  const onboarding = readJson("src/miniprogram/pages/onboarding/index.json").usingComponents;

  assert.equal(quickRecord["van-popup"], "@vant/weapp/popup/index");
  assert.equal(quickRecord["van-stepper"], "@vant/weapp/stepper/index");
  assert.equal(records["van-dialog"], "@vant/weapp/dialog/index");
  assert.equal(records["van-datetime-picker"], "@vant/weapp/datetime-picker/index");
  assert.equal(family["van-picker"], "@vant/weapp/picker/index");
  assert.equal(member["van-picker"], "@vant/weapp/picker/index");
  assert.equal(onboarding["van-picker"], "@vant/weapp/picker/index");
  assert.equal(onboarding["van-datetime-picker"], "@vant/weapp/datetime-picker/index");
});

test("Sprint 5 uses Vant feedback components instead of wx.showToast", () => {
  const pageFiles = [
    "src/miniprogram/pages/baby/index.ts",
    "src/miniprogram/pages/records/index.ts",
    "src/miniprogram/pages/mine/index.ts",
    "src/miniprogram/pages/member/index.ts",
    "src/miniprogram/pages/invite/index.ts",
    "src/miniprogram/pages/onboarding/index.ts"
  ];
  const combined = pageFiles.map(read).join("\n");
  const toastService = read("src/miniprogram/services/toast.ts");
  const dialogService = read("src/miniprogram/services/dialog.ts");
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const familyTs = read("src/miniprogram/pages/mine/index.ts");
  const memberTs = read("src/miniprogram/pages/member/index.ts");

  assert.doesNotMatch(combined, /wx\.showToast/);
  assert.match(combined, /services\/toast/);
  assert.match(toastService, /@vant\/weapp\/toast\/toast/);
  assert.match(toastService, /toastModule\.default \|\| toastModule/);
  assert.doesNotMatch(combined, /Toast\.fail is not a function/);
  assert.match(dialogService, /@vant\/weapp\/dialog\/dialog/);
  assert.match(dialogService, /dialogModule\.default \|\| dialogModule\.Dialog \|\| dialogModule/);
  assert.match(dialogService, /setDefaultOptions\(\{ zIndex: 2000 \}\)/);
  assert.match(dialogService, /dialog-equal-buttons/);
  assert.match(read("src/miniprogram/app.wxss"), /\.dialog-equal-buttons[\s\S]*flex: 0 0 50%/);
  assert.match(dialogService, /wx\.showModal/);
  assert.match(recordsTs, /services\/dialog/);
  assert.match(familyTs, /Dialog\.confirm/);
  assert.match(memberTs, /Dialog\.confirm/);
  assert.match(recordsTs, /Dialog\.confirm/);
});

test("Sprint 5 replaces common form and picker controls with Vant", () => {
  const babyWxml = read("src/miniprogram/pages/baby/index.wxml");
  const quickRecordWxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const familyWxml = read("src/miniprogram/pages/mine/index.wxml");
  const memberWxml = read("src/miniprogram/pages/member/index.wxml");
  const onboardingWxml = read("src/miniprogram/pages/onboarding/index.wxml");
  const combined = [babyWxml, quickRecordWxml, recordsWxml, familyWxml, memberWxml, onboardingWxml].join("\n");

  assert.doesNotMatch(combined, /<picker\b/);
  assert.doesNotMatch(combined, /radio-group/);
  assert.match(onboardingWxml, /van-datetime-picker/);
  assert.match(onboardingWxml, /van-picker/);
  assert.match(familyWxml, /van-picker/);
  assert.match(memberWxml, /van-picker/);
  assert.match(recordsWxml, /van-stepper/);
  assert.match(quickRecordWxml, /van-stepper/);
});

test("Sprint 5 moves quick record entry into Vant popup while keeping custom business cards", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const babyWxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const babyWxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");

  assert.match(recordsTs, /quickRecordVisible/);
  assert.match(recordsTs, /openQuickRecord/);
  assert.match(babyWxml, /添加记录/);
  assert.match(babyWxml, /<van-popup show="{{visible}}"/);
  assert.match(babyWxml, /breast-card/);
  assert.match(babyWxml, /bottle-card/);
  assert.match(babyWxml, /diaper-card/);
  assert.match(babyWxml, /sleep-card/);
  assert.match(babyWxss, /\.quick-section/);
  assert.match(babyWxss, /\.sleep-button/);
});

test("Sprint 5 establishes shared visual variables and UI usage rules", () => {
  const appWxss = read("src/miniprogram/app.wxss");
  const uiGuide = read("docs/UI_GUIDE.md");

  assert.match(appWxss, /--app-bg/);
  assert.match(appWxss, /--app-radius: 8rpx/);
  assert.match(appWxss, /\.soft-card/);
  assert.match(uiGuide, /优先使用 Vant/);
  assert.match(uiGuide, /允许自定义的业务 UI/);
  assert.match(uiGuide, /危险操作必须先二次确认/);
});

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

test("quick record sheet preserves all record flows and lifecycle cleanup", () => {
  const componentDir = "src/miniprogram/components/quick-record-sheet";
  for (const extension of ["ts", "wxml", "wxss", "json"]) {
    assert.ok(fs.existsSync(path.join(rootDir, componentDir, `index.${extension}`)));
  }

  const componentTs = read(`${componentDir}/index.ts`);
  const componentWxml = read(`${componentDir}/index.wxml`);
  const componentWxss = read(`${componentDir}/index.wxss`);
  const componentJson = JSON.parse(read(`${componentDir}/index.json`));
  for (const label of ["亲喂", "瓶喂", "尿片", "睡眠", "体重", "身高", "头围", "简记", "补剂", "AD", "D3", "益生菌", "DHA", "铁剂", "钙"]) {
    assert.match(componentWxml, new RegExp(label));
  }
  assert.doesNotMatch(componentWxml, /<text class="quick-title">其他<\/text>/);
  assert.match(componentWxml, /class="quick-icon supplement-icon"><view class="supplement-mark"><\/view>/);
  assert.doesNotMatch(componentWxml, /supplement-icon">✚/);
  assert.match(componentWxss, /\.supplement-mark::before/);
  assert.match(componentWxss, /\.supplement-mark::after/);
  assert.match(componentWxml, /data-delta="-10"/);
  assert.match(componentWxml, /data-delta="10"/);
  assert.match(componentWxml, /choosePoopPhoto/);
  assert.match(componentWxml, /poopPhotoTempPath/);
  assert.match(componentTs, /visible:\s*\{ type: Boolean, value: false \}/);
  assert.match(componentTs, /babySpaceId:\s*\{ type: String, value: "" \}/);
  assert.match(componentTs, /home:\s*\{ type: Object, value: null \}/);
  assert.match(componentTs, /if \(!this\.data\.visible\)/);
  assert.match(componentTs, /renderBreastTimer/);
  assert.match(componentTs, /startBreastTimer/);
  assert.match(componentTs, /startSleepTimer/);
  assert.match(componentTs, /detached\(\)[\s\S]*stopBreastTimer\(\)[\s\S]*stopSleepTimer\(\)/);
  assert.match(componentTs, /this\.triggerEvent\("saved", \{ record \}\)/);
  assert.match(componentTs, /this\.triggerEvent\("accessdenied"\)/);
  assert.match(componentTs, /this\.triggerEvent\("requirespace"\)/);
  assert.match(componentTs, /type: "other"/);
  assert.match(componentTs, /type: "supplement"/);
  assert.match(componentTs, /saveSupplement/);
  assert.match(componentTs, /"calcium"\]\.includes\(supplementType\)/);
  assert.match(componentWxml, /data-value="calcium" bindtap="setSupplementType">钙<\/view>/);
  assert.match(componentWxss, /\.supplement-options\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(componentWxss, /\.supplement-option\s*\{[^}]*height:\s*88rpx/);
  assert.match(componentTs, /OTHER_NOTE_REQUIRED|请填写记录内容/);
  assert.equal(componentJson.component, true);
  assert.equal(componentJson.usingComponents["van-slider"], "@vant/weapp/slider/index");
});

test("records page delegates quick writes to the component", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const recordsJson = JSON.parse(read("src/miniprogram/pages/records/index.json"));
  assert.match(recordsWxml, /<quick-record-sheet/);
  assert.match(recordsWxml, /bind:saved="onQuickRecordSaved"/);
  assert.equal(recordsJson.usingComponents["quick-record-sheet"], "../../components/quick-record-sheet/index");
  assert.doesNotMatch(recordsTs, /function resolveLastBreastSide/);
  assert.doesNotMatch(recordsTs, /saveBottleFeed\(\)|saveDiaper\(\)|finishBreastFeed\(\)|startSleep\(\)|createRecord/);
});

test("quick note places photo selection to the left of save in equal columns", () => {
  const wxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const wxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");
  assert.match(wxml, /class="other-actions">\s*<view [^>]*bindtap="chooseOtherPhoto">[^<]*<\/view>\s*<view [^>]*catchtap="saveOther">保存<\/view>/);
  assert.match(wxss, /\.other-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
});

test("quick note reserves a tappable photo slot beside the supplement card, with vaccine last", () => {
  const wxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const wxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");
  const cards = [...wxml.matchAll(/class="quick-section ([\w-]+)/g)].map((match) => match[1]);
  assert.deepEqual(cards.slice(4), ["other-card", "supplement-card", "weight-card", "height-card", "head-circumference-card", "vaccine-card"]);
  assert.doesNotMatch(wxml, /class="quick-stack"/);
  assert.match(wxss, /\.quick-grid\s*\{[^}]*align-items:\s*stretch/);
  assert.match(wxml, /<image wx:if="\{\{otherPhotoTempPath\}\}"[^>]*bindtap="previewPoopPhoto"/);
  assert.match(wxml, /<text wx:elif="\{\{otherPhotoFileId\}\}">已上传<\/text>/);
  assert.match(wxss, /\.other-photo-preview,\s*\.other-photo-placeholder\s*\{[^}]*width:\s*128rpx;[^}]*height:\s*128rpx/);
});

test("editing a note reserves equal action widths next to the thumbnail", () => {
  const wxml = read("src/miniprogram/pages/records/index.wxml");
  const wxss = read("src/miniprogram/pages/records/index.wxss");
  assert.match(wxml, /<view [^>]*bindtap="chooseEditNotePhoto"/);
  assert.match(wxss, /\.edit-note-photo-row\.has-photo\s*\{[^}]*grid-template-columns: 144rpx repeat\(2, minmax\(0, 1fr\)\)/);
});

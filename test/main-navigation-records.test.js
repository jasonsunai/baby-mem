const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(rootDir, relativePath), "utf8");
}

test("floating tabbar exposes charts, records and mine navigation states", () => {
  const componentDir = "src/miniprogram/components/floating-tabbar";
  for (const extension of ["ts", "wxml", "wxss", "json"]) {
    assert.ok(fs.existsSync(path.join(rootDir, componentDir, `index.${extension}`)));
  }

  const componentTs = read(`${componentDir}/index.ts`);
  const componentWxml = read(`${componentDir}/index.wxml`);
  const componentWxss = read(`${componentDir}/index.wxss`);
  assert.match(componentTs, /active:\s*\{\s*type:\s*String,\s*value:\s*"records"/);
  assert.match(componentTs, /this\.data\.active === "charts"/);
  assert.match(componentTs, /this\.data\.active === "records"/);
  assert.match(componentTs, /this\.data\.active === "mine"/);
  assert.match(componentTs, /this\.triggerEvent\("add"\)/);
  assert.match(componentTs, /wx\.switchTab\(\{ url: "\/pages\/mine\/index" \}\)/);
  assert.doesNotMatch(componentTs, /pages\/family\/index/);
  assert.match(componentWxml, />图表</);
  assert.match(componentWxml, />我的</);
  assert.match(componentWxml, /active === 'records' \? '添加' : '记录'/);
  assert.match(componentWxss, /env\(safe-area-inset-bottom\)/);
  assert.match(componentWxss, /box-sizing:\s*border-box/);
  assert.match(componentWxss, /\.tabbar-item::after,[\s\S]*\.tabbar-add::after[\s\S]*border:\s*0/);
});

test("charts is a data-backed growth and feeding tab page using the floating tabbar", () => {
  const pageDir = "src/miniprogram/pages/charts";
  for (const extension of ["ts", "wxml", "wxss", "json"]) {
    assert.ok(fs.existsSync(path.join(rootDir, pageDir, `index.${extension}`)));
  }

  const pageTs = read(`${pageDir}/index.ts`);
  const pageWxml = read(`${pageDir}/index.wxml`);
  const pageJson = JSON.parse(read(`${pageDir}/index.json`));
  assert.match(pageTs, /onShow\(\)/);
  assert.match(pageTs, /onShareAppMessage\(\)/);
  assert.match(pageTs, /onShareTimeline\(\)/);
  assert.match(pageTs, /path:\s*"\/pages\/charts\/index"/);
  assert.match(pageTs, /query:\s*""/);
  assert.match(pageTs, /wx\.hideTabBar\(\{ animation: false \}\)/);
  assert.match(pageTs, /listGrowthRecords/);
  assert.match(pageTs, /listRecordsByDate/);
  assert.match(pageWxml, /data-view="growth"/);
  assert.match(pageWxml, /data-view="feeding"/);
  assert.doesNotMatch(pageWxml, /图表功能后续提供/);
  assert.match(pageWxml, /<floating-tabbar active="charts"\s*\/>/);
  assert.equal(pageJson.navigationBarTitleText, "图表");
  assert.equal(pageJson.usingComponents["floating-tabbar"], "../../components/floating-tabbar/index");
  assert.equal(pageJson.usingComponents["growth-chart"], "../../components/growth-chart/index");
  assert.equal(pageJson.usingComponents["feeding-chart"], "../../components/feeding-chart/index");
});

test("records is the daily home with independent history loading and quick entry", () => {
  const pageDir = "src/miniprogram/pages/records";
  const pageTs = read(`${pageDir}/index.ts`);
  const pageWxml = read(`${pageDir}/index.wxml`);
  const pageWxss = read(`${pageDir}/index.wxss`);
  const pageJson = JSON.parse(read(`${pageDir}/index.json`));

  assert.match(pageTs, /getHome/);
  assert.match(pageTs, /listRecordsByDate/);
  assert.match(pageTs, /listRecordHistory/);
  assert.match(pageTs, /buildRecordDayGroups/);
  assert.match(pageTs, /collectAffectedDates/);
  assert.match(pageTs, /onReachBottom\(\)/);
  assert.match(pageTs, /loadMoreHistory/);
  assert.match(pageTs, /historyLoading/);
  assert.match(pageTs, /wx\.showShareMenu\(\{/);
  assert.match(pageTs, /menus:\s*\["shareAppMessage",\s*"shareTimeline"\]/);
  assert.match(pageTs, /onShareAppMessage\(\)/);
  assert.match(pageTs, /onShareTimeline\(\)/);
  assert.match(pageTs, /title:\s*"奇宝记｜轻松记录宝宝成长"/);
  assert.match(pageTs, /path:\s*"\/pages\/records\/index"/);
  assert.match(pageTs, /query:\s*""/);
  assert.doesNotMatch(pageTs, /path:\s*`[^`]*(babySpaceId|token)/);
  assert.doesNotMatch(pageTs, /quickDateRange/);
  assert.doesNotMatch(pageTs, /manualSheetVisible/);

  const profileIndex = pageWxml.indexOf("baby-profile");
  const lastIndex = pageWxml.indexOf("上次记录");
  const allIndex = pageWxml.indexOf("全部记录");
  const groupsIndex = pageWxml.indexOf("dayGroups");
  assert.ok(profileIndex >= 0 && profileIndex < lastIndex);
  assert.ok(lastIndex < allIndex && allIndex < groupsIndex);
  assert.match(pageWxml, /<floating-tabbar active="records"/);
  assert.match(pageWxml, /<quick-record-sheet/);
  assert.match(pageWxml, /filterSheetVisible/);
  assert.match(pageWxml, /bindtap="openRecordFilter"/);
  assert.match(pageWxml, /bindtap="toggleRecordFilter"/);
  assert.match(pageWxml, /class="record-icon care-icon \{\{record\.typeClass\}\}"><view class="care-mark"><\/view>/);
  assert.match(pageWxss, /\.record-supplement\.care-icon \.care-mark::before/);
  assert.match(pageWxss, /\.record-supplement\.care-icon \.care-mark::after/);
  assert.doesNotMatch(pageWxss, /\.record-supplement\.care-icon \.care-mark::after \{[\s\S]*rotate\(90deg\)/);
  assert.match(pageWxml, /class="filter-sheet-option \{\{item\.selected \? 'is-selected' : ''\}\}"/);
  assert.doesNotMatch(pageWxml, /filter-option-check/);
  assert.match(pageWxml, /class="filter-sheet-actions"/);
  assert.match(pageWxml, /class="filter-sheet-action filter-sheet-clear-button"[^>]*>清空/);
  assert.match(pageWxml, /class="filter-sheet-action filter-sheet-done"[^>]*>完成/);
  assert.doesNotMatch(pageWxml, /class="filter-sheet-clear"/);
  assert.doesNotMatch(pageWxml, /筛选类别/);
  assert.doesNotMatch(pageWxml, /class="record-filter-bar"/);
  assert.doesNotMatch(pageWxml, /日期范围/);
  assert.doesNotMatch(pageWxml, /补录/);
  assert.doesNotMatch(pageWxml, /pager/);
  assert.equal(pageJson.navigationBarTitleText, "记录");
  assert.equal(pageJson.usingComponents["floating-tabbar"], "../../components/floating-tabbar/index");
  assert.equal(pageJson.usingComponents["quick-record-sheet"], "../../components/quick-record-sheet/index");
});

test("app fallback title uses the 奇宝记 brand", () => {
  const appJson = JSON.parse(read("src/miniprogram/app.json"));
  assert.equal(appJson.window.navigationBarTitleText, "奇宝记");
});

test("member page keeps private invite sharing and mine keeps a generic share entry", () => {
  const pageTs = read("src/miniprogram/pages/member/index.ts");
  const mineTs = read("src/miniprogram/pages/mine/index.ts");
  assert.match(pageTs, /onShareAppMessage\(\)/);
  assert.match(pageTs, /if \(!invitePath\)/);
  assert.match(pageTs, /title:\s*"邀请你加入宝宝家庭"/);
  assert.match(pageTs, /path:\s*invitePath/);
  assert.match(pageTs, /path:\s*"\/pages\/records\/index"/);
  assert.match(mineTs, /onShareAppMessage\(\)[\s\S]*path: "\/pages\/records\/index"/);
  assert.match(pageTs, /onShareTimeline\(\)/);
  const timelineHandler = pageTs.slice(pageTs.indexOf("onShareTimeline()"), pageTs.indexOf("approve(event"));
  assert.match(timelineHandler, /title:\s*"奇宝记｜轻松记录宝宝成长"/);
  assert.match(timelineHandler, /query:\s*""/);
  assert.doesNotMatch(timelineHandler, /invitePath|inviteToken|babySpaceId/);
});

test("legacy baby page only redirects to the records tab", () => {
  const babyTs = read("src/miniprogram/pages/baby/index.ts");
  const babyWxml = read("src/miniprogram/pages/baby/index.wxml");
  const babyJson = JSON.parse(read("src/miniprogram/pages/baby/index.json"));
  assert.match(babyTs, /onLoad\(\)/);
  assert.match(babyTs, /wx\.switchTab\(\{ url: "\/pages\/records\/index" \}\)/);
  assert.doesNotMatch(babyTs, /services\//);
  assert.match(babyWxml, /正在进入记录页/);
  assert.equal(babyJson.navigationBarTitleText, "记录");
  assert.deepEqual(babyJson.usingComponents || {}, {});
});

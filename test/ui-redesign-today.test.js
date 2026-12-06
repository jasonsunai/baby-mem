const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
function read(relativePath) { return fs.readFileSync(path.join(rootDir, relativePath), "utf8"); }

test("records home follows the redesigned structure and quick-record controls", () => {
  const recordsTs = read("src/miniprogram/pages/records/index.ts");
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const recordsWxss = read("src/miniprogram/pages/records/index.wxss");
  const quickTs = read("src/miniprogram/components/quick-record-sheet/index.ts");
  const quickWxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const quickWxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");
  const homePresentation = read("src/miniprogram/utils/homePresentation.ts");
  const recordsJson = JSON.parse(read("src/miniprogram/pages/records/index.json"));
  const quickJson = JSON.parse(read("src/miniprogram/components/quick-record-sheet/index.json"));

  assert.equal(recordsJson.navigationBarTitleText, "记录");
  assert.equal(recordsJson.usingComponents["quick-record-sheet"], "../../components/quick-record-sheet/index");
  assert.equal(quickJson.usingComponents["van-slider"], "@vant/weapp/slider/index");
  assert.match(recordsTs, /buildHomeHeader/);
  assert.match(recordsTs, /buildLastRecords/);
  assert.match(recordsTs, /wx\.hideTabBar/);
  assert.match(recordsTs, /quickRecordVisible: false/);
  assert.match(recordsTs, /openQuickRecord/);
  assert.match(recordsTs, /editLastRecord/);
  assert.match(recordsTs, /openEditRecordFromRecord/);
  assert.match(homePresentation, /buildBreastFeedLastParts/);
  assert.match(homePresentation, /summaryTimeText/);
  assert.match(homePresentation, /summaryTotalText/);
  assert.match(homePresentation, /summaryOrderText/);
  assert.match(recordsWxml, /baby-profile/);
  assert.match(recordsWxml, /homeHeader\.monthAgeText/);
  assert.match(recordsWxml, /上次记录/);
  assert.match(recordsWxml, /lastRecords\.breastFeed/);
  assert.match(recordsWxml, /lastRecords\.bottleFeed/);
  assert.match(recordsWxml, /lastRecords\.sleep/);
  assert.match(recordsWxml, /lastRecords\.pee/);
  assert.match(recordsWxml, /lastRecords\.poop/);
  assert.match(recordsWxml, /全部记录/);
  assert.match(recordsWxml, /floating-tabbar active="records"/);
  assert.match(recordsWxml, /quick-record-sheet/);
  assert.match(recordsWxss, /grid-template-columns:\s*repeat\(5,\s*1fr\)/);
  assert.match(recordsWxss, /env\(safe-area-inset-bottom\)/);

  assert.match(quickTs, /resolveLastBreastSide/);
  assert.match(quickTs, /breastFeedOrder/);
  assert.match(quickTs, /BREAST_FEED_LONG_SECONDS/);
  assert.match(quickTs, /SLEEP_LONG_SECONDS/);
  assert.match(quickTs, /Math\.min\(240, Math\.max\(0/);
  assert.match(quickWxml, /添加记录/);
  assert.match(quickWxml, /quick-grid/);
  assert.match(quickWxml, /结束并保存/);
  assert.match(quickWxml, /lastBreastSide === 'left'/);
  assert.match(quickWxml, /lastBreastSide === 'right'/);
  assert.match(quickWxml, /van-slider/);
  assert.match(quickWxml, /bind:drag="onBottleAmountChange"/);
  assert.match(quickWxml, /<van-slider[^>]*step="10"/);
  assert.match(quickWxml, /bindinput="onBottleAmountInput"/);
  assert.match(quickWxml, /class="bottle-step" data-delta="-10"/);
  assert.match(quickWxml, /class="bottle-step" data-delta="10"/);
  assert.match(quickWxml, /瓶喂母乳/);
  assert.match(quickWxml, /data-type="pee"/);
  assert.match(quickWxml, /data-type="poop"/);
  assert.match(quickWxml, /data-type="both"/);
  assert.match(quickWxml, /diaper-time-trigger/);
  assert.match(quickWxml, /show="\{\{diaperTimePickerVisible\}\}"/);
  assert.match(quickWxss, /\.quick-grid/);
  assert.match(quickWxss, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(quickWxss, /\.breast-timers/);
  assert.match(quickWxss, /\.diaper-actions/);
  assert.match(quickWxss, /\.bottle-slider-row/);
  assert.match(quickWxss, /#4ba3e3/);
});

test("quick record last breast side badge only trusts breastFeedOrder", () => {
  const quickTs = read("src/miniprogram/components/quick-record-sheet/index.ts");
  const match = quickTs.match(/function resolveLastBreastSide[\s\S]*?\n}\n/);
  assert.ok(match);
  assert.match(match[0], /leftToRight[\s\S]*"right"/);
  assert.match(match[0], /rightToLeft[\s\S]*"left"/);
  assert.match(match[0], /leftOnly[\s\S]*"left"/);
  assert.match(match[0], /rightOnly[\s\S]*"right"/);
  assert.match(match[0], /return ""/);
  assert.doesNotMatch(match[0], /breastLeftDurationMinutes|breastRightDurationMinutes|durationMinutes/);
});

test("records page keeps one top-level Vant dialog host", () => {
  const recordsWxml = read("src/miniprogram/pages/records/index.wxml");
  const dialogHosts = recordsWxml.match(/<van-dialog\b[^>]*id="van-dialog"/g) || [];
  assert.equal(dialogHosts.length, 1);
  assert.ok(recordsWxml.indexOf("baby-profile") > recordsWxml.indexOf("<van-dialog"));
});

test("quick record async save handlers pass caught errors", () => {
  const quickTs = read("src/miniprogram/components/quick-record-sheet/index.ts");
  const displayStateItem = read("src/miniprogram/utils/homePresentation.ts").match(/type DisplayStateItem = \{[\s\S]*?\n\};/);
  assert.ok(displayStateItem);
  assert.match(displayStateItem[0], /summaryText: string/);
  assert.match(displayStateItem[0], /summaryTimeText: string/);
  assert.match(displayStateItem[0], /summaryTotalText: string/);
  assert.match(displayStateItem[0], /summaryOrderText: string/);
  assert.doesNotMatch(quickTs, /\.catch\(\(\) => this\.failSave\(error\)\)/);
  assert.match(quickTs, /\.catch\(\(error\) => this\.failSave\(error\)\)/);
});

test("home growth presentation keeps up to two decimals without trailing zeros", () => {
  const homePresentation = read("src/miniprogram/utils/homePresentation.ts");
  assert.match(homePresentation, /function formatMeasurement[\s\S]*Math\.round\(Number\(value \|\| 0\) \* 100\) \/ 100/);
  assert.match(homePresentation, /weightText:[\s\S]*formatMeasurement/);
  assert.match(homePresentation, /heightText:[\s\S]*formatMeasurement/);
  assert.match(homePresentation, /headCircumferenceText:[\s\S]*formatMeasurement/);
});

test("summary.getHome exposes today's separated care summary for records home", async () => {
  const summary = require("../src/cloudfunctions/summary/handler");
  const db = {
    collection(name) {
      const data = {
        users: [{ _id: "u_1", openid: "openid_1" }],
        babySpaces: [{ _id: "bs_1", babyName: "示例宝宝", birthday: "2026-06-14", avatarFileId: "", deletedAt: null }],
        members: [{ _id: "m_1", babySpaceId: "bs_1", userId: "u_1", status: "active", relation: "mother" }],
        records: [
          { _id: "r_breast", babySpaceId: "bs_1", type: "breastFeed", startTime: "2026-06-28T08:00:00.000Z", breastLeftDurationMinutes: 14, breastRightDurationMinutes: 16, breastFeedOrder: "rightToLeft", deletedAt: null },
          { _id: "r_bottle", babySpaceId: "bs_1", type: "bottleFeed", startTime: "2026-06-28T09:00:00.000Z", feedType: "formula", amountMl: 120, deletedAt: null },
          { _id: "r_both", babySpaceId: "bs_1", type: "diaper", diaperType: "both", startTime: "2026-06-28T10:00:00.000Z", deletedAt: null }
        ]
      };
      return {
        where(query) {
          return {
            limit(limitValue) { return { async get() { return { data: data[name].filter((item) => Object.entries(query).every(([key, value]) => item[key] === value)).slice(0, limitValue) }; } }; },
            async get() { return { data: data[name].filter((item) => Object.entries(query).every(([key, value]) => item[key] === value)) }; }
          };
        }
      };
    }
  };
  const main = summary.createMain({ db, getWXContext: () => ({ OPENID: "openid_1" }), today: () => "2026-06-28" });
  const result = await main({ action: "getHome", input: { babySpaceId: "bs_1" } });
  assert.equal(result.ok, true);
  assert.equal(result.data.currentState.lastBreastFeed._id, "r_breast");
  assert.equal(result.data.currentState.lastBreastFeed.breastFeedOrder, "rightToLeft");
  assert.equal(result.data.currentState.lastBreastFeed.detailLabel, "总30分钟 右16分钟->左14分钟");
  assert.equal(result.data.currentState.lastBottleFeed._id, "r_bottle");
  assert.deepEqual(result.data.todayCareSummary, { breastFeedCount: 1, breastFeedMinutes: 30, bottleFeedCount: 1, bottleAmountMl: 120, sleepMinutes: 0, sleepCount: 0, peeCount: 1, poopCount: 1 });
});

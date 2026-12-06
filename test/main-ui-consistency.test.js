const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(rootDir, file), "utf8");

test("records reuses main last-record and timeline visual structure", () => {
  const wxml = read("src/miniprogram/pages/records/index.wxml");
  const wxss = read("src/miniprogram/pages/records/index.wxss");
  assert.match(wxml, /state-row record-bottle\b/);
  assert.match(wxml, /class="diaper-photo-preview"/);
  assert.match(wxml, /class="record \{\{record\.typeClass\}\}"/);
  assert.match(wxml, /record-action-button edit-record-action \{\{submittingRecord \? 'is-disabled' : ''\}\}/);
  assert.match(wxml, /class="section-title today-section-title">上次记录<\/text>/);
  assert.match(wxss, /\.last-records\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*gap:\s*12rpx/);
  assert.match(wxss, /\.today-section-title\s*\{[^}]*margin:\s*28rpx 0 14rpx/);
  assert.match(wxss, /\.summary-card\s*\{[^}]*border-radius:\s*28rpx/);
  assert.match(wxss, /\.record\s*\{[^}]*grid-template-columns:\s*84rpx 34rpx 1fr/);
  assert.match(wxss, /\.record-weight\.care-icon \.care-mark\s*\{[^}]*width:\s*31rpx[^}]*height:\s*21rpx/);
  assert.match(wxss, /\.record-weight\.care-icon \.care-mark::before\s*\{/);
  assert.match(wxss, /\.record-weight\.care-icon \.care-mark::after\s*\{/);
  assert.match(wxss, /\.record-height\.care-icon \.care-mark\s*\{[^}]*width:\s*18rpx[^}]*height:\s*42rpx/);
  assert.match(wxss, /\.record-height\.care-icon \.care-mark::before\s*\{/);
  assert.match(wxss, /\.record-height\.care-icon \.care-mark::after\s*\{/);
  assert.match(wxss, /\.record-head-circumference\.care-icon \.care-mark\s*\{[^}]*width:\s*30rpx[^}]*height:\s*34rpx/);
  assert.match(wxss, /\.record-head-circumference\.care-icon \.care-mark::before\s*\{/);
  assert.match(wxss, /\.record-head-circumference\.care-icon \.care-mark::after\s*\{/);
  assert.doesNotMatch(wxss, /\.last-records\s*\{[^}]*grid-template-columns:/);
  assert.doesNotMatch(wxss, /\.summary-card\s*\{[^}]*border-radius:\s*24rpx/);
  assert.doesNotMatch(wxss, /\.record\s*\{[^}]*grid-template-columns:\s*92rpx 36rpx minmax\(0,\s*1fr\)/);
});

test("quick sheet reuses main visual controls", () => {
  const wxml = read("src/miniprogram/components/quick-record-sheet/index.wxml");
  const wxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");
  assert.match(wxml, /quick-icon care-icon care-icon-breast quick-breast-icon/);
  assert.match(wxml, /action-icon care-icon care-icon-pee/);
  assert.match(wxml, /action-icon dual-icon/);
  assert.match(wxml, /class="quick-button primary save-bottle/);
  assert.match(wxss, /\.quick-sheet\s*\{[^}]*max-height:\s*88vh/);
  assert.match(wxss, /\.quick-sheet\s*\{[^}]*padding:\s*18rpx 24rpx calc\(env\(safe-area-inset-bottom\) \+ 120rpx\)/);
  assert.match(wxss, /\.quick-sheet\s*\{[^}]*background:\s*#ffffff/);
  assert.match(wxss, /\.quick-grid\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test("quick sheet does not invent page section title styles", () => {
  const wxss = read("src/miniprogram/components/quick-record-sheet/index.wxss");
  assert.doesNotMatch(wxss, /\.section-title\s*\{/);
});

test("shared tabbar keeps main dimensions with new routes", () => {
  const wxml = read("src/miniprogram/components/floating-tabbar/index.wxml");
  const wxss = read("src/miniprogram/components/floating-tabbar/index.wxss");
  assert.match(wxml, /class="tabbar-add-icon"/);
  assert.match(wxml, /class="tabbar-text"/);
  assert.match(wxml, />图表</);
  assert.match(wxml, />我的</);
  assert.match(wxml, /\{\{active === 'records' \? '添加' : '记录'\}\}/);
  assert.match(wxss, /\.floating-tabbar\s*\{[^}]*right:\s*48rpx[^}]*bottom:\s*calc\(env\(safe-area-inset-bottom\) \+ 32rpx\)[^}]*left:\s*48rpx[^}]*display:\s*flex[^}]*height:\s*112rpx[^}]*padding:\s*10rpx/);
  assert.match(wxss, /\.floating-tabbar\s*\{[^}]*border:\s*1rpx solid rgba\(219, 234, 245, 0\.9\)[^}]*background:\s*rgba\(255, 255, 255, 0\.94\)[^}]*box-shadow:\s*0 18rpx 44rpx rgba\(31, 41, 51, 0\.12\)/);
  assert.match(wxss, /\.tabbar-item,\s*\.tabbar-add\s*\{[^}]*height:\s*92rpx[^}]*margin:\s*0[^}]*padding:\s*0[^}]*flex-direction:\s*column[^}]*flex:\s*1 1 0[^}]*background:\s*transparent/);
  assert.match(wxss, /\.tabbar-add\s*\{[^}]*flex-grow:\s*1\.12/);
  assert.match(wxss, /\.tabbar-add-icon\s*\{[^}]*width:\s*58rpx[^}]*height:\s*58rpx/);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes, createRequire } = require('node:module');
const test = require('node:test');
const root = path.resolve(__dirname, '..');
const flush = () => new Promise(resolve => setImmediate(resolve));
function setup(relative, overrides = {}) {
  const filename = path.join(root, 'src/miniprogram', relative);
  const app = { globalData: { defaultBabySpaceId: 'a', authReadyDone: true, session: {} } };
  let definition;
  const calls = [], notices = [];
  const stubs = {
    dialog: {}, authService: {}, currentBabySpace: { handleAccessDenied: () => false }, sessionBootstrap: {}, legalConsent: {}, cloudFile: {},
    logger: { createLogger: () => ({ info() {}, warn() {}, error() {} }) },
    toast: { show: text => notices.push(text), fail() {}, success() {} },
    babySpaceService: { listBabySpaces: async () => ({ babySpaces: [{ id: app.globalData.defaultBabySpaceId, name: '宝宝', birthday: '2026-01-01' }] }) },
    dataCache: { getCachedEntry: () => null },
    currentBabyPreference: { readPreferredBabySpaceId: () => app.globalData.defaultBabySpaceId, savePreferredBabySpaceId() {}, clearPreferredBabySpaceId() {} },
    memberService: { getFamilyOverview: async () => ({ members: [], joinRequests: [] }) },
    inviteService: { readInvite: () => null },
    summaryService: { getHome: async () => ({ currentState: { awakeState: 'sleeping' } }) },
    recordService: { createRecord: input => { calls.push(input); return Promise.resolve({ record: input }); } },
    ...overrides
  };
  vm.runInNewContext(stripTypeScriptTypes(fs.readFileSync(filename, 'utf8')), {
    require: request => stubs[request.split('/').pop()] || createRequire(filename)(fs.existsSync(path.resolve(path.dirname(filename), request + '.ts')) ? request + '.ts' : request),
    Page: value => { definition = value; }, Component: value => { definition = value; },
    getApp: () => app, wx: {}, console, setInterval, clearInterval, setTimeout, clearTimeout
  }, { filename });
  const context = { ...definition, ...definition.methods, data: structuredClone(definition.data), setData(patch) { Object.assign(this.data, patch); } };
  return { context, app, calls, notices };
}
test('babyList: baby details and current selection load without sleep status query', async () => {
  const requests = [];
  const { context, app } = setup('pages/babyList/index.ts', {
    babySpaceService: { listBabySpaces: async () => ({ babySpaces: [{ id: 'a', name: '安安', birthday: '2026-01-01' }, { id: 'b', name: '贝贝', birthday: '2026-02-01' }] }) },
    summaryService: { getHome: async id => { requests.push(id); return { currentState: { awakeState: 'sleeping' } }; } }
  });
  await context.reload();
  assert.equal(context.data.babySpaces.length, 2);
  assert.equal(context.data.babySpaces[0].name, '安安');
  assert.equal(context.data.babySpaces[0].active, true);
  assert.equal(context.data.babySpaces[0].statusText, undefined);
  assert.equal(context.data.babySpaces[0].statusClass, undefined);
  app.globalData.defaultBabySpaceId = 'b';
  await context.reload();
  assert.equal(context.data.babySpaces.find(space => space.active).id, 'b');
  assert.deepEqual(requests, []);
  const wxml = fs.readFileSync(path.join(root, 'src/miniprogram/pages/babyList/index.wxml'), 'utf8');
  assert.doesNotMatch(wxml, /status-badge|statusText|statusClass/);
});
test('mine: baby card does not request or show sleep status', async () => {
  const requests = [];
  const { context } = setup('pages/mine/index.ts', {
    summaryService: { getHome: async id => { requests.push(id); return { currentState: { awakeState: 'sleeping' } }; } }
  });
  await context.reload(); await flush();
  assert.equal(context.data.babySpaces.length, 1);
  assert.equal(context.data.babySpaces[0].statusText, undefined);
  assert.equal(context.data.babySpaces[0].statusClass, undefined);
  assert.deepEqual(requests, []);
});
test('bottle: exact integer input, immediate save, duplicate suppression and validation', async () => {
  const { context, calls, notices } = setup('components/quick-record-sheet/index.ts');
  context.ensureCanSave = () => 'a'; context.completeSave = () => {};
  context.onBottleAmountInput({ detail: { value: '123' } });
  assert.equal(context.data.bottleAmountMl, 123);
  context.saveBottleFeed(); context.saveBottleFeed();
  assert.equal(calls.length, 1); assert.equal(calls[0].amountMl, 123);
  context.data.savingAction = '';
  for (const value of ['', '0', '241', '-1', '1.5', 'abc', 'Infinity']) {
    context.onBottleAmountInput({ detail: { value } }); context.saveBottleFeed();
  }
  assert.equal(calls.length, 1); assert.equal(notices.length, 7);
  for (const value of ['1', '240']) {
    context.onBottleAmountInput({ detail: { value } }); context.saveBottleFeed(); context.data.savingAction = '';
  }
  assert.deepEqual(calls.map(call => call.amountMl), [123, 1, 240]);
});
test('bottle: slider, buttons and historical value keep draft synchronized without clamping history', () => {
  const { context } = setup('components/quick-record-sheet/index.ts');
  context.onBottleAmountInput({ detail: { value: '' } });
  context.onBottleAmountInput({ detail: { value: '123' } });
  context.stepBottleAmount({ currentTarget: { dataset: { delta: 10 } } });
  assert.equal(context.data.bottleAmountInput, '133');
  context.onBottleAmountChange({ detail: { value: 94 } });
  assert.equal(context.data.bottleAmountInput, '90');
  context.hydrateFromHome({ currentState: {}, recentRecords: [{ type: 'bottleFeed', amountMl: 280 }] });
  assert.equal(context.data.bottleAmountInput, '90'); // Background summary must not replace an in-progress edit.
  context.observers['visible,home'].call(context, false, { currentState: {}, recentRecords: [{ type: 'bottleFeed', amountMl: 280 }] });
  assert.equal(context.data.bottleAmountInput, '280');
  assert.equal(context.data.bottleAmountMl, 280);
});

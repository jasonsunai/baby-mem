#!/usr/bin/env node

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const compilerCandidates = [
  path.join(root, "node_modules/typescript/lib/typescript.js"),
  "/Applications/wechatwebdevtools.app/Contents/Resources/vsextensions/node_modules/typescript/lib/typescript.js"
];
const compilerPath = compilerCandidates.find((candidate) => fs.existsSync(candidate));
if (!compilerPath) throw new Error("TYPESCRIPT_COMPILER_NOT_FOUND: install TypeScript or WeChat DevTools");
const ts = require(compilerPath);

const calls = {
  create: [],
  update: [],
  dialog: [],
  pickerIndexes: [],
  pickerErrors: []
};
let dialogOutcome = "resolve";
let pickerRejects = false;
let updateRejects = false;

const babySpaceService = {
  createBabySpace(input) {
    calls.create.push(input);
    return Promise.resolve({ babySpace: { id: "created-baby" } });
  },
  updateBabySpace(id, patch) {
    calls.update.push({ id, patch });
    if (updateRejects) return Promise.reject(Object.assign(new Error("BABY_SPACE_UPDATE_UNCONFIRMED"), { code: "BABY_SPACE_UPDATE_UNCONFIRMED" }));
    return Promise.resolve({ babySpace: { id, ...patch } });
  },
  deleteBabySpace() {
    return Promise.resolve();
  },
  listBabySpaces() {
    return Promise.resolve({ babySpaces: [] });
  }
};
const dialog = {
  confirm(options) {
    calls.dialog.push(options);
    return dialogOutcome === "resolve" ? Promise.resolve() : Promise.reject("cancel");
  }
};
const toast = { show() {}, success() {}, fail() {} };
const logger = {
  info() {},
  warn(...args) {
    calls.pickerErrors.push(args);
  },
  error() {},
  debug() {}
};
const app = { globalData: {} };
let accessibleBaby = null;
let growthReadCalls = 0;
let pendingBabyResolve = null;
let deferBabyResolve = false;

function accessibleBabyResult() {
  const result = { babySpaceId: accessibleBaby?.id || "", babySpaces: accessibleBaby ? [accessibleBaby] : [], accessDenied: false };
  if (!deferBabyResolve) return Promise.resolve(result);
  return new Promise((resolve) => {
    pendingBabyResolve = () => resolve(result);
  });
}

function loadPage(relativePath) {
  const sourcePath = path.join(root, relativePath);
  const compiled = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
    fileName: sourcePath,
    reportDiagnostics: true
  });
  const errors = (compiled.diagnostics || []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
  assert.deepEqual(errors, []);
  let definition = null;
  const requireStub = (request) => {
    if (request.endsWith("babySpaceService")) return babySpaceService;
    if (request.endsWith("currentBabySpace")) {
      return {
        handleAccessDenied: () => false,
        noAccessibleBabyMessage: () => "暂无可访问的宝宝空间",
        resolveAccessibleBabySpace: accessibleBabyResult
      };
    }
    if (request.endsWith("recordService")) {
      return {
        listGrowthRecords() {
          growthReadCalls += 1;
          return Promise.resolve({
            records: [
              { _id: "w1", type: "weight", startTime: "2024-01-01T08:00:00.000Z", weightKg: 1.5 },
              { _id: "w2", type: "weight", startTime: "2024-02-01T08:00:00.000Z", weightKg: 2.2 }
            ]
          });
        },
        listRecordsByDate: () => Promise.resolve({ records: [] })
      };
    }
    if (request.endsWith("dialog")) return dialog;
    if (request.endsWith("toast")) return toast;
    if (request.endsWith("logger")) return { createLogger: () => logger };
    if (request.endsWith("currentBabyPreference")) {
      return { clearPreferredBabySpaceId() {}, readPreferredBabySpaceId: () => "", savePreferredBabySpaceId() {} };
    }
    if (request.endsWith("legalConsent")) return { navigateToLegalDocument() {} };
    if (request.endsWith("recordTimeline")) return { formatMonthDayAge: () => "0月0天" };
    if (request.startsWith("../../shared/domain/")) return require(path.resolve(path.dirname(sourcePath), request));
    return {};
  };
  vm.runInNewContext(compiled.outputText, {
    Page(value) {
      definition = value;
    },
    require: requireStub,
    getApp: () => app,
    wx: {
      nextTick(callback) {
        callback();
      },
      switchTab() {},
      hideTabBar() {},
      uploadFile() {},
      chooseMedia() {}
    },
    console,
    Date,
    Promise,
    setTimeout,
    clearTimeout
  }, { filename: sourcePath });
  assert.ok(definition && definition.data);
  return definition;
}

function pageInstance(definition) {
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(patch) {
      Object.assign(this.data, patch);
    },
    selectComponent() {
      return {
        setIndexes(indexes) {
          calls.pickerIndexes.push(indexes);
          if (pickerRejects) return Promise.reject(new Error("PICKER_SET_INDEXES_FAILED"));
          return undefined;
        }
      };
    },
    reload() {}
  };
}

function baby(id, gestationalAgeDays) {
  return {
    id,
    name: "安安",
    birthday: "2024-01-01",
    gender: "female",
    gestationalAgeDays,
    avatarFileId: "",
    avatarUrl: "",
    avatarText: "安",
    canManage: true,
    memberRole: "admin",
    active: true
  };
}

async function flushPromises() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

async function verifyOnboarding() {
  const page = pageInstance(loadPage("src/miniprogram/pages/onboarding/index.ts"));
  assert.equal(page.data.gestationalAgeType, "term");
  assert.equal(page.data.gestationalAgeWeeks, 40);
  assert.equal(page.data.gestationalAgeExtraDays, 0);
  assert.deepEqual(page.data.gestationalAgeColumns[0].values, ["37周", "38周", "39周", "40周", "41周", "42周"]);

  page.selectGestationalAgeType({ currentTarget: { dataset: { type: "preterm" } } });
  assert.equal(page.data.gestationalAgeWeeks, 36);
  assert.deepEqual(Array.from(page.data.gestationalAgeColumns[0].values), ["36周", "35周", "34周", "33周", "32周", "31周", "30周", "29周", "28周"]);
  page.onGestationalAgeConfirm({ detail: { value: ["28周", "6天"] } });
  assert.equal(page.data.gestationalAgeLabel, "早产 · 28周6天");
  page.openGestationalAgePicker();
  assert.deepEqual(Array.from(calls.pickerIndexes.pop()), [8, 6]);
  pickerRejects = true;
  const pickerErrorsBefore = calls.pickerErrors.length;
  page.openGestationalAgePicker();
  await flushPromises();
  assert.equal(calls.pickerErrors.length, pickerErrorsBefore + 1);
  pickerRejects = false;

  Object.assign(page.data, {
    babyName: "安安",
    birthday: "2024-01-01",
    gender: "female",
    creatorRelation: "mother",
    legalConsentAccepted: true,
    avatarFileId: "",
    submitting: false
  });
  page.onSubmit();
  await flushPromises();
  assert.equal(calls.create.at(-1).gestationalAgeDays, 202);

  page.selectGestationalAgeType({ currentTarget: { dataset: { type: "term" } } });
  assert.equal(page.data.gestationalAgeLabel, "足月 · 40周0天");
}

async function verifyEditor(relativePath) {
  const page = pageInstance(loadPage(relativePath));
  page.data.babySpaces = [baby("legacy", null)];
  page.openEditBaby({ currentTarget: { dataset: { id: "legacy" } } });
  assert.equal(page.data.editGestationalAgeOriginalDays, null);
  assert.equal(page.data.editGestationalAgeLabel, "足月 · 胎龄待补充（当前按40周计算）");

  page.selectEditGestationalAgeType({ currentTarget: { dataset: { type: "preterm" } } });
  page.onEditGestationalAgeConfirm({ detail: { value: ["32周", "3天"] } });
  assert.equal(page.data.editGestationalAgeLabel, "早产 · 32周3天");

  const updatesBeforeCancel = calls.update.length;
  dialogOutcome = "reject";
  page.saveBabyEdit();
  await flushPromises();
  assert.equal(calls.update.length, updatesBeforeCancel);

  dialogOutcome = "resolve";
  page.saveBabyEdit();
  await flushPromises();
  assert.equal(calls.update.at(-1).patch.gestationalAgeDays, 227);

  page.data.babySpaces = [baby("known", 224)];
  page.openEditBaby({ currentTarget: { dataset: { id: "known" } } });
  const dialogsBeforeUnchangedSave = calls.dialog.length;
  pickerRejects = true;
  const pickerErrorsBefore = calls.pickerErrors.length;
  page.openEditGestationalAgePicker();
  await flushPromises();
  assert.equal(calls.pickerErrors.length, pickerErrorsBefore + 1);
  pickerRejects = false;
  page.saveBabyEdit();
  await flushPromises();
  assert.equal(calls.dialog.length, dialogsBeforeUnchangedSave);
  assert.equal(Object.hasOwn(calls.update.at(-1).patch, "gestationalAgeDays"), false);

  page.openEditBaby({ currentTarget: { dataset: { id: "known" } } });
  updateRejects = true;
  const visibleBeforeFailure = page.data.editBabyVisible;
  const nameBeforeFailure = page.data.editBabyName;
  page.saveBabyEdit();
  await flushPromises();
  assert.equal(page.data.editBabyVisible, visibleBeforeFailure);
  assert.equal(page.data.editBabyName, nameBeforeFailure);
  updateRejects = false;
}

async function verifyChartsProfileRefresh() {
  const page = pageInstance(loadPage("src/miniprogram/pages/charts/index.ts"));
  accessibleBaby = baby("growth-baby", 224);
  app.globalData.defaultBabySpaceId = accessibleBaby.id;
  app.globalData.session = { defaultBabySpaceId: accessibleBaby.id, babySpaces: [accessibleBaby] };
  await page.resolveBabyAndLoad();
  await flushPromises();
  assert.equal(page.data.isPretermGrowth, true);
  assert.equal(page.data.growthXMode, "days");
  assert.equal(page.data.growthPoints[0].ageContext.pmaDays, 224);

  const growthReadsBeforeStandardSwitch = growthReadCalls;
  page.onGrowthStandardChange({ detail: { value: 1 } });
  assert.equal(page.data.activeGrowthStandard, "nhc");
  assert.equal(growthReadCalls, growthReadsBeforeStandardSwitch);

  accessibleBaby = baby("growth-baby", 227);
  app.globalData.session.babySpaces = [accessibleBaby];
  deferBabyResolve = true;
  const refreshed = page.resolveBabyAndLoad();
  assert.equal(page.data.growthPoints[0].ageContext.pmaDays, 227);
  assert.equal(page.data.isPretermGrowth, true);
  pendingBabyResolve();
  deferBabyResolve = false;
  await refreshed;

  accessibleBaby = baby("growth-baby", null);
  app.globalData.session.babySpaces = [accessibleBaby];
  deferBabyResolve = true;
  const legacyRefresh = page.resolveBabyAndLoad();
  assert.equal(page.data.isPretermGrowth, false);
  assert.equal(page.data.growthXMode, "month");
  pendingBabyResolve();
  deferBabyResolve = false;
  await legacyRefresh;
}

(async () => {
  await verifyOnboarding();
  await verifyEditor("src/miniprogram/pages/babyList/index.ts");
  await verifyEditor("src/miniprogram/pages/mine/index.ts");
  await verifyChartsProfileRefresh();
  console.log(JSON.stringify({
    compilerPath,
    createCalls: calls.create.length,
    updateCalls: calls.update.length,
    confirmationCalls: calls.dialog.length,
    pickerIndexChecks: calls.pickerIndexes.length,
    pickerRejectionChecks: calls.pickerErrors.length,
    growthReadCalls
  }));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

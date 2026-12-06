const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.resolve(__dirname, "..");
const componentPath = path.join(rootDir, "src/miniprogram/components/quick-record-sheet/index.ts");

function loadComponent({ confirm, createRecord, selectAndUploadNotePhoto, show = () => {}, fail = () => {} }) {
  const originalLoad = Module._load;
  const originalComponent = global.Component;
  let definition;
  Module._load = function load(request, parent, isMain) {
    if (parent?.filename !== componentPath) return originalLoad.call(this, request, parent, isMain);
    if (request === "../../services/recordService") return { createRecord, endSleep() {}, updateRecord() {} };
    if (request === "../../services/cloudFile") return { selectAndUploadNotePhoto };
    if (request === "../../services/currentBabySpace") return { handleAccessDenied() { return false; } };
    if (request === "../../services/logger") return { createLogger() { return { error() {} }; } };
    if (request === "../../services/dialog") return { confirm };
    if (request === "../../services/toast") return { fail, show, success() {} };
    if (request === "../../utils/recordTimeValidation") return require("../src/miniprogram/utils/recordTimeValidation.ts");
    if (request === "../../utils/breastFeedDuration") return require("../src/miniprogram/utils/breastFeedDuration.ts");
    return originalLoad.call(this, request, parent, isMain);
  };
  global.Component = (config) => { definition = config; };
  try {
    delete require.cache[require.resolve(componentPath)];
    require(componentPath);
  } finally {
    Module._load = originalLoad;
    if (originalComponent) global.Component = originalComponent;
    else delete global.Component;
  }
  return definition;
}

function createContext(definition) {
  const context = {
    data: {
      ...definition.data,
      babySpaceId: "baby-1",
      diaperDetailVisible: true,
      diaperDate: "2032-07-29",
      diaperTime: "20:10",
      diaperType: "pee"
    },
    events: [],
    setData(patch) { Object.assign(this.data, patch); },
    triggerEvent(name, detail) { this.events.push({ name, detail }); }
  };
  for (const [name, method] of Object.entries(definition.methods)) context[name] = method.bind(context);
  return context;
}

test("重复开始睡眠提示原记录时间，并恢复原记录的计时", async () => {
  const notices = [];
  const start = new Date(2026, 0, 20, 13, 20);
  let confirmation;
  const definition = loadComponent({
    createRecord() {
      return Promise.reject({ code: "SLEEP_ALREADY_OPEN", details: { recordId: "older-open", startTime: start.toISOString() } });
    },
    confirm(options) { confirmation = options; return Promise.reject("cancel"); },
    show(message) { notices.push(message); },
    fail(message) { assert.fail(message); }
  });
  const context = createContext(definition);

  try {
    await context.startSleep();
    assert.deepEqual(notices, ["2026-01-20 13:20 开始的睡眠还未结束"]);
    assert.equal(context.data.sleepRecordId, "older-open");
    assert.equal(context.data.sleepStartText, "2026-01-20 13:20");
    assert.equal(context.data.sleepActive, true);
    assert.equal(context.data.savingAction, "");
    assert.ok(context.data.sleepSeconds > 0);
    assert.deepEqual(context.events, []);

    await context.finishSleep();
    assert.match(confirmation.message, /2026-01-20 13:20 开始的睡眠已超过 16 小时/);
    assert.equal(context.data.sleepActive, true);
  } finally {
    definition.lifetimes.detached.call(context);
  }
});

test("旧云函数没返回睡眠时间时仍提示有未结束记录", async () => {
  const notices = [];
  const definition = loadComponent({
    createRecord() { return Promise.reject({ code: "SLEEP_ALREADY_OPEN" }); },
    show(message) { notices.push(message); },
    fail(message) { assert.fail(message); }
  });
  const context = createContext(definition);

  await context.startSleep();
  assert.deepEqual(notices, ["有睡眠未结束，请到记录页查看"]);
  assert.equal(context.data.sleepActive, false);
  assert.equal(context.data.savingAction, "");
});

test("quick diaper future-time cancel keeps the form and does not save", async () => {
  let createCount = 0;
  let confirmOptions;
  const definition = loadComponent({
    confirm(options) { confirmOptions = options; return Promise.reject("cancel"); },
    createRecord() { createCount += 1; return Promise.resolve({ record: {} }); }
  });
  const context = createContext(definition);

  await context.saveDiaper();

  assert.match(confirmOptions.message, /晚于当前时间/);
  assert.equal(createCount, 0);
  assert.equal(context.data.diaperDetailVisible, true);
  assert.equal(context.data.savingAction, "");
});

test("quick diaper future-time confirmation saves the selected time", async () => {
  let createInput;
  let confirmCount = 0;
  const definition = loadComponent({
    confirm() { confirmCount += 1; return Promise.resolve(); },
    createRecord(input) { createInput = input; return Promise.resolve({ record: { id: "diaper-future", ...input } }); }
  });
  const context = createContext(definition);

  await context.saveDiaper();

  assert.equal(confirmCount, 1);
  assert.equal(createInput.startTime, "2032-07-29T12:10:00.000Z");
  assert.equal(context.data.diaperDetailVisible, false);
});

test("quick note shows the selected photo before upload finishes and saves its file id", async () => {
  const fileId = "cloud://env/note-photos/baby-1/first.jpg";
  let selectPhoto;
  let finishUpload;
  let createInput;
  const definition = loadComponent({
    selectAndUploadNotePhoto(spaceId, onSelected) {
      assert.equal(spaceId, "baby-1");
      selectPhoto = onSelected;
      return new Promise((resolve) => { finishUpload = resolve; });
    },
    createRecord(input) { createInput = input; return Promise.resolve({ record: input }); }
  });
  const context = createContext(definition);
  context.setData({ otherNote: "  第一次翻身  " });

  const upload = context.chooseOtherPhoto();
  definition.observers.babySpaceId.call(context, "baby-1");
  selectPhoto("wxfile://first.jpg");
  assert.equal(context.data.otherPhotoTempPath, "wxfile://first.jpg");
  assert.equal(context.data.otherPhotoUploading, true);
  assert.equal(context.data.otherPhotoFileId, "");
  await context.saveOther();
  assert.equal(createInput, undefined);
  finishUpload({ fileId, tempPath: "wxfile://first.jpg" });
  await upload;
  definition.observers.babySpaceId.call(context, "baby-1");
  assert.equal(context.data.otherPhotoTempPath, "wxfile://first.jpg");
  assert.equal(context.data.otherPhotoUploading, false);

  await context.saveOther();
  assert.equal(createInput.note, "第一次翻身");
  assert.equal(createInput.notePhotoFileId, fileId);
  assert.equal(context.events.find((event) => event.name === "saved").detail.record.notePhotoUrl, "wxfile://first.jpg");
  assert.equal(context.data.otherPhotoTempPath, "");
  assert.equal(context.data.otherPhotoFileId, "");
});

test("switching baby spaces discards a pending note photo and aborts its upload", async () => {
  let selectPhoto;
  let finishUpload;
  const definition = loadComponent({
    selectAndUploadNotePhoto(_spaceId, onSelected) {
      selectPhoto = onSelected;
      return new Promise((resolve) => { finishUpload = resolve; });
    }
  });
  const context = createContext(definition);
  const upload = context.chooseOtherPhoto();
  definition.observers.babySpaceId.call(context, "baby-2");

  assert.equal(selectPhoto("wxfile://first.jpg"), false);
  finishUpload(null);
  await upload;
  assert.equal(context.data.otherPhotoTempPath, "");
  assert.equal(context.data.otherPhotoUploading, false);
});

test("a failed note photo upload keeps the preview, blocks save and retries the same file", async () => {
  const replacementPath = "wxfile://replacement.jpg";
  const replacementFileId = "cloud://env/note-photos/baby-1/replacement.jpg";
  let createInput;
  const definition = loadComponent({
    async selectAndUploadNotePhoto(_spaceId, onSelected, retryPath) {
      onSelected(replacementPath);
      if (retryPath) {
        assert.equal(retryPath, replacementPath);
        return { fileId: replacementFileId, tempPath: replacementPath };
      }
      throw new Error("照片上传失败，请重试");
    },
    createRecord(input) { createInput = input; return Promise.resolve({ record: input }); }
  });
  const context = createContext(definition);
  const fileId = "cloud://env/note-photos/baby-1/first.jpg";
  context.setData({ otherNote: "第一次翻身", otherPhotoFileId: fileId, otherPhotoTempPath: "wxfile://first.jpg" });

  await context.chooseOtherPhoto();
  assert.equal(context.data.otherPhotoTempPath, replacementPath);
  assert.equal(context.data.otherPhotoFileId, "");
  assert.equal(context.data.otherPhotoUploading, false);
  await context.saveOther();
  assert.equal(createInput, undefined);

  await context.chooseOtherPhoto();
  await context.saveOther();
  assert.equal(createInput.notePhotoFileId, replacementFileId);
});

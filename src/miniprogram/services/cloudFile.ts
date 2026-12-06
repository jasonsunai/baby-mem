const { getCached, invalidateCacheByPrefix } = require("./dataCache");
const { createLogger } = require("./logger");

const TEMP_FILE_URL_CACHE_TTL_MS = 30 * 60 * 1000;
const TEMP_FILE_URL_CACHE_VERSION = "v2";
const log = createLogger("cloudFile");

type CacheOptions = {
  forceRefresh?: boolean;
};

function unique(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)));
}

function tempFileUrlCacheKey(ids: string[]): string {
  return `cloudFile:tempUrl:${TEMP_FILE_URL_CACHE_VERSION}:${ids.join("|")}`;
}

function hasCompleteTempFileUrls(urls: Record<string, string>, ids: string[]): boolean {
  return ids.every((id) => Boolean(urls[id]));
}

function resolveTempFileUrlsUncached(ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) {
    return Promise.resolve({});
  }

  if (!wx.cloud || typeof wx.cloud.getTempFileURL !== "function") {
    log.warn("cloudFile.tempUrl.unavailable", "getTempFileURL unavailable", { count: ids.length });
    return Promise.resolve({});
  }

  return new Promise((resolve) => {
    const startedAt = Date.now();
    log.info("cloudFile.tempUrl.start", "resolve temp file urls start", { count: ids.length });
    wx.cloud!.getTempFileURL({
      fileList: ids,
      success: (res) => {
        const urls = (res.fileList || []).reduce((result, item) => {
          if (item.fileID && item.tempFileURL) {
            result[item.fileID] = item.tempFileURL;
          }
          return result;
        }, {} as Record<string, string>);
        log.info("cloudFile.tempUrl.ok", "resolve temp file urls ok", { count: ids.length, resolvedCount: Object.keys(urls).length, durationMs: Date.now() - startedAt });
        if (!hasCompleteTempFileUrls(urls, ids)) {
          log.warn("cloudFile.tempUrl.incomplete", "resolve temp file urls incomplete", { count: ids.length, resolvedCount: Object.keys(urls).length, durationMs: Date.now() - startedAt });
        }
        resolve(urls);
      },
      fail: () => {
        log.warn("cloudFile.tempUrl.failed", "resolve temp file urls failed", { count: ids.length, durationMs: Date.now() - startedAt });
        resolve({});
      }
    });
  });
}

function resolveTempFileUrls(fileIds: string[], options: CacheOptions = {}): Promise<Record<string, string>> {
  const ids = unique(fileIds).sort();
  if (ids.length === 0) {
    return Promise.resolve({});
  }

  return getCached<Record<string, string>>(
    tempFileUrlCacheKey(ids),
    TEMP_FILE_URL_CACHE_TTL_MS,
    () => resolveTempFileUrlsUncached(ids),
    {
      ...options,
      shouldCache: (urls: Record<string, string>) => hasCompleteTempFileUrls(urls, ids)
    }
  );
}

function invalidateTempFileUrlCache() {
  invalidateCacheByPrefix("cloudFile:tempUrl:");
  log.info("cloudFile.tempUrl.invalidate", "temp file url cache invalidated");
}

async function chooseNotePhotoPath(): Promise<string> {
  const sourcePath = await new Promise<string>((resolve, reject) => {
    wx.chooseMedia({
      count: 1,
      mediaType: ["image"],
      sourceType: ["album", "camera"],
      success: (result) => {
        const path = result.tempFiles?.[0]?.tempFilePath;
        if (path) resolve(path);
        else reject(new Error("没有选择照片"));
      },
      fail: (error) => {
        const detail = error as { errMsg?: string } | undefined;
        if (/\bcancel\b/i.test(detail?.errMsg || "")) resolve("");
        else {
          log.warn("cloudFile.notePhoto.chooseFailed", "note photo selection failed", { error });
          reject(new Error("照片选择失败"));
        }
      }
    });
  });
  if (!sourcePath || !wx.compressImage) return sourcePath;

  const compressImage = wx.compressImage;
  return new Promise<string>((resolve) => {
    compressImage.call(wx, {
      src: sourcePath,
      quality: 82,
      success: (result) => resolve(result.tempFilePath || sourcePath),
      fail: () => resolve(sourcePath)
    });
  });
}

async function selectAndUploadNotePhoto(
  babySpaceId: string,
  onSelected: (tempPath: string) => void | false,
  retryPath = ""
): Promise<{ fileId: string; tempPath: string } | null> {
  const cloud = wx.cloud;
  if (!cloud) throw new Error("云开发未初始化，无法上传照片");

  // Like diaper photos, the preview and upload use the same compressed file.
  const filePath = retryPath || await chooseNotePhotoPath();
  if (!filePath || onSelected(filePath) === false) return null;

  const cloudPath = `note-photos/${encodeURIComponent(babySpaceId)}/${Date.now()}-${Math.random().toString(16).slice(2)}.jpg`;
  return new Promise((resolve, reject) => {
    cloud.uploadFile({
      cloudPath,
      filePath,
      success: (result) => {
        if (result.fileID) resolve({ fileId: result.fileID, tempPath: filePath });
        else reject(new Error("照片上传失败，请重试"));
      },
      fail: (error) => {
        log.warn("cloudFile.notePhoto.uploadFailed", "note photo upload failed", { error });
        reject(new Error("照片上传失败，请重试"));
      }
    });
  });
}

module.exports = {
  invalidateTempFileUrlCache,
  resolveTempFileUrls,
  selectAndUploadNotePhoto
};

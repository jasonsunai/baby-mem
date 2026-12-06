declare const wx: {
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, data: unknown): void;
  cloud?: {
    init(options: { env?: string; traceUser?: boolean }): void;
    callFunction(options: {
      name: string;
      data?: Record<string, unknown>;
      success?: (res: { result: unknown; requestID?: string }) => void;
      fail?: (error: { errMsg?: string; message?: string; requestID?: string }) => void;
    }): void;
    uploadFile(options: {
      cloudPath: string;
      filePath: string;
      success?: (res: { fileID: string }) => void;
      fail?: (error: unknown) => void;
    }): void;
    getTempFileURL(options: {
      fileList: string[];
      success?: (res: { fileList: Array<{ fileID: string; tempFileURL: string; status?: number; errMsg?: string }> }) => void;
      fail?: (error: unknown) => void;
    }): void;
  };
  chooseMedia(options: {
    count: number;
    mediaType: string[];
    sourceType: string[];
    success?: (res: { tempFiles: Array<{ tempFilePath: string }> }) => void;
    fail?: (error: unknown) => void;
  }): void;
  compressImage?(options: {
    src: string;
    quality?: number;
    success?: (res: { tempFilePath: string }) => void;
    fail?: (error: unknown) => void;
  }): void;
  setClipboardData(options: {
    data: string;
    success?: () => void;
    fail?: (error: unknown) => void;
  }): void;
  showToast(options: { title: string; icon?: "success" | "error" | "loading" | "none" }): void;
  previewImage(options: { current?: string; urls: string[] }): void;
  requirePrivacyAuthorize?(options: {
    success?: () => void;
    fail?: (error: { errMsg?: string; message?: string }) => void;
  }): void;
  onNeedPrivacyAuthorization?(listener: (resolve: (result: { event: "agree" | "disagree"; buttonId?: string }) => void) => void): void;
  offNeedPrivacyAuthorization?(listener: (resolve: (result: { event: "agree" | "disagree"; buttonId?: string }) => void) => void): void;
  getRealtimeLogManager?(): {
    info(...args: unknown[]): void;
    warn(...args: unknown[]): void;
    error(...args: unknown[]): void;
    setFilterMsg?(msg: string): void;
    addFilterMsg?(msg: string): void;
  };
  showModal(options: {
    title: string;
    content: string;
    confirmText?: string;
    cancelText?: string;
    success?: (res: { confirm: boolean; cancel: boolean }) => void;
    fail?: (error: unknown) => void;
  }): void;
  switchTab(options: { url: string }): void;
  navigateTo(options: { url: string }): void;
  hideTabBar?(options?: { animation?: boolean }): void;
};

declare const __wxConfig:
  | {
      envVersion?: "develop" | "trial" | "release";
    }
  | undefined;

declare function App(options: Record<string, unknown>): void;

declare function Page(options: Record<string, unknown>): void;

declare function Component(options: any): void;

declare function getApp(): {
  globalData: Record<string, unknown>;
};

declare function require(path: string): any;

declare const module: {
  exports: Record<string, unknown>;
};

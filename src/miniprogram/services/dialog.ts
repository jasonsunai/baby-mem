const dialogModule = require("@vant/weapp/dialog/dialog");
const Dialog = dialogModule.default || dialogModule.Dialog || dialogModule;

// 页面内的 van-popup 默认也是 100；确认框必须高于编辑、快捷记录等底部弹层。
if (Dialog && typeof Dialog.setDefaultOptions === "function") {
  Dialog.setDefaultOptions({ zIndex: 2000 });
}

type ConfirmOptions = {
  title?: string;
  message?: string;
  confirmButtonText?: string;
  cancelButtonText?: string;
  className?: string;
};

type AlertOptions = {
  title?: string;
  message?: string;
  confirmButtonText?: string;
};

function alert(options: AlertOptions) {
  if (Dialog && typeof Dialog.alert === "function") {
    return Dialog.alert(options);
  }

  return new Promise((resolve, reject) => {
    wx.showModal({
      title: options.title || "",
      content: options.message || "",
      confirmText: options.confirmButtonText || "我知道了",
      showCancel: false,
      success(result) {
        resolve(result);
      },
      fail(error) {
        reject(error);
      }
    });
  });
}

function confirm(options: ConfirmOptions) {
  const dialogOptions = {
    ...options,
    className: ` ${options.className || ""} dialog-equal-buttons`
  };

  if (Dialog && typeof Dialog.confirm === "function") {
    return Dialog.confirm(dialogOptions);
  }

  return new Promise((resolve, reject) => {
    wx.showModal({
      title: options.title || "",
      content: options.message || "",
      confirmText: options.confirmButtonText || "确认",
      cancelText: options.cancelButtonText || "取消",
      success(result) {
        if (result.confirm) {
          resolve(result);
          return;
        }

        reject("cancel");
      },
      fail(error) {
        reject(error);
      }
    });
  });
}

module.exports = {
  alert,
  confirm
};

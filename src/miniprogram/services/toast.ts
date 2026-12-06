const toastModule = require("@vant/weapp/toast/toast");
const Toast = toastModule.default || toastModule;

function show(message: string, type?: "success" | "fail" | "loading") {
  if (typeof Toast === "function") {
    Toast(type ? { type, message } : message);
    return;
  }

  wx.showToast({
    title: message,
    icon: type === "success" ? "success" : "none"
  });
}

function success(message: string) {
  show(message, "success");
}

function fail(message: string) {
  show(message, "fail");
}

module.exports = {
  fail,
  show,
  success
};

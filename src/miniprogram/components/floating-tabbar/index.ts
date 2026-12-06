Component({
  properties: {
    active: { type: String, value: "records" }
  },
  methods: {
    goCharts() {
      if (this.data.active === "charts") return;
      wx.switchTab({ url: "/pages/charts/index" });
    },
    handleCenter() {
      if (this.data.active === "records") {
        this.triggerEvent("add");
        return;
      }
      wx.switchTab({ url: "/pages/records/index" });
    },
    goMine() {
      if (this.data.active === "mine") return;
      wx.switchTab({ url: "/pages/mine/index" });
    }
  }
});

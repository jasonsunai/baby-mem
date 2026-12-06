type AxisConfig = { min: number; max: number; step: number; decimals: number };
type RangePoint = { min: number | null; max: number | null; avg: number | null };
type SeriesConfig = { key: string; color: string; rangeColor?: string; axis: "left" | "right"; offset: number; points: Array<RangePoint | null> };
type ChartModel = {
  days: Array<{ date: string; dateLabel: string }>;
  series: SeriesConfig[];
  axes: { left: AxisConfig; right?: AxisConfig | null };
};

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function tickLabel(value: number, axis: AxisConfig): string {
  if (axis.decimals > 0) return String(Number(value.toFixed(axis.decimals)));
  return String(Math.round(value));
}

Component({
  properties: {
    model: { type: Object, value: null },
    ariaLabel: { type: String, value: "最近七天统计图表" }
  },
  observers: {
    model() {
      this.scheduleDraw();
    }
  },
  lifetimes: {
    ready() {
      this.scheduleDraw();
    }
  },
  pageLifetimes: {
    show() {
      this.scheduleDraw();
    },
    resize() {
      this.scheduleDraw();
    }
  },
  methods: {
    scheduleDraw() {
      if (!this._readyDrawScheduled) {
        this._readyDrawScheduled = true;
        wx.nextTick(() => {
          this._readyDrawScheduled = false;
          this.draw();
        });
      }
    },
    draw() {
      wx.createSelectorQuery()
        .in(this)
        .select(".chart-canvas")
        .fields({ node: true, size: true })
        .exec((result) => {
          const target = result && result[0];
          if (!target || !target.node || !target.width || !target.height) return;
          const canvas = target.node;
          const context = canvas.getContext("2d");
          const dpr = wx.getSystemInfoSync().pixelRatio || 1;
          canvas.width = Math.round(target.width * dpr);
          canvas.height = Math.round(target.height * dpr);
          context.setTransform(dpr, 0, 0, dpr, 0, 0);
          this.drawChart(context, target.width, target.height);
        });
    },
    drawChart(context, width, height) {
      const model = this.data.model as ChartModel | null;
      const days = (model && model.days) || [];
      const seriesList = (model && model.series) || [];
      const leftAxis = (model && model.axes && model.axes.left) || { min: 0, max: 4, step: 1, decimals: 0 };
      const rightAxis = model && model.axes && model.axes.right ? model.axes.right : null;
      const left = 34;
      const right = rightAxis ? 38 : 12;
      const top = 14;
      const bottom = 34;
      const plotWidth = Math.max(1, width - left - right);
      const plotHeight = Math.max(1, height - top - bottom);
      const columnWidth = plotWidth / Math.max(1, days.length);
      const x = (index: number) => left + columnWidth * (index + 0.5);
      const y = (value: number, axis: AxisConfig) => top + (axis.max - value) / (axis.max - axis.min || 1) * plotHeight;

      context.clearRect(0, 0, width, height);
      context.font = "10px sans-serif";
      context.textBaseline = "middle";

      for (let value = leftAxis.min; value <= leftAxis.max + 1e-9; value += leftAxis.step) {
        const lineY = y(value, leftAxis);
        context.strokeStyle = "#DDEAF3";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, lineY);
        context.lineTo(width - right, lineY);
        context.stroke();
        context.fillStyle = "#7B8794";
        context.textAlign = "right";
        context.fillText(tickLabel(value, leftAxis), left - 6, lineY);
      }

      if (rightAxis) {
        context.fillStyle = "#7B8794";
        context.textAlign = "left";
        for (let value = rightAxis.min; value <= rightAxis.max + 1e-9; value += rightAxis.step) {
          context.fillText(tickLabel(value, rightAxis), width - right + 5, y(value, rightAxis));
        }
      }

      days.forEach((day, index) => {
        const centerX = x(index);
        context.strokeStyle = "rgba(219,234,245,.6)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(centerX, top);
        context.lineTo(centerX, height - bottom);
        context.stroke();
        context.fillStyle = "#7B8794";
        context.textAlign = "center";
        context.fillText(day.dateLabel || String(day.date || "").slice(5), centerX, height - 16);
      });

      for (const series of seriesList) {
        const axis = series.axis === "right" && rightAxis ? rightAxis : leftAxis;
        const seriesX = (index: number) => x(index) + (Number(series.offset) || 0) * 12;
        const points = series.points || [];

        context.save();
        context.lineCap = "round";
        context.lineJoin = "round";

        const linePath = () => {
          context.beginPath();
          let lineOpen = false;
          points.forEach((point, index) => {
            if (!point || !finite(point.avg)) {
              lineOpen = false;
              return;
            }
            const px = seriesX(index);
            const py = y(point.avg, axis);
            if (!lineOpen) {
              context.moveTo(px, py);
              lineOpen = true;
            } else {
              context.lineTo(px, py);
            }
          });
        };
        linePath();
        context.strokeStyle = "rgba(255,255,255,.85)";
        context.lineWidth = 5;
        context.stroke();
        linePath();
        context.strokeStyle = series.color;
        context.lineWidth = 2.2;
        context.stroke();

        context.globalAlpha = 0.42;
        context.lineWidth = 2;
        context.strokeStyle = series.rangeColor || series.color;
        points.forEach((point, index) => {
          if (!point || !finite(point.max) || !finite(point.min)) return;
          const px = seriesX(index);
          const topY = y(point.max, axis);
          const bottomY = y(point.min, axis);
          context.beginPath();
          context.moveTo(px, topY);
          context.lineTo(px, bottomY);
          context.moveTo(px - 5.5, topY);
          context.lineTo(px + 5.5, topY);
          context.moveTo(px - 5.5, bottomY);
          context.lineTo(px + 5.5, bottomY);
          context.stroke();
        });
        context.globalAlpha = 1;

        points.forEach((point, index) => {
          if (!point || !finite(point.avg)) return;
          context.beginPath();
          context.arc(seriesX(index), y(point.avg, axis), 4, 0, Math.PI * 2);
          context.fillStyle = "#FFFFFF";
          context.fill();
          context.strokeStyle = series.color;
          context.lineWidth = 2.2;
          context.stroke();
        });
        context.restore();
      }
    }
  }
});

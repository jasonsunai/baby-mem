function roundedRect(context, x, y, width, height, radius) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + safeRadius, y);
  context.lineTo(x + width - safeRadius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  context.lineTo(x + width, y + height - safeRadius);
  context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  context.lineTo(x + safeRadius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  context.lineTo(x, y + safeRadius);
  context.quadraticCurveTo(x, y, x + safeRadius, y);
  context.closePath();
  context.fill();
}

function drawDrop(context, x, y) {
  context.save();
  context.translate(x, y);
  context.fillStyle = "#08BFC8";
  context.beginPath();
  context.moveTo(0, -6);
  context.bezierCurveTo(-5, -1, -6, 2, -4, 5);
  context.bezierCurveTo(-2, 8, 3, 8, 5, 4);
  context.bezierCurveTo(6, 1, 4, -2, 0, -6);
  context.fill();
  context.strokeStyle = "rgba(255,255,255,.72)";
  context.lineWidth = 1.2;
  context.beginPath();
  context.moveTo(-2, 0);
  context.quadraticCurveTo(-3, 2, -2, 3);
  context.stroke();
  context.restore();
}

function drawPoop(context, x, y) {
  context.save();
  context.translate(x, y);
  context.fillStyle = "#F6C343";
  for (const ellipse of [[0, 3, 6, 3.5], [0, -1, 4.2, 3.5], [1, -4, 2.5, 2.2]]) {
    context.beginPath();
    context.ellipse(ellipse[0], ellipse[1], ellipse[2], ellipse[3], 0, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

function drawLineSeries(context, points, color) {
  if (!points.length) return;
  const drawPath = () => {
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (let index = 1; index < points.length; index += 1) {
      context.lineTo(points[index].x, points[index].y);
    }
  };

  context.save();
  context.lineCap = "round";
  context.lineJoin = "round";
  drawPath();
  context.strokeStyle = "rgba(255,255,255,.9)";
  context.lineWidth = 5;
  context.stroke();
  drawPath();
  context.strokeStyle = color;
  context.lineWidth = 2.2;
  context.stroke();

  context.fillStyle = color;
  context.strokeStyle = "#FFFFFF";
  context.lineWidth = 1.3;
  for (const point of points) {
    context.beginPath();
    context.arc(point.x, point.y, 3.6, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
  context.restore();
}

Component({
  properties: {
    days: { type: Array, value: [] },
    layers: { type: Object, value: { sleep: true, feed: true, diaper: true } },
    sleepAxis: { type: Object, value: { min: 0, max: 24, step: 1 } },
    milkAxis: { type: Object, value: { min: 0, max: 4, step: 1 } },
    ariaLabel: { type: String, value: "最近七天喂养时间分布" }
  },
  observers: {
    "days, layers, sleepAxis, milkAxis": function () {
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
      const days = (this.data.days || []) as Array<any>;
      const layers = this.data.layers as { sleep: boolean; feed: boolean; diaper: boolean };
      const sleepOnly = layers.sleep && !layers.feed && !layers.diaper;
      const feedOnly = !layers.sleep && layers.feed && !layers.diaper;
      const left = 34;
      const right = sleepOnly || feedOnly ? 48 : 12;
      const top = 14;
      const bottom = 34;
      const plotWidth = Math.max(1, width - left - right);
      const plotHeight = Math.max(1, height - top - bottom);
      const columnWidth = plotWidth / Math.max(1, days.length);
      const y = (minute) => top + (1440 - minute) / 1440 * plotHeight;
      const intervalRect = (start, end) => {
        const startY = y(start);
        const endY = y(end);
        return { top: Math.min(startY, endY), height: Math.max(3, Math.abs(endY - startY)) };
      };
      const x = (index) => left + columnWidth * (index + 0.5);
      context.clearRect(0, 0, width, height);
      context.font = "10px sans-serif";
      context.textBaseline = "middle";

     for (let hour = 0; hour <= 24; hour += 1) {
        const lineY = y(hour * 60);
        context.strokeStyle = hour % 2 === 0 ? "#DDEAF3" : "rgba(221,234,243,.5)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(left, lineY);
        context.lineTo(width - right, lineY);
        context.stroke();
        if (hour % 2 === 0) {
          context.fillStyle = "#7B8794";
          context.textAlign = "right";
          context.fillText(String(hour).padStart(2, "0"), left - 6, lineY);
        }
      }

      days.forEach((day, index) => {
        const centerX = x(index);
        context.strokeStyle = "rgba(219,234,245,.6)";
        context.beginPath();
        context.moveTo(centerX, top);
        context.lineTo(centerX, height - bottom);
        context.stroke();
        context.fillStyle = "#7B8794";
        context.textAlign = "center";
        context.fillText(day.dateLabel || day.date.slice(5), centerX, height - 16);

       if (layers.sleep) {
        context.fillStyle = "#6C5CE7";
        for (const segment of day.sleep || []) {
           const rect = intervalRect(segment.start, segment.end);
           roundedRect(context, centerX - Math.min(9, columnWidth * .27), rect.top, Math.min(18, columnWidth * .54), rect.height, 5);
         }
       }
      if (layers.feed) {
       context.fillStyle = "#E11D48";
       for (const segment of day.breast || []) {
         const rect = intervalRect(segment.start, segment.end);
         roundedRect(context, centerX - 3.5, rect.top, 7, Math.max(4, rect.height), 3.5);
       }
       context.fillStyle = "#F59E0B";
       for (const point of day.bottle || []) {
           context.beginPath();
           context.arc(centerX, y(point.minute), 4, 0, Math.PI * 2);
           context.fill();
         }
       }
        if (layers.diaper) {
          for (const diaper of day.diapers || []) {
            const markerY = y(diaper.minute);
            if (diaper.type === "pee" || diaper.type === "both") drawDrop(context, centerX + (diaper.type === "both" ? -4 : 0), markerY);
            if (diaper.type === "poop" || diaper.type === "both") drawPoop(context, centerX + (diaper.type === "both" ? 5 : 0), markerY);
          }
        }
      });

      const clampY = (value) => Math.max(top, Math.min(height - bottom, value));
      if (sleepOnly && days.length) {
        const axis = this.data.sleepAxis as { min: number; max: number; step: number };
        const totalY = (hours) => top + (axis.max - hours) / (axis.max - axis.min || 1) * plotHeight;
        const points = days.map((day, index) => ({
          x: x(index),
          y: clampY(totalY(Number(day.sleepMinutes || 0) / 60))
        }));
        drawLineSeries(context, points, "#DC2626");
        context.fillStyle = "#7B8794";
        context.textAlign = "left";
        for (let value = axis.min; value <= axis.max; value += axis.step) {
          if (value % 2 !== 0) continue;
          context.fillText(`${value}h`, width - right + 5, totalY(value));
        }
      }

      if (feedOnly && days.length) {
        const axis = this.data.milkAxis as { min: number; max: number; step: number };
        const milkY = (value) => top + (axis.max - value) / (axis.max - axis.min || 1) * plotHeight;
        const breastPoints = days.map((day, index) => {
          const scaledHours = Number(day.breastMinutes || 0) / 60 * 10;
          return { x: x(index), y: clampY(y(scaledHours * 60)) };
        });
        const bottlePoints = days.map((day, index) => ({
          x: x(index),
          y: clampY(milkY(Number(day.bottleMl || 0)))
        }));
        drawLineSeries(context, breastPoints, "#1D4ED8");
        drawLineSeries(context, bottlePoints, "#0EA5E9");

        context.fillStyle = "#7B8794";
        context.textAlign = "left";
        for (let value = axis.min; value <= axis.max + 1e-9; value += axis.step) {
          const label = String(Number(value.toFixed(1)));
          context.fillText(`${label}ml`, width - right + 5, milkY(value));
        }
      }
    }
  }
});

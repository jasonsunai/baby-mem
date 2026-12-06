type StandardCurve = {
  z: number;
  label: string;
  color: string;
  points: Array<{ monthAge?: number; axisPositionDays?: number; value: number }>;
};

type CurveEndLabel = {
  label: string;
  color: string;
  x: number;
  y: number;
};

function fillRoundRect(context, x, y, width, height, radius) {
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

Component({
  properties: {
    points: { type: Array, value: [] },
    standards: { type: Array, value: [] },
    maxMonth: { type: Number, value: 6 },
    xMode: { type: String, value: "month" },
    maxDays: { type: Number, value: 0 },
    xTicks: { type: Array, value: [] },
    boundaries: { type: Array, value: [] },
    unit: { type: String, value: "" },
    ariaLabel: { type: String, value: "成长曲线" }
  },
  observers: {
    "points, standards, maxMonth, xMode, maxDays, xTicks, boundaries, unit": function () {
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
    drawCurveEndLabels(context, standards: StandardCurve[], x, y, width, right, axisValue) {
      const items = standards
        .map((curve): CurveEndLabel | null => {
          const point = curve.points[curve.points.length - 1];
          return point ? {
            label: curve.label,
            color: curve.color,
            x: Math.min(width - right + 5, x(axisValue(point)) + 5),
            y: y(point.value)
          } : null;
        })
        .filter((item): item is CurveEndLabel => Boolean(item));

      context.save();
      context.font = "bold 9px sans-serif";
      context.textAlign = "left";
      context.textBaseline = "middle";
      for (const item of items) {
        context.fillStyle = item.color;
        context.fillText(item.label, item.x, item.y);
      }
      context.restore();
    },
    drawChart(context, width, height) {
      const standards = (this.data.standards || []) as StandardCurve[];
      const points = (this.data.points || []) as Array<{ monthAge?: number; axisPositionDays?: number; value: number }>;
      const isDayAxis = this.data.xMode === "days";
      const axisValue = (point) => isDayAxis ? Number(point.axisPositionDays || 0) : Number(point.monthAge || 0);
      const values = points.map((point) => point.value);
      standards.forEach((curve) => curve.points.forEach((point) => values.push(point.value)));
      context.clearRect(0, 0, width, height);
      if (!values.length) return;

      const left = 42;
      const right = 54;
      const top = 18;
      const bottom = isDayAxis ? 54 : 34;
      const plotWidth = Math.max(1, width - left - right);
      const plotHeight = Math.max(1, height - top - bottom);
      const rawMin = Math.min(...values);
      const rawMax = Math.max(...values);
      const padding = Math.max((rawMax - rawMin) * 0.08, 0.5);
      const yMin = rawMin - padding;
      const yMax = rawMax + padding;
      const maxMonth = Math.max(6, Number(this.data.maxMonth) || 6);
      const maxAxis = isDayAxis ? Math.max(1, Number(this.data.maxDays) || 1) : maxMonth;
      const x = (position) => left + Math.max(0, Math.min(maxAxis, position)) / maxAxis * plotWidth;
      const y = (value) => top + (yMax - value) / (yMax - yMin || 1) * plotHeight;

      context.font = "10px sans-serif";
      context.textBaseline = "middle";
      context.strokeStyle = "#DDEAF3";
      context.fillStyle = "#7B8794";
      context.lineWidth = 1;
      for (let index = 0; index <= 5; index += 1) {
        const value = yMin + (yMax - yMin) * index / 5;
        const lineY = y(value);
        context.beginPath();
        context.moveTo(left, lineY);
        context.lineTo(width - right, lineY);
        context.stroke();
        context.textAlign = "right";
        context.fillText(value.toFixed(value >= 20 ? 0 : 1), left - 7, lineY);
      }

      if (isDayAxis) {
        const ticks = (this.data.xTicks || []) as Array<{ axisPositionDays: number; label: string }>;
        for (const tick of ticks) {
          const lineX = x(tick.axisPositionDays);
          context.beginPath();
          context.moveTo(lineX, top);
          context.lineTo(lineX, height - bottom);
          context.stroke();
          context.save();
          context.translate(lineX - 2, height - bottom + 8);
          context.rotate(-Math.PI / 4);
          context.textAlign = "right";
          context.textBaseline = "middle";
          context.font = "8px sans-serif";
          context.fillText(tick.label, 0, 0);
          context.restore();
        }
      } else {
        const labelStep = maxMonth > 18 ? 6 : maxMonth > 8 ? 3 : 1;
        for (let month = 0; month <= maxMonth; month += labelStep) {
          const lineX = x(month);
          context.beginPath();
          context.moveTo(lineX, top);
          context.lineTo(lineX, height - bottom);
          context.stroke();
          context.textAlign = "center";
          context.fillText(`${month}月`, lineX, height - 16);
        }
      }

      const boundaries = (this.data.boundaries || []) as Array<{ axisPositionDays: number; label: string }>;
      boundaries.forEach((boundary, index) => {
        const lineX = x(boundary.axisPositionDays);
        context.save();
        context.strokeStyle = "#7B8794";
        context.fillStyle = "#52606D";
        context.setLineDash([3, 3]);
        context.beginPath();
        context.moveTo(lineX, top);
        context.lineTo(lineX, height - bottom);
        context.stroke();
        context.font = "bold 8px sans-serif";
        context.textAlign = index % 2 === 0 ? "left" : "right";
        context.fillText(boundary.label, lineX + (index % 2 === 0 ? 3 : -3), top + 6 + index * 10);
        context.restore();
      });

      for (const curve of standards) {
        context.save();
        context.strokeStyle = curve.color || "#A9B7C3";
        context.lineWidth = curve.z === 0 ? 1.8 : 1;
        if (curve.z !== 0) context.setLineDash([4, 4]);
        context.beginPath();
        curve.points.forEach((point, index) => {
          const px = x(axisValue(point));
          const py = y(point.value);
          if (index === 0) context.moveTo(px, py);
          else context.lineTo(px, py);
        });
        context.stroke();
        context.restore();
      }

      this.drawCurveEndLabels(
        context,
        standards,
        x,
        y,
        width,
        right,
        axisValue
      );

      if (points.length) {
        context.save();
        context.strokeStyle = "#2F8FE1";
        context.fillStyle = "#2F8FE1";
        context.lineWidth = 2.5;
        context.lineJoin = "round";
        context.lineCap = "round";
        context.beginPath();
        points.forEach((point, index) => {
          if (index === 0) context.moveTo(x(axisValue(point)), y(point.value));
          else context.lineTo(x(axisValue(point)), y(point.value));
        });
        context.stroke();
        for (const point of points) {
          context.beginPath();
          context.arc(x(axisValue(point)), y(point.value), 3.5, 0, Math.PI * 2);
          context.fill();
          context.strokeStyle = "#FFFFFF";
          context.lineWidth = 1.5;
          context.stroke();
        }
        const latest = points[points.length - 1];
        const label = `${Number(latest.value).toFixed(1)}${this.data.unit}`;
        context.font = "bold 10px sans-serif";
        const labelWidth = context.measureText(label).width + 12;
        const labelX = Math.min(width - right - labelWidth / 2, Math.max(left + labelWidth / 2, x(axisValue(latest))));
        const labelY = Math.max(top + 10, y(latest.value) - 15);
        context.fillStyle = "#2F8FE1";
        fillRoundRect(context, labelX - labelWidth / 2, labelY - 9, labelWidth, 18, 8);
        context.fillStyle = "#FFFFFF";
        context.textAlign = "center";
        context.fillText(label, labelX, labelY);
        context.restore();
      }
    }
  }
});

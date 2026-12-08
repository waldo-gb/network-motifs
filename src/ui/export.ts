// Export helpers: PNG snapshots of uPlot charts (white background + title + legend).
import type uPlot from 'uplot';
import { downloadBlob } from './dom';

export interface LegendItem {
  label: string;
  color: string;
  dash?: number[];
  width?: number;
}

export function exportPlotPng(u: uPlot, title: string, legend: LegendItem[], filename: string): void {
  const src = u.ctx.canvas;
  const ratio = src.width / Math.max(1, u.width);
  const pad = 14 * ratio;
  const titleH = 28 * ratio;
  const rowH = 20 * ratio;

  // lay out legend items in rows
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = `${12 * ratio}px system-ui, sans-serif`;
  const swatch = 26 * ratio;
  const gap = 18 * ratio;
  const maxW = src.width;
  const rows: { item: LegendItem; x: number }[][] = [[]];
  let x = 0;
  for (const item of legend) {
    const w = swatch + 6 * ratio + measure.measureText(item.label).width;
    if (x > 0 && x + w > maxW) {
      rows.push([]);
      x = 0;
    }
    rows[rows.length - 1].push({ item, x });
    x += w + gap;
  }
  const legendH = legend.length ? rows.length * rowH + 6 * ratio : 0;

  const out = document.createElement('canvas');
  out.width = Math.round(src.width + 2 * pad);
  out.height = Math.round(titleH + src.height + legendH + 2 * pad);
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out.width, out.height);

  ctx.fillStyle = '#1d1f23';
  ctx.font = `600 ${15 * ratio}px system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.fillText(title, pad, pad + titleH / 2);

  ctx.drawImage(src, pad, pad + titleH);

  ctx.font = `${12 * ratio}px system-ui, sans-serif`;
  let y = pad + titleH + src.height + 6 * ratio + rowH / 2;
  for (const row of rows) {
    for (const { item, x: ix } of row) {
      const x0 = pad + ix;
      ctx.save();
      ctx.strokeStyle = item.color;
      ctx.lineWidth = (item.width ?? 2) * ratio;
      ctx.setLineDash((item.dash ?? []).map((d) => d * ratio));
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x0 + swatch, y);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#1d1f23';
      ctx.fillText(item.label, x0 + swatch + 6 * ratio, y);
    }
    y += rowH;
  }

  out.toBlob((blob) => {
    if (blob) downloadBlob(blob, filename);
  }, 'image/png');
}

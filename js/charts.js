// Dependency-free SVG charts (works offline, tiny, touch-friendly).

let uidN = 0;
const nid = (p) => `${p}${++uidN}`;

/** Smooth path through points (Catmull-Rom → cubic Bézier). */
function curve(pts, move = true) {
  if (!pts.length) return '';
  let d = `${move ? 'M' : 'L'}${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

/**
 * Line/area chart of {t, v, i} points (value and invested capital).
 * opts: { height, axes, band, fmtY, fmtX, onHover(point|null) }
 */
export function lineChart(el, points, opts = {}) {
  const { height = 170, axes = false, band = false, fmtY = String, fmtX = String, onHover } = opts;
  if (!points.length) {
    el.innerHTML = '<div class="chart-empty">Not enough data for this period</div>';
    return;
  }
  const W = Math.max(el.clientWidth || 340, 200);
  const H = height;
  const padL = 6, padR = axes ? 50 : 6, padT = 8, padB = axes ? 20 : 6;

  const t0 = points[0].t, t1 = points[points.length - 1].t;
  let lo = Math.min(...points.map((p) => Math.min(p.v, p.i)));
  let hi = Math.max(...points.map((p) => Math.max(p.v, p.i)));
  if (hi === lo) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.1;
  lo -= pad; hi += pad;

  const X = (t) => t0 === t1
    ? padL + (W - padL - padR) / 2
    : padL + ((t - t0) / (t1 - t0)) * (W - padL - padR);
  const Y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);

  const vPts = points.map((p) => [X(p.t), Y(p.v)]);
  const iPts = points.map((p) => [X(p.t), Y(p.i)]);
  const gA = nid('ga');

  let fill = '';
  if (points.length > 1) {
    if (band) {
      fill = `${curve(vPts)} ${curve([...iPts].reverse(), false)} Z`;
    } else {
      fill = `${curve(vPts)} L${vPts[vPts.length - 1][0].toFixed(1)},${H - padB} L${vPts[0][0].toFixed(1)},${H - padB} Z`;
    }
  }

  const markers = points.map((point, index) => `<circle class="line-point" data-point-index="${index}"
    cx="${X(point.t)}" cy="${Y(point.v)}" r="4.5"
    ${onHover ? `tabindex="0" role="button" aria-pressed="false" aria-label="${escapeSvg(`${fmtX(point.t)}: ${fmtY(point.v)}`)}"` : ''}/>`
  ).join('');

  let grid = '';
  if (axes) {
    for (let k = 0; k < 3; k++) {
      const v = lo + ((hi - lo) * (k + 0.5)) / 3;
      const y = Y(v);
      grid += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="grid"/>`;
      grid += `<text x="${W - padR + 6}" y="${y + 3.5}" class="axis">${fmtY(v)}</text>`;
    }
    for (let k = 0; k < 4; k++) {
      const p = points[Math.round((k * (points.length - 1)) / 3)];
      const anchor = k === 0 ? 'start' : k === 3 ? 'end' : 'middle';
      grid += `<text x="${X(p.t)}" y="${H - 4}" text-anchor="${anchor}" class="axis">${fmtX(p.t)}</text>`;
    }
  }

  el.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="${onHover ? 'group' : 'img'}" aria-label="Portfolio value over time">
      <defs>
        <linearGradient id="${gA}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="${band ? '#16834A' : '#57B875'}" stop-opacity="${band ? 0.45 : 0.35}"/>
          <stop offset="1" stop-color="${band ? '#57B875' : '#57B875'}" stop-opacity="${band ? 0.12 : 0}"/>
        </linearGradient>
      </defs>
      ${grid}
      ${fill ? `<path d="${fill}" fill="url(#${gA})"/>` : ''}
      <path d="${curve(iPts)}" class="line-invested"/>
      <path d="${curve(vPts)}" class="line-value"/>
      ${markers}
    </svg>`;

  if (!onHover) return;
  const svg = el.querySelector('svg');
  const pointMarkers = [...svg.querySelectorAll('.line-point')];
  let selectedIndex = -1;
  const showPoint = (index) => {
    pointMarkers.forEach((marker, markerIndex) => {
      marker.classList.toggle('is-active', markerIndex === index);
      marker.classList.toggle('is-selected', markerIndex === selectedIndex);
      marker.setAttribute('aria-pressed', String(markerIndex === selectedIndex));
    });
    onHover(index < 0 ? null : points[index]);
  };
  pointMarkers.forEach((marker, index) => {
    const restoreSelection = () => showPoint(selectedIndex);
    marker.addEventListener('pointerenter', () => showPoint(index));
    marker.addEventListener('pointerleave', restoreSelection);
    marker.addEventListener('focus', () => showPoint(index));
    marker.addEventListener('blur', restoreSelection);
    marker.addEventListener('click', () => {
      selectedIndex = selectedIndex === index ? -1 : index;
      showPoint(index);
    });
    marker.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        selectedIndex = selectedIndex === index ? -1 : index;
        showPoint(index);
      }
    });
  });
  svg.addEventListener('pointerleave', () => showPoint(-1));
}

/** Interactive donut with a legend and selected-slice details. */
export function interactiveDonut(el, items, {
  total,
  selectedId,
  fmtMoney,
  fmtPercent,
  chartLabel = 'Portfolio allocation by asset type',
  emptyText = 'No allocation data available.',
  onSelect = () => {},
} = {}) {
  if (!items.length) {
    el.innerHTML = `<div class="chart-empty">${escapeSvg(emptyText)}</div>`;
    return;
  }

  const shareOf = (item) => item.share;
  const size = 220, center = size / 2, radius = 78, stroke = 24;
  const gap = items.filter((item) => shareOf(item) > 0).length > 1 ? 0.8 : 0;
  let offset = 0;
  const arcs = items.map((item, index) => {
    const share = shareOf(item);
    if (share <= 0) return '';
    const length = share * 100;
    const arc = `<circle class="allocation-donut-slice" data-allocation-index="${index}"
      cx="${center}" cy="${center}" r="${radius}" pathLength="100" fill="none"
      stroke="${escapeSvg(item.color)}" stroke-width="${stroke}"
      stroke-dasharray="${Math.max(length - gap, 0.2)} 100" stroke-dashoffset="${-offset}"
      transform="rotate(-90 ${center} ${center})" tabindex="0" role="button" aria-pressed="false"
      aria-label="${escapeSvg(`${item.name}: ${fmtMoney(item.value)}, ${fmtPercent(share)}`)}">
      <title>${escapeSvg(`${item.name}: ${fmtMoney(item.value)} · ${fmtPercent(share)}`)}</title>
    </circle>`;
    offset += length;
    return arc;
  }).join('');
  const selectedIndex = items.findIndex((item) => item.assetId === selectedId);
  const legend = items.map((item, index) => {
    const share = shareOf(item);
    return `<button type="button" class="allocation-legend-item" data-allocation-index="${index}"
      aria-pressed="false" style="--allocation-color:${escapeSvg(item.color)}">
      <i aria-hidden="true"></i><span class="allocation-legend-name">${escapeSvg(item.name)}</span>
      <b class="allocation-legend-share num">${escapeSvg(fmtPercent(share))}</b>
    </button>`;
  }).join('');

  el.innerHTML = `<div class="allocation-chart-layout">
    <div class="allocation-donut">
      <svg class="allocation-donut-svg" viewBox="0 0 ${size} ${size}" role="group" aria-label="${escapeSvg(chartLabel)}">
        ${arcs}
      </svg>
      <div class="allocation-donut-center" aria-live="polite">
        <span class="allocation-center-label">Total portfolio</span>
        <b class="allocation-center-value num">${escapeSvg(fmtMoney(total))}</b>
      </div>
    </div>
    <div class="allocation-chart-legend">${legend}</div>
  </div>`;

  const selectable = [...el.querySelectorAll('[data-allocation-index]')];
  const centerLabel = el.querySelector('.allocation-center-label');
  const centerValue = el.querySelector('.allocation-center-value');
  const selected = { index: selectedIndex };
  const showAllocation = (index) => {
    if (index < 0) {
      centerLabel.textContent = 'Total portfolio';
      centerLabel.removeAttribute('title');
      centerValue.textContent = fmtMoney(total);
      return;
    }
    const item = items[index];
    centerLabel.textContent = item.name;
    centerLabel.removeAttribute('title');
    centerValue.textContent = fmtMoney(item.value);
  };
  const setHighlight = (index) => {
    selectable.forEach((element) => {
      const active = Number(element.dataset.allocationIndex) === index;
      element.classList.toggle('is-highlighted', active);
    });
  };
  const setSelection = (index) => {
    selected.index = index;
    selectable.forEach((element) => {
      const active = Number(element.dataset.allocationIndex) === index;
      element.setAttribute('aria-pressed', String(active));
    });
    setHighlight(index);
    showAllocation(index);
    onSelect(items[index].assetId);
  };
  showAllocation(selected.index);
  selectable.forEach((element) => {
    const active = Number(element.dataset.allocationIndex) === selected.index;
    element.setAttribute('aria-pressed', String(active));
  });
  setHighlight(selected.index);

  selectable.forEach((element) => {
    const index = Number(element.dataset.allocationIndex);
    element.addEventListener('pointerenter', () => {
      setHighlight(index);
    });
    element.addEventListener('pointerleave', () => {
      setHighlight(selected.index);
    });
    element.addEventListener('focus', () => {
      setHighlight(index);
    });
    element.addEventListener('blur', () => {
      setHighlight(selected.index);
    });
    element.addEventListener('click', () => setSelection(index));
    element.addEventListener('keydown', (event) => {
      if (element.classList.contains('allocation-donut-slice') &&
        (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        setSelection(index);
      }
    });
  });
}

/** Vertical bars for monthly values: items [{label, v}] */
export function bars(el, items, { height = 160, fmtY = String, ariaLabel = 'Monthly values' } = {}) {
  const W = Math.max(el.clientWidth || 340, 200);
  const H = height, padL = 4, padR = 50, padT = 8, padB = 20;
  const max = Math.max(0, ...items.map((i) => i.v));
  const min = Math.min(0, ...items.map((i) => i.v));
  const span = max - min || 1;
  const Y = (v) => padT + (1 - (v - min) / span) * (H - padT - padB);
  const bw = (W - padL - padR) / items.length;
  const zero = Y(0);
  const grad = nid('bar');
  let out = '';
  for (let k = 0; k < 3; k++) {
    const v = min + (span * (k + 0.5)) / 3;
    out += `<line x1="${padL}" x2="${W - padR}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/>
            <text x="${W - padR + 6}" y="${Y(v) + 3.5}" class="axis">${fmtY(v)}</text>`;
  }
  items.forEach((it, i) => {
    const x = padL + i * bw + bw * 0.18;
    const w = bw * 0.64;
    const y = Y(Math.max(it.v, 0));
    const h = Math.max(Math.abs(Y(it.v) - zero), it.v === 0 ? 0 : 1);
    out += `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${it.v >= 0 ? `url(#${grad})` : '#C94F57'}"/>`;
    if (i % 2 === (items.length % 2 === 0 ? 1 : 0)) {
      out += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="axis">${it.label}</text>`;
    }
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${ariaLabel}">
    <defs><linearGradient id="${grad}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16834A"/><stop offset="1" stop-color="#57B875"/></linearGradient></defs>
    ${out}</svg>`;
}

const monthlySelections = new Map();

const escapeSvg = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;',
}[char]));

function attachMonthlySelection(el, svg, items, fmtValue) {
  const chartId = el.id;
  const selectBar = (index, seriesKey) => {
    const item = items[index];
    const series = item?.series.find((entry) => entry.key === seriesKey);
    if (!series) return;
    monthlySelections.set(chartId, { monthLabel: item.monthLabel, seriesKey });
    svg.querySelectorAll('.monthly-bar').forEach((bar) => {
      const selected = Number(bar.dataset.monthIndex) === index && bar.dataset.seriesKey === seriesKey;
      bar.classList.toggle('selected', selected);
    });
    svg.querySelectorAll('.monthly-bar-hit').forEach((bar) => {
      const selected = Number(bar.dataset.monthIndex) === index && bar.dataset.seriesKey === seriesKey;
      bar.setAttribute('aria-pressed', String(selected));
    });

    let detail = el.querySelector(':scope > .chart-selection');
    if (!detail) {
      detail = document.createElement('div');
      detail.className = 'chart-selection';
      detail.setAttribute('role', 'status');
      detail.setAttribute('aria-live', 'polite');
      el.append(detail);
    }
    detail.replaceChildren();
    const copy = document.createElement('div');
    copy.className = 'chart-selection-copy';
    const month = document.createElement('strong');
    month.textContent = item.monthLabel;
    const value = document.createElement('span');
    value.textContent = `${series.label}: ${fmtValue(series.value)}`;
    copy.append(month, value);
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'chart-selection-dismiss';
    dismiss.setAttribute('aria-label', 'Dismiss selected monthly value');
    dismiss.textContent = '×';
    dismiss.addEventListener('click', () => {
      monthlySelections.delete(chartId);
      svg.querySelectorAll('.monthly-bar').forEach((bar) => {
        bar.classList.remove('selected');
      });
      svg.querySelectorAll('.monthly-bar-hit').forEach((bar) => {
        bar.setAttribute('aria-pressed', 'false');
      });
      detail.remove();
    });
    detail.append(copy, dismiss);
  };

  svg.addEventListener('click', (event) => {
    const bar = event.target.closest?.('.monthly-bar-hit');
    if (bar) selectBar(Number(bar.dataset.monthIndex), bar.dataset.seriesKey);
  });
  svg.addEventListener('keydown', (event) => {
    const bar = event.target.closest?.('.monthly-bar-hit');
    if (bar && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      selectBar(Number(bar.dataset.monthIndex), bar.dataset.seriesKey);
    }
  });
  const saved = monthlySelections.get(chartId);
  if (saved) {
    const index = items.findIndex((item) =>
      item.monthLabel === saved.monthLabel && item.series.some((series) => series.key === saved.seriesKey));
    if (index < 0) monthlySelections.delete(chartId);
    else selectBar(index, saved.seriesKey);
  }
}

/** Interactive monthly histogram: items [{label, monthLabel, series, seriesSlots?}] */
export function monthlyBars(el, items, {
  height = 160,
  fmtY = String,
  fmtValue = String,
  ariaLabel = 'Monthly values',
  emptyText = 'No data for this period',
  emptyWhenZero = false,
  hoverTooltip = false,
} = {}) {
  if (!items.length) {
    monthlySelections.delete(el.id);
    el.innerHTML = `<div class="chart-empty monthly-chart-empty">${escapeSvg(emptyText)}</div>`;
    return;
  }
  const W = Math.max(el.clientWidth || 340, 200);
  const H = height, padL = 4, padR = 50, padT = 8, padB = 20;
  const values = items.flatMap((item) => item.series.map((series) => series.value));
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  if (emptyWhenZero && max === 0 && min === 0) {
    monthlySelections.delete(el.id);
    el.innerHTML = `<div class="chart-empty monthly-chart-empty">${escapeSvg(emptyText)}</div>`;
    return;
  }
  const span = max - min || 1;
  const Y = (value) => padT + (1 - (value - min) / span) * (H - padT - padB);
  const zero = Y(0);
  const groupWidth = (W - padL - padR) / items.length;
  const grad = nid('monthly');
  let out = '';
  for (let tick = 0; tick < 3; tick += 1) {
    const value = min + (span * (tick + 0.5)) / 3;
    const y = Y(value);
    out += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" class="grid"/>
      <text x="${W - padR + 6}" y="${y + 3.5}" class="axis">${escapeSvg(fmtY(value))}</text>`;
  }
  items.forEach((item, index) => {
    const center = padL + index * groupWidth + groupWidth / 2;
    const seriesSlots = item.seriesSlots ?? item.series.length;
    const barWidth = groupWidth * (seriesSlots === 1 ? 0.64 : 0.3);
    const gap = seriesSlots > 1 ? 2 : 0;
    const fullWidth = seriesSlots * barWidth + (seriesSlots - 1) * gap;
    const startX = center - fullWidth / 2;
    item.series.forEach((series, seriesIndex) => {
      const x = startX + seriesIndex * (barWidth + gap);
      const y = Y(Math.max(series.value, 0));
      const barHeight = Math.max(Math.abs(Y(series.value) - zero), 1);
      const fill = series.color === 'negative' || (!series.color && series.value < 0)
        ? '#C94F57'
        : `url(#${grad})`;
      const accessibleLabel = `${item.monthLabel}, ${series.label}: ${fmtValue(series.value)}`;
      const targetWidth = groupWidth / item.series.length;
      const targetX = padL + index * groupWidth + seriesIndex * targetWidth;
      out += `<rect class="monthly-bar" data-month-index="${index}" data-series-key="${escapeSvg(series.key)}"
        x="${x.toFixed(1)}" y="${(series.value === 0 ? y - 0.5 : y).toFixed(1)}" width="${barWidth.toFixed(1)}"
        height="${barHeight.toFixed(1)}" rx="3" fill="${fill}" aria-hidden="true"/>
        <rect class="monthly-bar-hit" data-month-index="${index}" data-series-key="${escapeSvg(series.key)}"
        x="${targetX.toFixed(1)}" y="${padT}" width="${targetWidth.toFixed(1)}" height="${H - padT - padB}"
        fill="transparent" tabindex="0" role="button" aria-pressed="false" aria-label="${escapeSvg(accessibleLabel)}">
        ${hoverTooltip ? `<title>${escapeSvg(accessibleLabel)}</title>` : ''}</rect>`;
    });
    if (index % 2 === (items.length % 2 === 0 ? 1 : 0)) {
      out += `<text x="${center.toFixed(1)}" y="${H - 5}" text-anchor="middle" class="axis">${escapeSvg(item.label)}</text>`;
    }
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="group" aria-label="${escapeSvg(ariaLabel)}">
    <defs><linearGradient id="${grad}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16834A"/><stop offset="1" stop-color="#57B875"/></linearGradient></defs>
    ${out}</svg>`;
  attachMonthlySelection(el, el.querySelector('svg'), items, fmtValue);
}

'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import {
  AreaSeries,
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  PriceScaleMode,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type SeriesMarker,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, IndicatorOverlay, RsiPaneData } from '@/services/api';
import type { ChartMarker, ChartPriceLine } from '@/components/charts/ChartWrapper';
import { barAtOrBefore, toSeriesData } from '@/components/charts/chartData';

export type StudioTheme = 'dark' | 'light';
export type ChartType = 'candles' | 'bars' | 'line' | 'area';
export type DrawTool = 'cursor' | 'hline' | 'trend';
/** A point on the price pane; `time` is chart time (the bar's start as lightweight-charts shows it) */
export type DrawPoint = { time: number; price: number };
/** `color` is an index into DRAW_COLORS, so a drawing keeps its color in both themes */
export type Drawing = { id: string; color?: number } & ({ kind: 'hline'; price: number } | { kind: 'trend'; a: DrawPoint; b: DrawPoint });

/** Colors no candle, average or signal line uses; each new drawing takes the least used one. */
export const DRAW_COLORS = {
  dark: ['#e2e8f0', '#a3e635', '#a78bfa', '#fde68a'],
  light: ['#334155', '#4d7c0f', '#7c3aed', '#a16207'],
} as const;
/** Drawings saved before colors existed take one by their place in the list. */
export const drawColorIndex = (d: Drawing, index: number) => (d.color ?? index) % DRAW_COLORS.dark.length;

export interface StudioChartHandle {
  /** Whole history on screen */
  fit(): void;
  /** Back to the newest bar */
  toLatest(): void;
  /** The chart as an image (both panes, without the crosshair) */
  screenshot(): HTMLCanvasElement | null;
  /** Drops a trend line whose first point is set */
  cancelDraw(): void;
}

export const STUDIO_PALETTE = {
  dark: {
    bg: '#0b0e14', text: '#8b98ab', grid: 'rgba(30, 41, 59, 0.45)', border: '#1e2635', crosshair: '#64748b',
    up: '#10b981', down: '#ef4444', line: '#60a5fa', area: 'rgba(96, 165, 250, 0.22)',
    rsi: '#a855f7', trend: '#3b82f6', level: 'rgba(148, 163, 184, 0.45)', mid: 'rgba(148, 163, 184, 0.22)',
    volUp: 'rgba(16, 185, 129, 0.3)', volDown: 'rgba(239, 68, 68, 0.3)', separator: '#1e2635',
  },
  light: {
    bg: '#ffffff', text: '#5b6b82', grid: '#eef1f5', border: '#e1e6ee', crosshair: '#94a3b8',
    up: '#059669', down: '#dc2626', line: '#2563eb', area: 'rgba(37, 99, 235, 0.14)',
    rsi: '#9333ea', trend: '#2563eb', level: 'rgba(100, 116, 139, 0.5)', mid: 'rgba(100, 116, 139, 0.25)',
    volUp: 'rgba(5, 150, 105, 0.22)', volDown: 'rgba(220, 38, 38, 0.22)', separator: '#e1e6ee',
  },
} as const;

// Bars on screen when a long history opens (fitting 2000 five-minute bars makes them hairlines)
const INITIAL_BARS = 200;
const RSI_PANE_SHARE = 0.27;

interface Bar {
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  prevClose: number | null;
}

interface Hover {
  time: number;
  bar: Bar;
  rsi: number | null;
}

const price = (v: number) => v.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 2 });
const roundPrice = (v: number) => Math.round(v * (v >= 1 ? 100 : 10000)) / (v >= 1 ? 100 : 10000);
const CLICK_TOLERANCE_PX = 6;
const PREVIEW_ALPHA = '99'; // hex alpha of a line that is not placed yet
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** Chart times are Istanbul wall-clock written as UTC, so they are formatted in UTC. */
function timeLabel(time: number, daily: boolean): string {
  const d = new Date(time * 1000);
  return daily
    ? d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : d.toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
}

/** The bar a stored drawing point belongs to on this chart (drawings outlive candle-size changes). */
function snap(times: UTCTimestamp[], time: number): UTCTimestamp | undefined {
  let bar: UTCTimestamp | undefined;
  for (const t of times) {
    if (t > time) break;
    bar = t;
  }
  return bar;
}

export default function StudioChart({
  ref,
  theme,
  candles,
  daily,
  title,
  overlays,
  rsiPane,
  showRsi,
  showTrend,
  showVolume,
  chartType,
  logScale,
  showGrid,
  magnet,
  priceLines,
  markers,
  drawings,
  tool,
  drawColor,
  highlightId,
  onDraw,
  onPendingChange,
}: {
  ref?: Ref<StudioChartHandle>;
  theme: StudioTheme;
  candles: Candle[];
  /** Daily candles: the legend shows dates without a clock */
  daily: boolean;
  /** Legend title, e.g. "KCHOL · 4S" */
  title: string;
  /** The overlays to draw (already filtered to the visible ones) */
  overlays: IndicatorOverlay[];
  rsiPane?: RsiPaneData;
  showRsi: boolean;
  showTrend: boolean;
  showVolume: boolean;
  chartType: ChartType;
  logScale: boolean;
  showGrid: boolean;
  magnet: boolean;
  priceLines: ChartPriceLine[];
  markers: ChartMarker[];
  drawings: Drawing[];
  tool: DrawTool;
  /** Color of the next drawing, shown by its preview */
  drawColor: string;
  /** Drawing to stress (hovered in the list) */
  highlightId: string | null;
  onDraw: (drawing: Drawing) => void;
  onPendingChange: (point: DrawPoint | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType>[]>([]);
  const mainRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const previewRef = useRef<ISeriesApi<'Line'> | null>(null);
  const hoverLineRef = useRef<IPriceLine | null>(null);
  const drawingRefs = useRef(new Map<string, (stressed: boolean) => void>());
  const pendingRef = useRef<DrawPoint | null>(null);
  const builtCountRef = useRef(0);
  const barsRef = useRef<{ times: UTCTimestamp[]; byTime: Map<number, Bar>; rsi: Map<number, number> }>({ times: [], byTime: new Map(), rsi: new Map() });
  // Handlers subscribed once read the latest props through refs
  const live = useRef({ tool, drawColor, magnet, onDraw, onPendingChange });
  useEffect(() => {
    live.current = { tool, drawColor, magnet, onDraw, onPendingChange };
  });

  const [hover, setHover] = useState<Hover | null>(null);
  // Pane heights and the price axis width, for the RSI legend and the drawing area
  const [layout, setLayout] = useState<{ price: number; rsi: number | null; axis: number } | null>(null);
  const measure = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const panes = chart.panes();
    const next = {
      price: panes[0].getHeight(),
      rsi: panes.length > 1 ? panes[1].getHeight() : null,
      axis: chart.priceScale('right', 0).width(),
    };
    setLayout((prev) => (prev && prev.price === next.price && prev.rsi === next.rsi && prev.axis === next.axis ? prev : next));
  };

  const removeHoverLine = () => {
    if (hoverLineRef.current) mainRef.current?.removePriceLine(hoverLineRef.current);
    hoverLineRef.current = null;
  };

  const removePreview = () => {
    const chart = chartRef.current;
    const preview = previewRef.current;
    if (!chart || !preview) return;
    chart.removeSeries(preview);
    seriesRef.current = seriesRef.current.filter((s) => s !== preview);
    previewRef.current = null;
  };

  useImperativeHandle(ref, () => ({
    fit: () => chartRef.current?.timeScale().fitContent(),
    toLatest: () => chartRef.current?.timeScale().scrollToRealTime(),
    screenshot: () => chartRef.current?.takeScreenshot(true, false) ?? null,
    cancelDraw: () => {
      pendingRef.current = null;
      removePreview();
      removeHoverLine();
    },
  }));

  // The chart itself, created once; series are rebuilt by the effect below
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--font-jetbrains-mono').trim();
    const chart = createChart(el, {
      autoSize: true,
      layout: { fontFamily: mono || 'ui-monospace, monospace', fontSize: 11 },
      localization: { locale: 'tr-TR' },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 6 },
    });
    chartRef.current = chart;

    // The price-pane point under the pointer; beside the first and last bar it takes the nearest one
    const pointAt = (spot: { x: number; y: number } | undefined): DrawPoint | null => {
      const main = mainRef.current;
      const { times, byTime } = barsRef.current;
      if (!main || !spot || times.length === 0) return null;
      const logical = chart.timeScale().coordinateToLogical(spot.x);
      const at = main.coordinateToPrice(spot.y);
      if (logical == null || at == null) return null;
      const time = Number(times[Math.min(times.length - 1, Math.max(0, Math.round(logical)))]);
      const close = byTime.get(time)?.close;
      return { time, price: live.current.magnet && close != null ? close : roundPrice(at) };
    };

    // Own click detection: the library drops a second click within half a second as a double click,
    // which would lose the end point of a quickly drawn line
    let press: { id: number; x: number; y: number } | null = null;
    const onPointerDown = (e: PointerEvent) => {
      press = e.isPrimary && e.button === 0 ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
    };
    const onPointerCancel = () => {
      press = null;
    };
    const onPointerUp = (e: PointerEvent) => {
      const from = press;
      press = null;
      const { tool } = live.current;
      if (tool === 'cursor' || !from || from.id !== e.pointerId) return;
      if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > CLICK_TOLERANCE_PX) return; // a pan
      const box = el.getBoundingClientRect();
      const x = e.clientX - box.left;
      const y = e.clientY - box.top;
      if (x > box.width - chart.priceScale('right', 0).width() || y > chart.panes()[0].getHeight()) return;
      const point = pointAt({ x, y });
      if (!point) return;
      if (tool === 'hline') {
        live.current.onDraw({ id: newId(), kind: 'hline', price: point.price });
        return;
      }
      const start = pendingRef.current;
      if (!start) {
        pendingRef.current = point;
        live.current.onPendingChange(point);
        drawPreview(point);
        return;
      }
      if (start.time === point.time) return; // a second tap on the same bar: still waiting for the end
      pendingRef.current = null;
      live.current.onPendingChange(null);
      live.current.onDraw({ id: newId(), kind: 'trend', a: start, b: point });
    };

    // setData on the preview fires another crosshair move for the same point: draw each point once
    let previewKey = '';
    let previewFrame = 0;
    const drawPreview = (start: DrawPoint, end?: DrawPoint) => {
      const key = `${start.time}:${start.price}:${end?.time}:${end?.price}`;
      if (key === previewKey) return;
      previewKey = key;
      cancelAnimationFrame(previewFrame);
      previewFrame = requestAnimationFrame(() => {
        if (pendingRef.current !== start) return; // finished or cancelled meanwhile
        if (!previewRef.current) {
          previewRef.current = chart.addSeries(
            LineSeries,
            {
              color: live.current.drawColor + PREVIEW_ALPHA,
              lineWidth: 2,
              pointMarkersVisible: true,
              pointMarkersRadius: 4,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            },
            0
          );
          seriesRef.current.push(previewRef.current);
        }
        const points = (end ? [start, end] : [start]).sort((a, b) => a.time - b.time);
        previewRef.current.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.price })));
      });
    };

    let hoverFrame = 0;
    const moveHoverLine = (at: number | null) => {
      cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(() => {
        if (at == null || live.current.tool !== 'hline') return removeHoverLine();
        const line = hoverLineRef.current;
        if (!line) {
          hoverLineRef.current =
            mainRef.current?.createPriceLine({
              price: at,
              color: live.current.drawColor + PREVIEW_ALPHA,
              lineWidth: 2,
              lineStyle: LineStyle.LargeDashed,
              axisLabelVisible: false,
              title: '',
            }) ?? null;
        } else if (line.options().price !== at) {
          line.applyOptions({ price: at });
        }
      });
    };

    const onMove = (param: MouseEventParams<Time>) => {
      // A level follows the cursor until it is placed, a trend line once its first point is set
      const { tool } = live.current;
      const start = pendingRef.current;
      const point = tool === 'cursor' || (param.paneIndex ?? 0) !== 0 ? null : pointAt(param.point);
      if (start && point && point.time !== start.time) drawPreview(start, point);
      if (tool === 'hline') moveHoverLine(point?.price ?? null);
      if (param.time == null) {
        setHover(null);
        return;
      }
      const t = Number(param.time);
      const bar = barsRef.current.byTime.get(t);
      setHover(bar ? { time: t, bar, rsi: barsRef.current.rsi.get(t) ?? null } : null);
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerCancel);
    chart.subscribeCrosshairMove(onMove);

    const observer = new ResizeObserver(() => requestAnimationFrame(measure));
    observer.observe(el);

    return () => {
      cancelAnimationFrame(previewFrame);
      cancelAnimationFrame(hoverFrame);
      observer.disconnect();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerCancel);
      chart.unsubscribeCrosshairMove(onMove);
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      previewRef.current = null;
      hoverLineRef.current = null;
      seriesRef.current = [];
    };
  }, []);

  // A dropped or finished tool leaves no preview behind; the drawing area is measured when one starts
  useEffect(() => {
    if (tool !== 'hline') removeHoverLine();
    if (tool !== 'cursor') measure();
  }, [tool]);

  const priceLinesKey = JSON.stringify(priceLines);
  const markersKey = JSON.stringify(markers);
  const drawingsKey = JSON.stringify(drawings);

  // Every series from scratch on each change (a few hundred bars: cheap), keeping the view
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const p = STUDIO_PALETTE[theme];
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: p.bg },
        textColor: p.text,
        panes: { separatorColor: p.separator, separatorHoverColor: p.mid, enableResize: true },
      },
      grid: { vertLines: { color: p.grid, visible: showGrid }, horzLines: { color: p.grid, visible: showGrid } },
      crosshair: {
        mode: magnet ? CrosshairMode.Magnet : CrosshairMode.Normal,
        vertLine: { color: p.crosshair, width: 1, style: LineStyle.Dotted, labelBackgroundColor: p.crosshair },
        horzLine: { color: p.crosshair, width: 1, style: LineStyle.Dotted, labelBackgroundColor: p.crosshair },
      },
      timeScale: { borderColor: p.border, timeVisible: !daily },
      rightPriceScale: { borderColor: p.border },
    });

    const range = chart.timeScale().getVisibleLogicalRange();
    const prevCount = builtCountRef.current;

    seriesRef.current.forEach((s) => chart.removeSeries(s));
    seriesRef.current = [];
    previewRef.current = null;
    hoverLineRef.current = null;
    drawingRefs.current.clear();
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);

    const bars = toSeriesData(candles);
    const times = bars.map((b) => b.time);
    const add = <T extends SeriesType>(series: ISeriesApi<T>) => {
      seriesRef.current.push(series as unknown as ISeriesApi<SeriesType>);
      return series;
    };

    // Price pane
    let main: ISeriesApi<SeriesType>;
    const ohlc = bars.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
    const closes = bars.map(({ time, close }) => ({ time, value: close }));
    if (chartType === 'bars') {
      const s = add(chart.addSeries(BarSeries, { upColor: p.up, downColor: p.down, thinBars: false }));
      s.setData(ohlc);
      main = s as unknown as ISeriesApi<SeriesType>;
    } else if (chartType === 'line') {
      const s = add(chart.addSeries(LineSeries, { color: p.line, lineWidth: 2 }));
      s.setData(closes);
      main = s as unknown as ISeriesApi<SeriesType>;
    } else if (chartType === 'area') {
      const s = add(chart.addSeries(AreaSeries, { lineColor: p.line, topColor: p.area, bottomColor: 'transparent', lineWidth: 2 }));
      s.setData(closes);
      main = s as unknown as ISeriesApi<SeriesType>;
    } else {
      const s = add(
        chart.addSeries(CandlestickSeries, {
          upColor: p.up,
          downColor: p.down,
          borderVisible: false,
          wickUpColor: p.up,
          wickDownColor: p.down,
        })
      );
      s.setData(ohlc);
      main = s as unknown as ISeriesApi<SeriesType>;
    }
    mainRef.current = main;
    const hasVolume = showVolume && bars.some((b) => (b.volume ?? 0) > 0);
    chart.priceScale('right', 0).applyOptions({
      mode: logScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      scaleMargins: { top: 0.08, bottom: hasVolume ? 0.2 : 0.06 },
    });

    if (hasVolume) {
      const volume = add(
        chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }, 0)
      );
      chart.priceScale('volume', 0).applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      volume.setData(bars.map((b) => ({ time: b.time, value: b.volume ?? 0, color: b.close >= b.open ? p.volUp : p.volDown })));
    }

    overlays.forEach((o) => {
      const s = add(
        chart.addSeries(LineSeries, { color: o.color, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, 0)
      );
      s.setData(toSeriesData(o.data));
    });

    priceLines.forEach((l) =>
      main.createPriceLine({
        price: l.price,
        color: l.color,
        title: l.title,
        lineWidth: 1,
        lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid,
        axisLabelVisible: true,
      })
    );

    // Drawings
    for (const [i, d] of drawings.entries()) {
      const color = DRAW_COLORS[theme][drawColorIndex(d, i)];
      if (d.kind === 'hline') {
        const level = main.createPriceLine({ price: d.price, color, lineWidth: 1, lineStyle: LineStyle.LargeDashed, axisLabelVisible: true, title: '' });
        drawingRefs.current.set(d.id, (stressed) => level.applyOptions({ lineWidth: stressed ? 3 : 1 }));
        continue;
      }
      const ta = snap(times, d.a.time);
      const tb = snap(times, d.b.time);
      if (ta == null || tb == null || ta === tb) continue;
      const line = add(
        chart.addSeries(
          LineSeries,
          {
            color,
            lineWidth: 2,
            pointMarkersVisible: true, // the two end points
            pointMarkersRadius: 3,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          },
          0
        )
      );
      const points = [
        { time: ta, value: d.a.price },
        { time: tb, value: d.b.price },
      ].sort((x, y) => x.time - y.time);
      line.setData(points);
      drawingRefs.current.set(d.id, (stressed) => line.applyOptions({ lineWidth: stressed ? 4 : 2 }));
    }

    // A refresh of the bars must not lose the first point of a line being drawn
    const start = pendingRef.current;
    if (start) {
      const preview = add(
        chart.addSeries(
          LineSeries,
          {
            color: live.current.drawColor + PREVIEW_ALPHA,
            lineWidth: 2,
            pointMarkersVisible: true,
            pointMarkersRadius: 4,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          },
          0
        )
      );
      preview.setData([{ time: start.time as UTCTimestamp, value: start.price }]);
      previewRef.current = preview;
    }

    // RSI pane
    const rsiByTime = new Map<number, number>();
    const priceMarkers: SeriesMarker<Time>[] = [];
    const rsiMarkers: SeriesMarker<Time>[] = [];
    if (showRsi && rsiPane?.rsi?.length) {
      const rsiData = toSeriesData(rsiPane.rsi);
      rsiData.forEach((r) => rsiByTime.set(r.time, r.value));
      const rsi = add(
        chart.addSeries(
          LineSeries,
          {
            color: p.rsi,
            lineWidth: 2,
            priceLineVisible: false,
            lastValueVisible: true,
            autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
          },
          1
        )
      );
      rsi.setData(rsiData);
      // the log mode of the price pane must not reach RSI, whose 0-100 scale is linear
      chart.priceScale('right', 1).applyOptions({ mode: PriceScaleMode.Normal, scaleMargins: { top: 0.08, bottom: 0.06 } });
      [
        { price: 70, color: p.level },
        { price: 50, color: p.mid },
        { price: 30, color: p.level },
      ].forEach((lvl) => rsi.createPriceLine({ price: lvl.price, color: lvl.color, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: '' }));
      if (showTrend && (rsiPane.trendline?.length ?? 0) > 1) {
        const trend = add(
          chart.addSeries(LineSeries, { color: p.trend, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false }, 1)
        );
        trend.setData(toSeriesData(rsiPane.trendline));
      }
      const [pricePane, rsiPaneApi] = chart.panes();
      pricePane?.setStretchFactor(1 - RSI_PANE_SHARE);
      rsiPaneApi?.setStretchFactor(RSI_PANE_SHARE);
      for (const m of markers) {
        const time = barAtOrBefore(times, m.at);
        if (time != null && m.onRsi && rsiByTime.has(time)) rsiMarkers.push({ time, position: 'inBar', shape: 'circle', color: m.color, size: 0.8 });
      }
      if (rsiMarkers.length) createSeriesMarkers(rsi, rsiMarkers.sort((a, b) => Number(a.time) - Number(b.time)));
    }
    for (const m of markers) {
      const time = barAtOrBefore(times, m.at);
      if (time != null) priceMarkers.push({ time, position: m.position, shape: m.shape, color: m.color, text: m.text, size: 1.2 });
    }
    if (priceMarkers.length) createSeriesMarkers(main, priceMarkers.sort((a, b) => Number(a.time) - Number(b.time)));

    // Legend data: each bar with the previous close, for the change
    const byTime = new Map<number, Bar>();
    bars.forEach((b, i) =>
      byTime.set(b.time, { open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, prevClose: i > 0 ? bars[i - 1].close : null })
    );
    barsRef.current = { times, byTime, rsi: rsiByTime };

    // Same view as before the rebuild; one that showed the newest bar follows new bars
    const ts = chart.timeScale();
    if (range && prevCount > 0) {
      const delta = bars.length - prevCount;
      const atEdge = range.to >= prevCount - 1.5;
      ts.setVisibleLogicalRange(atEdge ? { from: range.from + delta, to: range.to + delta } : range);
    } else if (bars.length > INITIAL_BARS) {
      ts.setVisibleLogicalRange({ from: bars.length - INITIAL_BARS, to: bars.length + 4 });
    } else {
      ts.fitContent();
    }
    builtCountRef.current = bars.length;
    requestAnimationFrame(measure);
    // the *Key strings stand for the arrays' content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, daily, candles, overlays, rsiPane, showRsi, showTrend, showVolume, chartType, logScale, showGrid, magnet, priceLinesKey, markersKey, drawingsKey]);

  // Stress the drawing hovered in the list (after the rebuild above, which resets the widths)
  useEffect(() => {
    drawingRefs.current.forEach((stress, id) => stress(id === highlightId));
  }, [highlightId, drawingsKey, candles]);

  // Legend: the bar under the cursor, otherwise the newest one
  const last = useMemo<Hover | null>(() => {
    const bars = toSeriesData(candles);
    const b = bars[bars.length - 1];
    if (!b) return null;
    const rsi = rsiPane?.rsi?.length ? rsiPane.rsi[rsiPane.rsi.length - 1].value : null;
    return {
      time: b.time,
      bar: { open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, prevClose: bars.length > 1 ? bars[bars.length - 2].close : null },
      rsi,
    };
  }, [candles, rsiPane]);
  const shown = hover ?? last;
  const p = STUDIO_PALETTE[theme];
  const change = shown?.bar.prevClose ? ((shown.bar.close - shown.bar.prevClose) / shown.bar.prevClose) * 100 : null;
  const tone = (shown?.bar.close ?? 0) >= (shown?.bar.open ?? 0) ? p.up : p.down;

  return (
    <div className={`relative h-full w-full ${tool === 'cursor' ? '' : 'cursor-crosshair'}`}>
      <div ref={containerRef} className="absolute inset-0" />

      {/* While a tool is on: the price pane is framed, the RSI pane says it takes no drawings */}
      {tool !== 'cursor' && layout && (
        <>
          <div
            className="pointer-events-none absolute left-0 top-0 z-10 border-2 border-blue-500/60"
            style={{ height: layout.price, right: layout.axis }}
          />
          {layout.rsi != null && (
            <div
              className="absolute inset-x-0 z-20 flex cursor-not-allowed items-center justify-center bg-s-bg/75 px-4 text-center text-xs text-s-muted"
              style={{ top: layout.price + 1, height: layout.rsi }}
            >
              Çizimler yalnızca fiyat grafiğine eklenir
            </div>
          )}
        </>
      )}

      {shown && (
        <div className="pointer-events-none absolute left-3 top-2 z-10 flex max-w-[calc(100%-90px)] flex-wrap items-baseline gap-x-3 gap-y-0.5 font-data text-[11px]">
          <span className="font-semibold text-s-strong">{title}</span>
          <span className="text-s-faint">{timeLabel(shown.time, daily)}</span>
          {(['open', 'high', 'low', 'close'] as const).map((k) => (
            <span key={k} className="text-s-faint">
              {{ open: 'A', high: 'Y', low: 'D', close: 'K' }[k]} <span style={{ color: tone }}>{price(shown.bar[k])}</span>
            </span>
          ))}
          {change != null && (
            <span style={{ color: change >= 0 ? p.up : p.down }}>
              {change >= 0 ? '+' : ''}
              {change.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}%
            </span>
          )}
          {showVolume && (shown.bar.volume ?? 0) > 0 && (
            <span className="text-s-faint">
              Hacim <span className="text-s-text">{compact.format(shown.bar.volume!)}</span>
            </span>
          )}
        </div>
      )}

      {showRsi && layout?.rsi != null && rsiPane?.rsi?.length ? (
        <div className="pointer-events-none absolute left-3 z-10 flex max-w-[calc(100%-90px)] flex-wrap items-center gap-x-3 font-data text-[11px]" style={{ top: layout.price + 7 }}>
          <span style={{ color: p.rsi }}>
            RSI (14){shown?.rsi != null ? ` ${shown.rsi.toLocaleString('tr-TR', { maximumFractionDigits: 2 })}` : ''}
          </span>
          {showTrend && (
            <span style={{ color: p.trend }}>
              Düşen trend{rsiPane.slope ? ` · eğim ${rsiPane.slope}` : ''}
              {rsiPane.trend_note ? <span className="text-s-faint"> · {rsiPane.trend_note}</span> : null}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

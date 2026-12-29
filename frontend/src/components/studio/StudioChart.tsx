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
export type Drawing = { id: string; kind: 'hline'; price: number } | { id: string; kind: 'trend'; a: DrawPoint; b: DrawPoint };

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
    volUp: 'rgba(16, 185, 129, 0.3)', volDown: 'rgba(239, 68, 68, 0.3)', draw: '#fbbf24', separator: '#1e2635',
  },
  light: {
    bg: '#ffffff', text: '#5b6b82', grid: '#eef1f5', border: '#e1e6ee', crosshair: '#94a3b8',
    up: '#059669', down: '#dc2626', line: '#2563eb', area: 'rgba(37, 99, 235, 0.14)',
    rsi: '#9333ea', trend: '#2563eb', level: 'rgba(100, 116, 139, 0.5)', mid: 'rgba(100, 116, 139, 0.25)',
    volUp: 'rgba(5, 150, 105, 0.22)', volDown: 'rgba(220, 38, 38, 0.22)', draw: '#d97706', separator: '#e1e6ee',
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
  onDraw: (drawing: Drawing) => void;
  onPendingChange: (point: DrawPoint | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType>[]>([]);
  const mainRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const previewRef = useRef<ISeriesApi<'Line'> | null>(null);
  const pendingRef = useRef<DrawPoint | null>(null);
  const builtCountRef = useRef(0);
  const barsRef = useRef<{ byTime: Map<number, Bar>; rsi: Map<number, number> }>({ byTime: new Map(), rsi: new Map() });
  // Handlers subscribed once read the latest props through refs
  const live = useRef({ tool, theme, onDraw, onPendingChange });
  useEffect(() => {
    live.current = { tool, theme, onDraw, onPendingChange };
  });

  const [hover, setHover] = useState<Hover | null>(null);
  const [rsiTop, setRsiTop] = useState<number | null>(null);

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

    const onClick = (param: MouseEventParams<Time>) => {
      const { tool } = live.current;
      const main = mainRef.current;
      if (tool === 'cursor' || !main || !param.point || param.time == null || (param.paneIndex ?? 0) !== 0) return;
      const at = main.coordinateToPrice(param.point.y);
      if (at == null) return;
      const point = { time: Number(param.time), price: roundPrice(at) };
      if (tool === 'hline') {
        live.current.onDraw({ id: newId(), kind: 'hline', price: point.price });
        return;
      }
      const start = pendingRef.current;
      if (!start) {
        pendingRef.current = point;
        live.current.onPendingChange(point);
        return;
      }
      pendingRef.current = null;
      live.current.onPendingChange(null);
      if (start.time === point.time) return;
      live.current.onDraw({ id: newId(), kind: 'trend', a: start, b: point });
    };

    // setData on the preview fires another crosshair move for the same point: draw each point once
    let previewKey = '';
    let previewFrame = 0;
    const drawPreview = (start: DrawPoint, end: DrawPoint) => {
      const key = `${start.time}:${start.price}:${end.time}:${end.price.toFixed(4)}`;
      if (key === previewKey) return;
      previewKey = key;
      cancelAnimationFrame(previewFrame);
      previewFrame = requestAnimationFrame(() => {
        if (pendingRef.current !== start) return; // finished or cancelled meanwhile
        if (!previewRef.current) {
          previewRef.current = chart.addSeries(
            LineSeries,
            {
              color: STUDIO_PALETTE[live.current.theme].draw,
              lineWidth: 1,
              lineStyle: LineStyle.Dashed,
              priceLineVisible: false,
              lastValueVisible: false,
              crosshairMarkerVisible: false,
              autoscaleInfoProvider: () => null,
            },
            0
          );
          seriesRef.current.push(previewRef.current);
        }
        const points = [start, end].sort((a, b) => a.time - b.time);
        previewRef.current.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.price })));
      });
    };

    const onMove = (param: MouseEventParams<Time>) => {
      // A trend line follows the cursor once its first point is set
      const start = pendingRef.current;
      const main = mainRef.current;
      if (start && main && param.point && param.time != null && (param.paneIndex ?? 0) === 0) {
        const at = main.coordinateToPrice(param.point.y);
        const t = Number(param.time);
        if (at != null && t !== start.time) drawPreview(start, { time: t, price: at });
      }
      if (param.time == null) {
        setHover(null);
        return;
      }
      const t = Number(param.time);
      const bar = barsRef.current.byTime.get(t);
      setHover(bar ? { time: t, bar, rsi: barsRef.current.rsi.get(t) ?? null } : null);
    };

    chart.subscribeClick(onClick);
    chart.subscribeCrosshairMove(onMove);

    // Where the RSI pane starts, for its labels
    const measure = () => {
      const panes = chart.panes();
      setRsiTop(panes.length > 1 ? panes[0].getHeight() + 1 : null);
    };
    const observer = new ResizeObserver(() => requestAnimationFrame(measure));
    observer.observe(el);

    return () => {
      cancelAnimationFrame(previewFrame);
      observer.disconnect();
      chart.unsubscribeClick(onClick);
      chart.unsubscribeCrosshairMove(onMove);
      chart.remove();
      chartRef.current = null;
      mainRef.current = null;
      previewRef.current = null;
      seriesRef.current = [];
    };
  }, []);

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
    pendingRef.current = null;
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
    for (const d of drawings) {
      if (d.kind === 'hline') {
        main.createPriceLine({ price: d.price, color: p.draw, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' });
        continue;
      }
      const ta = snap(times, d.a.time);
      const tb = snap(times, d.b.time);
      if (ta == null || tb == null || ta === tb) continue;
      const line = add(
        chart.addSeries(
          LineSeries,
          { color: p.draw, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null },
          0
        )
      );
      const points = [
        { time: ta, value: d.a.price },
        { time: tb, value: d.b.price },
      ].sort((x, y) => x.time - y.time);
      line.setData(points);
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
    barsRef.current = { byTime, rsi: rsiByTime };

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
    requestAnimationFrame(() => {
      const panes = chartRef.current?.panes();
      if (panes) setRsiTop(panes.length > 1 ? panes[0].getHeight() + 1 : null);
    });
    // the *Key strings stand for the arrays' content
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, daily, candles, overlays, rsiPane, showRsi, showTrend, showVolume, chartType, logScale, showGrid, magnet, priceLinesKey, markersKey, drawingsKey]);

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

      {showRsi && rsiTop != null && rsiPane?.rsi?.length ? (
        <div className="pointer-events-none absolute left-3 z-10 flex flex-wrap items-center gap-x-3 font-data text-[11px]" style={{ top: rsiTop + 6 }}>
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

import type { UTCTimestamp } from 'lightweight-charts';

// Turkey Standard Time offset (UTC+3): lightweight-charts draws times as UTC
const TRT_OFFSET_SECONDS = 3 * 3600;

/** Raw time (ISO string, date or Unix seconds/ms) → chart time; intraday times are shifted to TRT. */
export function formatChartTime(time: string | number): UTCTimestamp {
  let seconds: number;
  if (typeof time === 'number') {
    seconds = time > 1e11 ? Math.floor(time / 1000) : Math.floor(time);
  } else {
    const parsed = Date.parse(time);
    seconds = Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000);
  }
  // Daily candles ("2026-10-21") stay on their date; only intraday ones (with a clock part) are shifted
  const isIntraday = typeof time === 'number' || time.includes(':');
  return (isIntraday ? seconds + TRT_OFFSET_SECONDS : seconds) as UTCTimestamp;
}

/** Maps points to chart time, drops duplicate timestamps and sorts ascending (required by lightweight-charts). */
export function toSeriesData<T extends { time: string | number }>(points: T[]): (Omit<T, 'time'> & { time: UTCTimestamp })[] {
  const byTime = new Map<number, Omit<T, 'time'> & { time: UTCTimestamp }>();
  points.forEach((p) => {
    const time = formatChartTime(p.time);
    byTime.set(time, { ...p, time });
  });
  return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
}

/** RSI points laid on the price chart's bars: two charts synced by bar index (logical range) need a
 * slot for every candle. The first bars have no RSI yet (warm-up): without blank slots every RSI
 * point would sit that many bars to the left of its candle. */
export function onCandleBars(points: { time: string | number; value: number }[], candleTimes: UTCTimestamp[]) {
  const byTime = new Map(toSeriesData(points).map((p) => [p.time, p.value]));
  return candleTimes.map((time) => (byTime.has(time) ? { time, value: byTime.get(time)! } : { time }));
}

/** The bar holding a moment: the last bar starting at or before it (times ascending). */
export function barAtOrBefore(times: UTCTimestamp[], at: number | string): UTCTimestamp | undefined {
  const t = formatChartTime(at);
  let bar: UTCTimestamp | undefined;
  for (const time of times) {
    if (time > t) break;
    bar = time;
  }
  return bar;
}

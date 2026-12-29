// Candle size and history length of the charts (dashboard instrument panel, chart studio)

export const CHART_INTERVALS = [
  { value: '5m', label: '5Dk' },
  { value: '15m', label: '15Dk' },
  { value: '1h', label: '1S' },
  { value: '4h', label: '4S' },
  { value: '1d', label: '1G' },
];

export const CHART_PERIODS = [
  { value: '1mo', label: '1A' },
  { value: '3mo', label: '3A' },
  { value: '6mo', label: '6A' },
  { value: '1y', label: '1Y' },
  { value: '2y', label: '2Y' },
  { value: '5y', label: '5Y' },
];

export type ChartConfig = { interval: string; period: string };

export const DEFAULT_CHART_CONFIG: ChartConfig = { interval: '4h', period: '6mo' };

/** A new candle size, with the history length moved to one Yahoo can serve for it. */
export function withInterval(prev: ChartConfig, interval: string): ChartConfig {
  let period = prev.period;
  if (interval === '5m' || interval === '15m') period = '1mo';
  else if ((interval === '1h' || interval === '4h') && prev.period === '5y') period = '1y';
  return { interval, period };
}

/** A new history length, with the candle size moved to one that fits it. */
export function withPeriod(prev: ChartConfig, period: string): ChartConfig {
  let interval = prev.interval;
  if (period === '5y' && prev.interval !== '1d') interval = '1d';
  else if (period !== '1mo' && (prev.interval === '5m' || prev.interval === '15m')) interval = '4h';
  return { interval, period };
}

/** Query values (`?mum=4h&aralik=6mo`) → a valid config; unknown values fall back to the default. */
export function parseChartConfig(interval?: string | null, period?: string | null): ChartConfig {
  const base = CHART_INTERVALS.some((i) => i.value === interval) ? withInterval(DEFAULT_CHART_CONFIG, interval!) : DEFAULT_CHART_CONFIG;
  return CHART_PERIODS.some((p) => p.value === period) ? withPeriod(base, period!) : base;
}

/** Address of the full-screen chart studio for a stock, opened on the given chart config. */
export function chartStudioHref(symbol: string, config?: ChartConfig): string {
  const query = config ? `?${new URLSearchParams({ mum: config.interval, aralik: config.period }).toString()}` : '';
  return `/grafik/${encodeURIComponent(symbol)}${query}`;
}

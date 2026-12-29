import type { ChartMarker, ChartPriceLine } from '@/components/charts/ChartWrapper';
import type { PrimaryConfirm, PrimaryFilterInfo, RsiPaneData } from '@/services/api';

type PrimaryState = {
  primary_filter_passed?: boolean;
  primary_rsi_passed?: boolean;
  primary_confirm?: PrimaryConfirm | null;
};

/** Badge text/tone of the primary filter, including the "waiting for the average" step. */
export function primaryFilterBadge(data: PrimaryState): { label: string; tone: 'passed' | 'waiting' | 'failed' | 'idle' } {
  if (data.primary_filter_passed) return { label: 'Ana filtre geçti', tone: 'passed' };
  const confirm = data.primary_confirm;
  if (confirm?.failed_at) return { label: 'Sinyal bozuldu', tone: 'failed' };
  if (confirm?.window_ended) return { label: 'Sinyal süresi doldu', tone: 'idle' };
  if (confirm && (confirm.armed_at || data.primary_rsi_passed)) {
    return { label: `RSI sağlandı · ${confirm.label} teyidi bekleniyor`, tone: 'waiting' };
  }
  return { label: 'Ana filtre bekleniyor', tone: 'idle' };
}

export const PRIMARY_BADGE_TONES = {
  passed: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  waiting: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  failed: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  idle: 'border-slate-700 bg-slate-800/50 text-slate-400',
} as const;

/** "aynı gün kapanışa kadar" / "en geç ertesi seans kapanışına kadar" / "3 seans içinde" */
export function confirmWindowText(sessions: number | null | undefined): string {
  const n = sessions ?? 1;
  if (n <= 0) return 'aynı gün kapanışa kadar';
  if (n === 1) return 'en geç ertesi seans kapanışına kadar';
  return `${n} seans içinde`;
}

/** Unix seconds → "24 Kas 11:05" (Istanbul time). */
export function formatUnix(seconds: number | null | undefined): string {
  if (!seconds) return '—';
  return new Date(seconds * 1000).toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul',
  });
}

/** Bar start (ISO) → "11:05" (Istanbul time); 5m bars are labelled by their start like TradingView. */
export function formatBarTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });
}

const num = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

/** Why a signal failed: "RSI 21,81, çizginin (30,17) 8,36 puan altına indi" or "Fiyat sinyalden %13,63 düştü" */
export function failureText(confirm: PrimaryConfirm | null | undefined): string {
  if (confirm?.failed_at && confirm.fail_reason === 'price' && confirm.fail_drop != null) {
    return `Fiyat sinyal fiyatının %${num(confirm.fail_drop)} altına indi`;
  }
  if (!confirm?.failed_at || confirm.fail_rsi == null || confirm.fail_line == null) return 'RSI trend çizgisinin altına döndü';
  return `RSI ${num(confirm.fail_rsi)}, çizginin (${num(confirm.fail_line)}) ${num(confirm.fail_gap ?? confirm.fail_line - confirm.fail_rsi)} puan altına indi`;
}

/** Plain-language description of both steps with the live settings (fallbacks = agreed defaults). */
export function primaryFilterSteps(info: PrimaryFilterInfo | null | undefined, timeframeLong: string) {
  const lookback = info?.lookback ?? 60;
  const minPeak = info?.min_peak ?? 67;
  const maxEnd = info?.max_trend_end ?? 30;
  const confirmBars = info?.confirm_bars ?? 2;
  const maxAgo = info?.max_bars_since_break ?? 4;
  const nearGap = info?.near_gap ?? 0;
  const rsi =
    `${timeframeLong} grafikte RSI (14), son ${lookback} mumda ${num(minPeak)} üstünde bir tepe yapıp ardından daha düşük bir tepe ` +
    `oluşturur; iki tepeden geçen düşen trend çizgisi çizilir. RSI bu çizgiyi dip bölgede (çizgi ≤ ${num(maxEnd)}) yükselerek ` +
    `keserse (${confirmBars} mum onaylı, en fazla ${maxAgo} mum önce)` +
    (nearGap > 0 ? ` ya da çizgiye ${num(nearGap)} puandan az kalmış ve yükseliyorsa` : '') +
    ' 1. adım tamamlanır.';
  const confirm = info?.confirm;
  const margin = confirm?.margin_pct ?? 0;
  const ma = confirm
    ? `RSI sinyalinden sonra ${confirmWindowText(confirm.window_sessions)} bir 5 dakikalık mum, ${confirm.length} mumluk hareketli ` +
      `ortalamanın (${confirm.label}) ${margin > 0 ? `en az %${num(margin)} ` : ''}üstünde kapanmalı. Anlık fiyatın çizgiye değmesi ` +
      'yetmez; mumun kapanışı sayılır. Açılış seansının mumu (09:55) teyit sayılmaz.'
    : null;
  return { rsi, ma };
}

/** When a signal counts as failed, with the live settings */
export function failureRuleText(info: PrimaryFilterInfo | null | undefined): string {
  const nearGap = info?.near_gap ?? 0;
  const drop = info?.confirm?.fail_drop_pct ?? 0;
  return (
    `RSI sonradan çizginin ${nearGap > 0 ? `${num(nearGap)} puandan fazla ` : ''}altına inerse` +
    (drop > 0 ? ` ya da fiyat sinyal fiyatının %${num(drop)} altına düşerse` : '') +
    ' sinyal bozulmuş sayılır ve hisse “Bozulan” sekmesine geçer.'
  );
}

/** Signal price and the price-failure threshold while a signal is armed (null otherwise). */
export function signalLevels(confirm: PrimaryConfirm | null | undefined): { signal: number; threshold: number | null } | null {
  if (!confirm?.armed_at || confirm.window_ended || !confirm.rsi_price) return null;
  const drop = confirm.fail_drop_pct ?? 0;
  return { signal: confirm.rsi_price, threshold: drop > 0 ? confirm.rsi_price * (1 - drop / 100) : null };
}

/** Colors of the signal levels: apart from the candles (green/red) and the default averages
 * (orange/amber), and the same in the chart and the signal journey. */
export const SIGNAL_COLORS = { signal: '#38bdf8', threshold: '#e879f9' } as const;

/** Chart levels of an armed signal: its price and, dashed, the failure threshold. */
export function signalPriceLines(confirm: PrimaryConfirm | null | undefined): ChartPriceLine[] {
  const levels = signalLevels(confirm);
  if (!levels) return [];
  const lines: ChartPriceLine[] = [{ price: levels.signal, color: SIGNAL_COLORS.signal, title: 'Sinyal' }];
  if (levels.threshold != null) {
    lines.push({
      price: levels.threshold,
      color: SIGNAL_COLORS.threshold,
      title: `Bozulma −%${num(confirm?.fail_drop_pct ?? 0)}`,
      dashed: true,
    });
  }
  return lines;
}

const toSeconds = (t: string | number) => (typeof t === 'number' ? (t > 1e11 ? t / 1000 : t) : Date.parse(t) / 1000);

/** Bar where RSI last crossed the drawn trendline from below, at or before `until` (Unix seconds).
 * The signal arrives when that bar closes, so its time is the next bar's: the marker belongs on
 * the crossing bar, where the eye sees the breakout. */
export function breakoutBar(pane: RsiPaneData | null | undefined, until: number): string | number | null {
  if (!pane?.trendline?.length || !pane.rsi?.length) return null;
  const rsi = new Map(pane.rsi.map((p) => [toSeconds(p.time), p.value]));
  const line = [...pane.trendline].map((p) => ({ t: toSeconds(p.time), time: p.time, value: p.value })).sort((a, b) => a.t - b.t);
  let found: string | number | null = null;
  for (let i = 1; i < line.length; i++) {
    if (line[i].t > until) break;
    const now = rsi.get(line[i].t);
    const before = rsi.get(line[i - 1].t);
    if (now != null && before != null && now > line[i].value && before <= line[i - 1].value) found = line[i].time;
  }
  return found;
}

/** The signal's events as chart markers, the way trading charts show entries: an arrow under the
 * bar of the RSI breakout (and a dot on the RSI line at that bar), a dot under the confirming bar
 * and an arrow over the bar where the signal failed. */
export function signalMarkers(confirm: PrimaryConfirm | null | undefined, pane?: RsiPaneData | null): ChartMarker[] {
  if (!confirm?.armed_at || confirm.window_ended) return [];
  const signalAt = confirm.signal_at ?? confirm.armed_at;
  const markers: ChartMarker[] = [
    {
      at: breakoutBar(pane, signalAt) ?? signalAt,
      text: 'Sinyal',
      color: SIGNAL_COLORS.signal,
      shape: 'arrowUp',
      position: 'belowBar',
      onRsi: true,
    },
  ];
  const confirmedAt = confirm.confirm_bar ?? confirm.confirmed_at;
  // The confirming 5m bar sits inside a longer bar on the 4h chart: its own time keeps it from
  // being read as that bar's (CMENT 29.12.2026: "Teyit" on the 10:00 bar, confirmed at 12:55)
  const confirmText = confirm.confirm_bar ? `Teyit ${formatBarTime(confirm.confirm_bar)}` : 'Teyit';
  if (confirmedAt) markers.push({ at: confirmedAt, text: confirmText, color: '#34d399', shape: 'circle', position: 'belowBar' });
  if (confirm.failed_at) markers.push({ at: confirm.failed_at, text: 'Bozuldu', color: '#fb7185', shape: 'arrowDown', position: 'aboveBar' });
  return markers;
}

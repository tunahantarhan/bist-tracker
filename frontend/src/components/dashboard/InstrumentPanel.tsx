'use client';

import { ArrowUpRight, Bookmark, BookmarkCheck, ChevronRight, Filter, Loader2 } from 'lucide-react';
import ChartWrapper, { CHART_HEIGHT_CLASS } from '@/components/charts/ChartWrapper';
import StockAlertDropdown from '@/components/alerts/StockAlertDropdown';
import ScoreGauge, { getScoreTier } from '@/components/ui/ScoreGauge';
import BreakoutIllustration from '@/components/auth/BreakoutIllustration';
import type { MarketData } from '@/services/api';
import { useValueFlash } from '@/hooks/useValueFlash';
import { tfLabel } from '@/lib/timeframes';
import { ACTION_BUTTON, ACTION_BUTTON_IDLE, Eyebrow, Panel, formatPct, formatPrice } from './Panel';
import FadeText from '@/components/ui/FadeText';
import PriceStamp from '@/components/ui/PriceStamp';
import { PRIMARY_BADGE_TONES, primaryFilterBadge, signalMarkers, signalPriceLines } from '@/lib/primaryFilter';
import PrimarySteps from '@/components/rules/PrimarySteps';
import { CHART_INTERVALS, CHART_PERIODS, type ChartConfig } from '@/lib/chartConfig';
import ChartStudioLink from '@/components/charts/ChartStudioLink';

// Re-exported for the admin rule preview, which reuses the toolbar
export { CHART_INTERVALS, CHART_PERIODS, type ChartConfig };


/** RSI has broken out, or the signal is armed, failed or expired. */
function hasSignalStory(data: MarketData): boolean {
  const confirm = data.primary_confirm;
  return Boolean(data.primary_rsi_passed || confirm?.armed_at || confirm?.failed_at || confirm?.window_ended);
}

export function Segmented({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Eyebrow className="hidden shrink-0 text-slate-600 sm:inline">{label}</Eyebrow>
      <div role="radiogroup" aria-label={label} className="flex flex-1 rounded-lg border border-slate-800 bg-[#0d1118] p-0.5">
        {options.map((o) => {
          const active = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(o.value)}
              className={`flex-1 cursor-pointer rounded-md px-2.5 py-1.5 font-data text-xs transition-colors ${
                active ? 'bg-slate-700/80 text-white shadow-sm' : 'text-slate-500 hover:text-slate-200'
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function EmptyState({ picks, onSelect }: { picks: { symbol: string; score?: number }[]; onSelect: (s: string) => void }) {
  return (
    <div className="grid min-h-[520px] items-center gap-10 p-6 sm:p-10 lg:grid-cols-[1fr_1.1fr]">
      <div className="space-y-5">
        <h2 className="text-2xl font-bold tracking-tight text-slate-100 sm:text-3xl">İncelemek için bir hisse seçin</h2>
        <p className="max-w-md text-sm leading-relaxed text-slate-400">
          Takip listenizden, ana filtreden ya da üstteki aramadan bir hisse seçtiğinizde grafiği, RSI panelini ve kural karnesini burada
          görürsünüz. Aramaya <kbd className="rounded border border-slate-700 bg-slate-800 px-1.5 font-data text-[11px] text-slate-300">/</kbd>{' '}
          tuşuyla da ulaşabilirsiniz.
        </p>
        {picks.length > 0 && (
          <div className="space-y-2.5">
            <p className="text-xs text-slate-500">Hızlı başlangıç</p>
            <div className="flex flex-wrap gap-2">
              {picks.map((p) => (
                <button
                  key={p.symbol}
                  type="button"
                  onClick={() => onSelect(p.symbol)}
                  className="group inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 transition-colors hover:border-slate-600"
                >
                  <span className="font-data text-sm font-semibold text-slate-100">{p.symbol}</span>
                  {p.score !== undefined && (
                    <span className="font-data text-[11px]" style={{ color: getScoreTier(p.score).color }}>
                      {p.score.toFixed(1)}
                    </span>
                  )}
                  <ChevronRight className="h-3.5 w-3.5 text-slate-600 transition-transform group-hover:translate-x-0.5 group-hover:text-slate-300" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div className="hidden rounded-xl border border-slate-800/80 bg-[#0b0e14] p-6 opacity-80 lg:block">
        <BreakoutIllustration />
      </div>
    </div>
  );
}

export default function InstrumentPanel({
  symbol,
  name,
  data,
  loading,
  score,
  primaryTf,
  chartConfig,
  onIntervalChange,
  onPeriodChange,
  watched,
  watchPending,
  onToggleWatch,
  onOpenRules,
  quickPicks,
  onSelect,
}: {
  symbol: string | null;
  name?: string;
  data: MarketData | null;
  loading: boolean;
  score: number;
  primaryTf: string;
  chartConfig: ChartConfig;
  onIntervalChange: (value: string) => void;
  onPeriodChange: (value: string) => void;
  watched: boolean;
  watchPending: boolean;
  onToggleWatch: () => void;
  onOpenRules: () => void;
  quickPicks: { symbol: string; score?: number }[];
  onSelect: (symbol: string) => void;
}) {
  const priceFlash = useValueFlash(symbol, data?.current_price);
  const scoreFlash = useValueFlash(symbol, symbol ? score : undefined);

  if (!symbol) {
    return (
      <Panel>
        <EmptyState picks={quickPicks} onSelect={onSelect} />
      </Panel>
    );
  }

  const ready = !!data && !loading;
  const up = (data?.change_pct ?? 0) >= 0;

  return (
    <Panel className="@container">
      {/* Identity + figures: side by side when the panel (not the window) is wide enough, with the two boxes stacked in between */}
      <div className="flex flex-col gap-4 border-b border-slate-800/80 p-4 sm:p-5 @min-[610px]:flex-row @min-[610px]:justify-between">
        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <a
              href={`/detay/${symbol}`}
              target="_blank"
              rel="noopener noreferrer"
              title={`${symbol} detay sayfasını yeni sekmede aç`}
              className="group inline-flex items-center gap-1.5 font-data text-3xl font-bold tracking-tight text-white transition-colors hover:text-blue-300 sm:text-4xl"
            >
              {symbol}
              <ArrowUpRight className="h-5 w-5 text-slate-600 transition-colors group-hover:text-blue-300" />
            </a>
            {data?.has_primary_filter && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  PRIMARY_BADGE_TONES[primaryFilterBadge(data).tone]
                }`}
              >
                <Filter className="h-3 w-3 shrink-0" />
                {primaryFilterBadge(data).label} · {tfLabel(primaryTf)}
              </span>
            )}
          </div>
          <FadeText className="mt-1 text-xs text-slate-400 max-sm:text-[13px]">{name || symbol}</FadeText>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={watchPending}
              onClick={onToggleWatch}
              className={`${ACTION_BUTTON} disabled:cursor-not-allowed disabled:opacity-60 ${
                watched
                  ? 'border-blue-500/30 bg-blue-500/10 text-blue-300 hover:bg-blue-500/20'
                  : ACTION_BUTTON_IDLE
              }`}
            >
              {watchPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : watched ? (
                <BookmarkCheck className="h-3.5 w-3.5" />
              ) : (
                <Bookmark className="h-3.5 w-3.5" />
              )}
              {watched ? 'Takipte' : 'Takibe al'}
            </button>
            <StockAlertDropdown key={symbol} symbol={symbol} />
            <ChartStudioLink symbol={symbol} config={chartConfig} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 @min-[610px]:shrink-0 @min-[610px]:@max-[750px]:grid-cols-1 @min-[610px]:@max-[750px]:gap-2 @min-[750px]:flex">
          <div
            className={`flex min-w-0 flex-col justify-center @min-[750px]:min-w-[150px] rounded-xl border border-slate-800/80 px-4 py-3 transition-colors duration-500 @min-[610px]:@max-[750px]:flex-row @min-[610px]:@max-[750px]:items-center @min-[610px]:@max-[750px]:justify-between @min-[610px]:@max-[750px]:gap-3 @min-[610px]:@max-[750px]:px-3 @min-[610px]:@max-[750px]:py-2 ${
              priceFlash === 'up' ? 'bg-emerald-500/10' : priceFlash === 'down' ? 'bg-rose-500/10' : 'bg-[#0d1118]'
            }`}
          >
            {ready ? (
              <>
                <span className={`font-data text-2xl font-semibold @min-[610px]:@max-[750px]:text-xl ${priceFlash === 'up' ? 'text-emerald-300' : priceFlash === 'down' ? 'text-rose-300' : 'text-slate-50'}`}>
                  ₺{formatPrice(data!.current_price)}
                </span>
                <span className="mt-1 flex flex-col gap-1 @min-[610px]:@max-[750px]:mt-0 @min-[610px]:@max-[750px]:gap-0.5">
                  <span className={`font-data text-xs ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {up ? '▲' : '▼'} {formatPct(data!.change_pct)}
                  </span>
                  <PriceStamp priceTime={data!.price_time} state={data!.market_state} delayMinutes={data!.delay_minutes} compact />
                </span>
              </>
            ) : (
              <span className="flex items-center gap-2 font-data text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" /> Yükleniyor
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenRules}
            disabled={!ready}
            title="Kural karnesini aç"
            className={`group flex cursor-pointer items-center gap-3 rounded-xl border border-slate-800/80 py-2 pl-2 pr-3 text-left @min-[610px]:@max-[750px]:py-1.5 transition-colors duration-500 hover:border-slate-600 disabled:cursor-default ${
              scoreFlash === 'up' ? 'bg-emerald-500/10' : scoreFlash === 'down' ? 'bg-rose-500/10' : 'bg-[#0d1118]'
            }`}
          >
            <span className="@max-[400px]:hidden @min-[610px]:@max-[750px]:hidden">
              <ScoreGauge score={ready ? score : undefined} size="md" />
            </span>
            <span className="hidden @max-[400px]:block @min-[610px]:@max-[750px]:block">
              <ScoreGauge score={ready ? score : undefined} size="sm" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="whitespace-nowrap text-xs font-medium text-slate-200">Güven skoru</span>
              <span className="mt-0.5 inline-flex items-center gap-0.5 text-[11px] text-slate-500 transition-colors group-hover:text-blue-300">
                <span className="whitespace-nowrap">Karneyi aç</span> <ChevronRight className="h-3 w-3" />
              </span>
            </span>
          </button>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-2 border-b border-slate-800/80 px-4 py-3 sm:px-5 @min-[590px]:flex-row @min-[590px]:items-center @min-[590px]:justify-between @min-[590px]:gap-4">
        <Segmented label="Mum" options={CHART_INTERVALS} value={chartConfig.interval} onChange={onIntervalChange} />
        <Segmented label="Aralık" options={CHART_PERIODS} value={chartConfig.period} onChange={onPeriodChange} />
      </div>

      {/* Chart */}
      <div className="relative px-2 pb-2 pt-3 sm:px-3">
        {ready ? (
          <ChartWrapper
            key={`${symbol}-${chartConfig.interval}-${chartConfig.period}`}
            candles={data!.candles}
            indicators={data!.indicators}
            rsiPane={data!.rsi_pane}
            priceLines={signalPriceLines(data!.primary_confirm)}
            markers={signalMarkers(data!.primary_confirm, data!.rsi_pane)}
            heightClass={CHART_HEIGHT_CLASS}
            simple
          />
        ) : (
          <div className={`flex items-center justify-center gap-2 font-data text-xs text-slate-600 ${CHART_HEIGHT_CLASS}`}>
            <Loader2 className="h-4 w-4 animate-spin text-blue-500" /> Grafik hazırlanıyor
          </div>
        )}
      </div>

      {/* Both steps are worth the space only once there is a signal; the badge above covers the rest */}
      {ready && hasSignalStory(data!) && <PrimarySteps data={data!} className="border-t border-slate-800/80 px-4 py-3 sm:px-5" />}
    </Panel>
  );
}

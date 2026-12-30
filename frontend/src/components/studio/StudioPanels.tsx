'use client';

import { Check, ExternalLink, Filter, Minus, Slash, Trash2, X } from 'lucide-react';
import type { IndicatorOverlay, MarketData } from '@/services/api';
import ScoreGauge, { getScoreTier } from '@/components/ui/ScoreGauge';
import PriceStamp from '@/components/ui/PriceStamp';
import { formatPct, formatPrice } from '@/components/dashboard/Panel';
import { tfLabel } from '@/lib/timeframes';
import { PRIMARY_BADGE_TONES, SIGNAL_COLORS, formatBarTime, formatUnix, primaryFilterBadge, signalLevels } from '@/lib/primaryFilter';
import { Section, Seg, ToggleRow } from './StudioControls';
import { DRAW_COLORS, drawColorIndex, type ChartType, type Drawing, type StudioTheme } from './StudioChart';

export interface StudioPrefs {
  theme: StudioTheme;
  left: boolean;
  right: boolean;
  chartType: ChartType;
  log: boolean;
  grid: boolean;
  volume: boolean;
  rsi: boolean;
  trend: boolean;
  signals: boolean;
  magnet: boolean;
  /** Explicit overlay choices by name; others follow `overlayVisible`'s default */
  overlays: Record<string, boolean>;
}

/** The first overlays (the confirmation average and the Bollinger middle) start visible. */
export const DEFAULT_VISIBLE_OVERLAYS = 2;
export const overlayVisible = (prefs: StudioPrefs, name: string, index: number) => prefs.overlays[name] ?? index < DEFAULT_VISIBLE_OVERLAYS;

const CHART_TYPES: { value: ChartType; label: string }[] = [
  { value: 'candles', label: 'Mum' },
  { value: 'bars', label: 'Çubuk' },
  { value: 'line', label: 'Çizgi' },
  { value: 'area', label: 'Alan' },
];

const LIGHT_TONES = {
  passed: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-700',
  waiting: 'border-amber-600/30 bg-amber-500/10 text-amber-700',
  failed: 'border-rose-600/30 bg-rose-500/10 text-rose-700',
  idle: 'border-s-line bg-s-raised text-s-muted',
} as const;

const num = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

function drawingLabel(d: Drawing, daily: boolean): string {
  if (d.kind === 'hline') return `₺${formatPrice(d.price)}`;
  const when = (t: number) =>
    new Date(t * 1000).toLocaleString('tr-TR', {
      day: 'numeric',
      month: 'short',
      ...(daily ? {} : { hour: '2-digit', minute: '2-digit' }),
      timeZone: 'UTC',
    });
  return `${when(d.a.time)} → ${when(d.b.time)}`;
}

export function ToolsPanel({
  prefs,
  setPref,
  overlays,
  hasRsi,
  hasVolume,
  hasSignal,
  drawings,
  daily,
  onHighlight,
  onRecolor,
  onRemoveDrawing,
  onClearDrawings,
}: {
  prefs: StudioPrefs;
  setPref: <K extends keyof StudioPrefs>(key: K, value: StudioPrefs[K]) => void;
  overlays: IndicatorOverlay[];
  hasRsi: boolean;
  hasVolume: boolean;
  hasSignal: boolean;
  drawings: Drawing[];
  daily: boolean;
  onHighlight: (id: string | null) => void;
  onRecolor: (id: string) => void;
  onRemoveDrawing: (id: string) => void;
  onClearDrawings: () => void;
}) {
  const visibleCount = overlays.filter((o, i) => overlayVisible(prefs, o.name, i)).length;
  const setAll = (visible: boolean) => setPref('overlays', Object.fromEntries(overlays.map((o) => [o.name, visible])));

  return (
    <>
      <Section
        title="Göstergeler"
        right={
          overlays.length > 0 && (
            <button
              type="button"
              onClick={() => setAll(visibleCount === 0)}
              className="cursor-pointer font-data text-[10px] uppercase tracking-[0.16em] text-blue-500 hover:text-blue-400"
            >
              {visibleCount === 0 ? 'Tümü' : 'Gizle'}
            </button>
          )
        }
      >
        {overlays.length === 0 ? (
          <p className="px-1.5 text-[11px] text-s-faint">Bu grafik için gösterge yok.</p>
        ) : (
          <div className="space-y-0.5">
            {overlays.map((o, i) => (
              <ToggleRow
                key={o.name}
                label={o.name}
                color={o.color}
                checked={overlayVisible(prefs, o.name, i)}
                onChange={(v) => setPref('overlays', { ...prefs.overlays, [o.name]: v })}
              />
            ))}
          </div>
        )}
      </Section>

      <Section title="Paneller">
        <div className="space-y-0.5">
          <ToggleRow label="RSI (14)" hint="Alt panelde, 30 / 50 / 70 seviyeleriyle" checked={prefs.rsi} disabled={!hasRsi} onChange={(v) => setPref('rsi', v)} />
          <ToggleRow
            label="Düşen Trend Çizgisi"
            hint="Ana filtrenin RSI'da çizdiği çizgi"
            checked={prefs.trend}
            disabled={!hasRsi || !prefs.rsi}
            onChange={(v) => setPref('trend', v)}
          />
          <ToggleRow label="Hacim" hint="Fiyat panelinin altında" checked={prefs.volume} disabled={!hasVolume} onChange={(v) => setPref('volume', v)} />
          <ToggleRow
            label="Sinyal Seviyeleri"
            hint={hasSignal ? 'Sinyal fiyatı, bozulma eşiği ve olay işaretleri' : 'Bu hissede aktif sinyal yok'}
            checked={prefs.signals}
            disabled={!hasSignal}
            onChange={(v) => setPref('signals', v)}
          />
        </div>
      </Section>

      <Section title="Grafik">
        <div className="space-y-2">
          <Seg label="Grafik türü" options={CHART_TYPES} value={prefs.chartType} onChange={(v) => setPref('chartType', v as ChartType)} stretch />
          <div className="space-y-0.5">
            <ToggleRow label="Logaritmik Ölçek" hint="Yüzde hareketleri eşit boyda" checked={prefs.log} onChange={(v) => setPref('log', v)} />
            <ToggleRow label="Izgara" checked={prefs.grid} onChange={(v) => setPref('grid', v)} />
            <ToggleRow label="Mıknatıs" hint="İmleç mumun kapanışına yapışır" checked={prefs.magnet} onChange={(v) => setPref('magnet', v)} />
          </div>
        </div>
      </Section>

      <Section
        title="Çizimler"
        right={
          drawings.length > 0 && (
            <button
              type="button"
              onClick={onClearDrawings}
              className="cursor-pointer font-data text-[10px] uppercase tracking-[0.16em] text-rose-500 hover:text-rose-400"
            >
              Tümünü Sil
            </button>
          )
        }
      >
        {drawings.length === 0 ? (
          <p className="px-1.5 text-[11px] leading-relaxed text-s-faint">
            Soldaki araçlarla yatay seviye ya da trend çizgisi ekleyin. Çizimler bu tarayıcıda, hisse başına saklanır.
          </p>
        ) : (
          <ul className="space-y-0.5">
            {drawings.map((d, i) => (
              <li
                key={d.id}
                onMouseEnter={() => onHighlight(d.id)}
                onMouseLeave={() => onHighlight(null)}
                className="group flex items-center gap-2 rounded-md px-1.5 py-1.5 hover:bg-s-hover"
              >
                <button
                  type="button"
                  onClick={() => onRecolor(d.id)}
                  title="Rengi değiştir"
                  aria-label="Çizimin rengini değiştir"
                  className="cursor-pointer rounded p-1 hover:bg-s-active"
                  style={{ color: DRAW_COLORS[prefs.theme][drawColorIndex(d, i)] }}
                >
                  {d.kind === 'hline' ? <Minus className="h-3.5 w-3.5" strokeWidth={3} /> : <Slash className="h-3.5 w-3.5" strokeWidth={3} />}
                </button>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-s-strong">{d.kind === 'hline' ? 'Yatay Seviye' : 'Trend Çizgisi'}</span>
                  <span className="block truncate font-data text-[10px] text-s-faint">{drawingLabel(d, daily)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onHighlight(null);
                    onRemoveDrawing(d.id);
                  }}
                  title="Çizimi sil"
                  aria-label="Çizimi sil"
                  className="cursor-pointer rounded p-1 text-s-faint opacity-0 transition-opacity hover:text-rose-500 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100!"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

function Row({ label, value, dot, hint }: { label: string; value: React.ReactNode; dot?: string; hint?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1">
      <span className="flex items-center gap-1.5 text-[11px] text-s-muted">
        {dot && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot }} />}
        {label}
      </span>
      <span className="text-right font-data text-xs text-s-strong">
        {value}
        {hint && <span className="ml-1.5 text-[10px] text-s-faint">{hint}</span>}
      </span>
    </div>
  );
}

export function InfoPanel({
  data,
  symbol,
  theme,
  watchlist,
  onPick,
}: {
  data: MarketData;
  symbol: string;
  theme: StudioTheme;
  watchlist: string[];
  onPick: (symbol: string) => void;
}) {
  const up = data.change_pct >= 0;
  const score = data.score ?? 0;
  const tier = getScoreTier(score);
  const rules = data.rules_breakdown ?? [];
  const met = rules.filter((r) => r.is_met).length;
  const badge = primaryFilterBadge(data);
  const tones = theme === 'light' ? LIGHT_TONES : PRIMARY_BADGE_TONES;
  const confirm = data.primary_confirm;
  const levels = signalLevels(confirm);
  const ok = theme === 'light' ? 'text-emerald-600' : 'text-emerald-400';
  const bad = theme === 'light' ? 'text-rose-600' : 'text-rose-400';
  const away = (level: number) => {
    const pct = ((data.current_price - level) / level) * 100;
    return `${pct >= 0 ? '+' : ''}${num(pct)}%`;
  };

  return (
    <>
      <Section title="Özet">
        <div className="space-y-3">
          <div>
            <p className="font-data text-2xl font-semibold text-s-strong">₺{formatPrice(data.current_price)}</p>
            <p className={`mt-0.5 font-data text-xs ${up ? ok : bad}`}>
              {up ? '▲' : '▼'} {formatPct(data.change_pct)}
              {data.prev_close ? <span className="text-s-faint"> · önceki ₺{formatPrice(data.prev_close)}</span> : null}
            </p>
            <PriceStamp priceTime={data.price_time} state={data.market_state} delayMinutes={data.delay_minutes} className="mt-1" />
          </div>
          <div className="flex items-center gap-3 rounded-lg border border-s-line bg-s-raised/60 p-2.5">
            <ScoreGauge score={score} size="md" trackColor={theme === 'light' ? '#e2e8f0' : '#1e293b'} />
            <div className="min-w-0">
              <p className="text-xs font-medium text-s-strong">Güven Skoru</p>
              <p className="mt-0.5 font-data text-[11px]" style={{ color: tier.color }}>
                {tier.label}
              </p>
              <p className="mt-0.5 text-[11px] text-s-faint">
                {met}/{rules.length} kural sağlandı
              </p>
            </div>
          </div>
        </div>
      </Section>

      {data.has_primary_filter && (
        <Section title="Ana Filtre">
          <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-data text-[10px] uppercase tracking-[0.16em] ${tones[badge.tone]}`}>
            <Filter className="h-3 w-3" />
            {badge.label}
          </span>
          {levels ? (
            <div className="mt-2 divide-y divide-s-line">
              <Row label="Sinyal fiyatı" dot={SIGNAL_COLORS.signal} value={`₺${formatPrice(levels.signal)}`} hint={away(levels.signal)} />
              {levels.threshold != null && (
                <Row label="Bozulma eşiği" dot={SIGNAL_COLORS.threshold} value={`₺${formatPrice(levels.threshold)}`} hint={away(levels.threshold)} />
              )}
              <Row label="Sinyal" value={formatUnix(confirm?.signal_at ?? confirm?.armed_at)} />
              <Row
                label={`${confirm?.label ?? 'Ortalama'} teyidi`}
                value={confirm?.confirm_bar ? `${formatBarTime(confirm.confirm_bar)} mumu` : confirm?.failed_at ? '—' : 'bekleniyor'}
              />
              {confirm?.deadline ? <Row label="Pencere sonu" value={formatUnix(confirm.deadline)} /> : null}
            </div>
          ) : (
            <p className="mt-2 text-[11px] leading-relaxed text-s-faint">
              Şu an aktif sinyal yok. {tfLabel(data.primary_filter_timeframe)} RSI kırılımı gelince sinyal fiyatı ve bozulma eşiği grafikte çizilir.
            </p>
          )}
        </Section>
      )}

      <Section
        title="Kurallar"
        right={
          <a
            href={`/detay/${symbol}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[11px] text-blue-500 hover:text-blue-400"
          >
            Karne <ExternalLink className="h-3 w-3" />
          </a>
        }
      >
        {rules.length === 0 ? (
          <p className="text-[11px] text-s-faint">Aktif kural yok.</p>
        ) : (
          <ul className="space-y-0.5">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center gap-2 rounded-md px-1 py-1" title={r.condition_text}>
                {r.is_met ? <Check className={`h-3.5 w-3.5 shrink-0 ${ok}`} /> : <X className="h-3.5 w-3.5 shrink-0 text-s-faint" />}
                <span className="w-8 shrink-0 font-data text-[10px] text-s-faint">{tfLabel(r.timeframe)}</span>
                <span className={`min-w-0 flex-1 truncate text-xs ${r.is_met ? 'text-s-strong' : 'text-s-muted'}`}>{r.name}</span>
                <span className={`font-data text-[11px] ${r.is_met ? ok : 'text-s-faint'}`}>
                  {r.is_met ? `+${r.earned_score}` : `0/${r.score_impact}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {watchlist.length > 0 && (
        <Section title="Takip Listem">
          <div className="flex flex-wrap gap-1.5">
            {watchlist.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onPick(s)}
                className={`cursor-pointer rounded-md border px-2 py-1 font-data text-[11px] transition-colors ${
                  s === symbol ? 'border-blue-500/40 bg-blue-500/10 text-blue-500' : 'border-s-line text-s-text hover:border-s-faint hover:text-s-strong'
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

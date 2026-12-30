'use client';

import { useState } from 'react';
import { Activity, Bookmark, ChevronDown, Clock3, Filter, Loader2, TrendingDown, X } from 'lucide-react';
import type { MarketWideState, PrimaryFilterInfo, StockOverviewItem } from '@/services/api';
import FadeText from '@/components/ui/FadeText';
import ScoreGauge from '@/components/ui/ScoreGauge';
import { tfLabel } from '@/lib/timeframes';
import { failureRuleText, formatUnix, primaryFilterSteps } from '@/lib/primaryFilter';
import { ACCENT, Collapsible, EmptyRow, Panel, PanelHeader, formatPct, type Accent } from './Panel';

function SymbolRow({
  symbol,
  name,
  changePct,
  selected,
  accent,
  onSelect,
  right,
  action,
}: {
  symbol: string;
  name?: string;
  changePct?: number;
  selected: boolean;
  accent: Accent;
  onSelect: () => void;
  right?: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <li
      className={`group flex items-center border-l-2 transition-colors ${
        selected ? `${ACCENT[accent].ring} bg-slate-800/50` : 'border-l-transparent hover:bg-slate-800/25'
      }`}
    >
      <button type="button" onClick={onSelect} className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-5 py-2.5 pl-3.5 pr-2 text-left max-sm:gap-7">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline gap-2">
            <span className="font-data text-sm font-semibold text-slate-100 max-sm:text-base">{symbol}</span>
            {changePct !== undefined && (
              <span className={`font-data text-[10px] max-sm:text-[11px] ${changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>{formatPct(changePct)}</span>
            )}
          </span>
          <FadeText className="text-[11px] text-slate-500 max-sm:text-xs">{name || symbol}</FadeText>
        </span>
        {right}
      </button>
      {action}
    </li>
  );
}

export function WatchlistPanel({
  watchlist,
  items,
  selectedSymbol,
  pending,
  onSelect,
  onRemove,
  className = '',
}: {
  watchlist: string[];
  items: Record<string, StockOverviewItem>;
  selectedSymbol: string | null;
  pending: Record<string, boolean>;
  onSelect: (symbol: string) => void;
  onRemove: (symbol: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(true);

  return (
    <Panel className={className}>
      <PanelHeader
        icon={Bookmark}
        title="Takip Listem"
        accent="blue"
        count={watchlist.length}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />
      <Collapsible open={open}>
        {watchlist.length === 0 ? (
          <EmptyRow>
            Listeniz boş. Üstteki aramadan hisse bulup <span className="text-slate-300">+</span> ile ekleyin.
          </EmptyRow>
        ) : (
          <ul className="scrollbar-hide max-h-[380px] divide-y divide-slate-800/60 overflow-y-auto min-[960px]:max-h-[340px]">
            {watchlist.map((symbol) => {
              const item = items[symbol];
              const busy = !!pending[symbol];
              return (
                <SymbolRow
                  key={symbol}
                  symbol={symbol}
                  name={item?.name}
                  changePct={item?.change_pct}
                  selected={selectedSymbol === symbol}
                  accent="blue"
                  onSelect={() => onSelect(symbol)}
                  right={<ScoreGauge score={item?.score} size="sm" />}
                  action={
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRemove(symbol)}
                      title="Takip listesinden çıkar"
                      aria-label={`${symbol} takip listesinden çıkar`}
                      className="mr-2.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-500 transition-all hover:bg-rose-500/10 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-50 lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100 pointer-coarse:opacity-100!"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <X className="h-3.5 w-3.5" />}
                    </button>
                  }
                />
              );
            })}
          </ul>
        )}
      </Collapsible>
    </Panel>
  );
}

type PrimaryTab = 'passed' | 'waiting' | 'failed';

/** Return against BIST 100 over the last sessions, shown when the lists are ranked by it. */
function RelStrength({ value, sessions }: { value?: number | null; sessions: number }) {
  if (value == null) return null;
  return (
    <span
      title={`Son ${sessions} seansta BIST 100'e göre`}
      className={`shrink-0 font-data text-[10px] ${value >= 0 ? 'text-emerald-400/90' : 'text-rose-400/90'}`}
    >
      {value >= 0 ? '+' : ''}
      {value.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} xu
    </span>
  );
}

function MarketWideNote({ state }: { state: MarketWideState }) {
  const index = state.index_return;
  return (
    <div className="flex gap-2 border-b border-slate-800/70 bg-sky-500/[0.06] px-3.5 py-2.5 text-[11px] leading-relaxed text-slate-400">
      <Activity className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" />
      <p>
        <strong className="font-medium text-sky-300">Piyasa geneli kırılım.</strong> {state.rsi_signals}/{state.universe} hisse aynı anda
        RSI sinyali verdi
        {index != null && ` (BIST 100 son ${state.sessions} seansta ${formatPct(index)})`}. Sinyaller endeksin hareketinden geliyor; liste
        endekse göre güce göre sıralandı (<span className="font-data">xu</span>: hissenin getirisi eksi BIST 100, puan).
      </p>
    </div>
  );
}

const LIST_CLASS = 'scrollbar-hide max-h-[380px] divide-y divide-slate-800/60 overflow-y-auto overflow-x-hidden min-[960px]:max-h-[340px]';

export function PrimaryFilterPanel({
  items,
  waiting = [],
  failed = [],
  info,
  marketWide,
  loading,
  timeframe,
  selectedSymbol,
  onSelect,
  className = '',
}: {
  items: StockOverviewItem[];
  /** RSI signal given, waiting for a 5m bar to close above the average */
  waiting?: StockOverviewItem[];
  /** RSI fell back under the trendline after the signal */
  failed?: StockOverviewItem[];
  info?: PrimaryFilterInfo | null;
  /** many stocks signalled at once: show a note and the relative strength the lists are ranked by */
  marketWide?: MarketWideState | null;
  loading: boolean;
  timeframe: string;
  selectedSymbol: string | null;
  onSelect: (symbol: string) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(true);
  const [infoOpen, setInfoOpen] = useState(false);
  const [tab, setTab] = useState<PrimaryTab>('passed');
  const steps = primaryFilterSteps(info, tfLabel(timeframe, 'long'));
  const tabs = [
    { key: 'passed' as const, label: 'Geçen', count: items.length, icon: Filter, hint: 'İki adımı da tamamlayan hisseler',
      activeClass: 'bg-amber-500/10 text-amber-300' },
    { key: 'waiting' as const, label: 'Bekleyen', count: waiting.length, icon: Clock3,
      hint: 'RSI kırılımı geldi; 5 dakikalık bir mumun ortalamanın üstünde kapanması bekleniyor',
      activeClass: 'bg-amber-500/10 text-amber-300' },
    { key: 'failed' as const, label: 'Bozulan', count: failed.length, icon: TrendingDown,
      hint: 'Sinyalden sonra RSI tekrar trend çizgisinin altına indi; hisse listeden çıkarıldı',
      activeClass: 'bg-rose-500/10 text-rose-300' },
  ].filter((t) => t.key === 'passed' || t.count > 0);
  // an emptied list falls back to the passed tab
  const view: PrimaryTab = tabs.some((t) => t.key === tab) ? tab : 'passed';
  const wide = marketWide?.active ? marketWide : null;

  return (
    <Panel className={`border-amber-500/20 ${className}`}>
      <PanelHeader
        icon={Filter}
        title="Ana Filtre"
        accent="amber"
        count={items.length}
        open={open}
        onToggle={() => setOpen((v) => !v)}
      />
      <Collapsible open={open}>
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-4 py-8 font-data text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-400" /> Taranıyor…
          </div>
        ) : (
          <>
            {wide && <MarketWideNote state={wide} />}
            {tabs.length > 1 && (
              <div role="tablist" aria-label="Ana filtre listeleri" className="flex gap-1 border-b border-slate-800/70 px-2.5 py-2">
                {tabs.map((t) => {
                  const active = t.key === view;
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setTab(t.key)}
                      title={t.hint}
                      className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md px-1 py-1.5 text-[11px] font-medium max-sm:py-2 max-sm:text-xs transition-colors ${
                        active ? t.activeClass : 'text-slate-500 hover:bg-slate-800/40 hover:text-slate-300'
                      }`}
                    >
                      <Icon className="h-3 w-3 min-[960px]:max-lg:hidden" />
                      {t.label}
                      <span className={active ? 'opacity-90' : 'text-slate-600'}>{t.count}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {view === 'passed' &&
              (items.length === 0 ? (
                <EmptyRow>Şu an ana filtreyi geçen hisse yok. Liste her taramada yenilenir.</EmptyRow>
              ) : (
                <ul className={LIST_CLASS}>
                  {items.map((item) => (
                    <SymbolRow
                      key={item.symbol}
                      symbol={item.symbol}
                      name={item.name}
                      changePct={item.change_pct}
                      selected={selectedSymbol === item.symbol}
                      accent="amber"
                      onSelect={() => onSelect(item.symbol)}
                      right={
                        <span className="flex shrink-0 items-center gap-2.5">
                          {wide && <RelStrength value={item.rel_strength} sessions={wide.sessions} />}
                          <ScoreGauge score={item.score} size="sm" />
                        </span>
                      }
                    />
                  ))}
                </ul>
              ))}

            {view === 'waiting' && (
              <ul className={LIST_CLASS}>
                {waiting.map((item) => (
                  <SymbolRow
                    key={item.symbol}
                    symbol={item.symbol}
                    name={item.name}
                    changePct={item.change_pct}
                    selected={selectedSymbol === item.symbol}
                    accent="amber"
                    onSelect={() => onSelect(item.symbol)}
                    right={
                      <span className="shrink-0 text-right font-data text-[10px] leading-tight text-slate-500">
                        {item.primary_confirm?.label ?? 'MA'} bekleniyor
                        <br />
                        <span className="text-slate-600">son {formatUnix(item.primary_confirm?.deadline)}</span>
                        {wide && item.rel_strength != null && (
                          <>
                            <br />
                            <RelStrength value={item.rel_strength} sessions={wide.sessions} />
                          </>
                        )}
                      </span>
                    }
                  />
                ))}
              </ul>
            )}

            {view === 'failed' && (
              <ul className={LIST_CLASS}>
                {failed.map((item) => {
                  const c = item.primary_confirm;
                  const move = c?.rsi_price ? ((item.current_price - c.rsi_price) / c.rsi_price) * 100 : null;
                  return (
                    <SymbolRow
                      key={item.symbol}
                      symbol={item.symbol}
                      name={item.name}
                      changePct={item.change_pct}
                      selected={selectedSymbol === item.symbol}
                      accent="amber"
                      onSelect={() => onSelect(item.symbol)}
                      right={
                        <span className="shrink-0 text-right font-data text-[10px] leading-tight text-slate-500">
                          {c?.fail_reason === 'price'
                            ? `fiyat %${c.fail_drop?.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) ?? '—'} düştü`
                            : `RSI çizginin ${c?.fail_gap?.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) ?? '—'} puan altında`}
                          <br />
                          <span className="text-slate-600">
                            {move != null ? `sinyalden beri ${formatPct(move)}` : `bozuldu ${formatUnix(c?.failed_at)}`}
                          </span>
                        </span>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </>
        )}

        <div className="border-t border-slate-800/70">
          <button
            type="button"
            onClick={() => setInfoOpen((v) => !v)}
            aria-expanded={infoOpen}
            className="flex w-full cursor-pointer items-center justify-center gap-1.5 py-2.5 text-[11px] font-medium text-amber-400/80 max-sm:py-3 max-sm:text-xs transition-colors hover:bg-amber-500/10 hover:text-amber-300"
          >
            Filtre nasıl çalışır?
            <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-300 ${infoOpen ? 'rotate-180' : ''}`} />
          </button>
          <Collapsible open={infoOpen}>
            <div className="space-y-2.5 border-t border-slate-800/70 bg-amber-500/[0.03] px-4 py-3.5 text-xs leading-relaxed text-slate-400">
              <p>
                <strong className="text-slate-200">1. RSI kırılımı.</strong> {steps.rsi}
              </p>
              {steps.ma && (
                <p>
                  <strong className="text-slate-200">2. Ortalama teyidi.</strong> {steps.ma}
                </p>
              )}
              <p>
                {steps.ma
                  ? 'İki adım tamamlanınca hisse listeye girer ve bildirim gönderilir; bekleme süresi bitene kadar listede kalır. “Bekleyen” sekmesindeki hisselerde yalnızca 1. adım tamamdır.'
                  : 'Bu adımı geçen hisseler listeye girer ve bildirim gönderilir.'}{' '}
                {failureRuleText(info)}{' '}
                Diğer kurallar yalnızca skoru belirler.
              </p>
            </div>
          </Collapsible>
        </div>
      </Collapsible>
    </Panel>
  );
}

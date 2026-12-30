import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, BellRing, Check, Compass, Filter, Star, X } from 'lucide-react';
import type { AppNotification, StockOverviewItem } from '@/services/api';
import { EmptyRow, Panel, PanelHeader, formatPct, formatPrice } from '@/components/dashboard/Panel';
import { getScoreTier } from '@/components/ui/ScoreGauge';
import FadeText from '@/components/ui/FadeText';
import { formatScore } from '@/lib/score';
import { NOTIFICATION_TONE, summarizeNotification } from '@/lib/notificationSummary';

const ROWS_COLLAPSED = 8;

// ---- Watchlist ------------------------------------------------------------

/** 0–100 band of the score tiers: the ScoreGauge colors at the middle of each quarter */
const SCORE_BANDS = [12.5, 37.5, 62.5, 87.5].map((mid) => getScoreTier(mid).color);

interface Scored {
  symbol: string;
  score: number;
}

/** Stocks sharing a displayed score form one pin, so their ticks and labels never stack. */
interface Pin {
  key: string;
  score: number;
  symbols: string[];
}

const PIN_NAMES = 2; // names written on a pin; the rest become "+N"
const LANE_TOP = [26, 2];
const MAP_HEIGHT = 52;

function pinsOf(items: Scored[]): Pin[] {
  const byScore = new Map<string, Pin>();
  for (const item of items) {
    const key = formatScore(item.score);
    const pin = byScore.get(key);
    if (pin) pin.symbols.push(item.symbol);
    else byScore.set(key, { key, score: item.score, symbols: [item.symbol] });
  }
  return [...byScore.values()].sort((a, b) => a.score - b.score);
}

/** Width of a "KCHOL · MGROS +1 22.5" label in px (mono 11px), with a little air. */
function labelWidth(pin: Pin): number {
  const names = pin.symbols.slice(0, PIN_NAMES).join(' · ');
  const extra = pin.symbols.length > PIN_NAMES ? ` +${pin.symbols.length - PIN_NAMES}` : '';
  return (names.length + extra.length + pin.key.length + 1) * 6.8 + 8;
}

/** Places labels on two lanes above the band, lowest score first; a label that fits on
 * neither lane is left out (its tick stays, the names show on hover). */
function placeLabels(pins: Pin[], width: number): Map<string, { lane: number; left: number }> {
  const placed = new Map<string, { lane: number; left: number }>();
  if (width <= 0) return placed;
  const laneEnd = [-Infinity, -Infinity];
  for (const pin of pins) {
    const w = labelWidth(pin);
    const x = (Math.min(100, Math.max(0, pin.score)) / 100) * width;
    const left = Math.min(Math.max(0, x - w / 2), width - w);
    const lane = laneEnd.findIndex((end) => left >= end + 6);
    if (lane === -1) continue;
    laneEnd[lane] = left + w;
    placed.set(pin.key, { lane, left });
  }
  return placed;
}

/** "KCHOL · MGROS +1 22.5": every name opens its stock, "+N" lists the rest on hover. */
function PinLabel({ pin, all = false }: { pin: Pin; all?: boolean }) {
  const shown = all ? pin.symbols : pin.symbols.slice(0, PIN_NAMES);
  const rest = pin.symbols.slice(shown.length);
  return (
    <>
      {shown.map((sym, i) => (
        <span key={sym}>
          {i > 0 && <span className="text-slate-600"> · </span>}
          <Link href={`/detay/${sym}`} className="hover:underline hover:underline-offset-2">
            {sym}
          </Link>
        </span>
      ))}
      {rest.length > 0 && (
        <span className="text-slate-400" title={rest.join(', ')}>
          {' '}+{rest.length}
        </span>
      )}{' '}
      <span className="opacity-80">{pin.key}</span>
    </>
  );
}

function ScoreMap({ items, active, onHover }: { items: Scored[]; active: string | null; onHover: (s: string | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hoverPin, setHoverPin] = useState<string | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pins = useMemo(() => pinsOf(items), [items]);
  const placed = useMemo(() => placeLabels(pins, width), [pins, width]);
  const average = items.reduce((sum, i) => sum + i.score, 0) / items.length;
  const hidden = pins.filter((p) => !placed.has(p.key)).length;
  const anyActive = Boolean(active || hoverPin);

  return (
    <div className="border-b border-slate-800/80 px-4 pb-4 pt-3.5">
      <div className="mb-2 flex items-baseline justify-between gap-3 text-xs text-slate-400">
        <span className="whitespace-nowrap font-data font-semibold text-slate-300">Skor Haritası</span>
        <span className="font-data text-[11px]">
          ortalama {formatScore(average)}
          {hidden > 0 && <span className="text-slate-500 max-sm:hidden pointer-coarse:hidden"> · {hidden} etiket gizli, üstüne gel</span>}
        </span>
      </div>

      <div ref={ref} className="relative" style={{ height: MAP_HEIGHT }}>
        {pins.map((pin) => {
          const tier = getScoreTier(pin.score);
          const x = Math.min(100, Math.max(0, pin.score));
          const spot = placed.get(pin.key);
          const isActive = hoverPin === pin.key || (active !== null && pin.symbols.includes(active));
          const dim = anyActive && !isActive ? 'opacity-40' : '';
          const tickHeight = spot ? MAP_HEIGHT - LANE_TOP[spot.lane] - 16 : isActive ? 14 : 10;
          const single = pin.symbols.length === 1;
          const tickCls = `absolute bottom-0 flex w-2.5 -translate-x-1/2 justify-center transition-opacity ${dim}`;
          const tickLine = <span className="h-full w-0.5 rounded-full" style={{ background: tier.color }} />;
          return (
            <div
              key={pin.key}
              onMouseEnter={() => {
                setHoverPin(pin.key);
                onHover(pin.symbols[0]);
              }}
              onMouseLeave={() => {
                setHoverPin(null);
                onHover(null);
              }}
            >
              {spot && (
                <span
                  className={`absolute whitespace-nowrap font-data text-[11px] font-semibold transition-opacity ${dim}`}
                  style={{ left: spot.left, top: LANE_TOP[spot.lane], color: tier.color }}
                >
                  <PinLabel pin={pin} />
                </span>
              )}
              {single ? (
                <Link
                  href={`/detay/${pin.symbols[0]}`}
                  aria-label={`${pin.symbols[0]} detayı`}
                  title={`${pin.symbols[0]} ${pin.key}`}
                  className={tickCls}
                  style={{ left: `${x}%`, height: tickHeight }}
                >
                  {tickLine}
                </Link>
              ) : (
                <span className={tickCls} title={`${pin.symbols.join(', ')} · ${pin.key}`} style={{ left: `${x}%`, height: tickHeight }}>
                  {tickLine}
                </span>
              )}
              {/* Full label: over a "+N" pin's own label, or above the tick of a hidden one (touching it,
                  so the pointer can move from the tick to the names) */}
              {((hoverPin === pin.key && (!spot || pin.symbols.length > PIN_NAMES)) || (!spot && active !== null && pin.symbols.includes(active))) && (
                <span
                  className={`absolute z-10 whitespace-nowrap rounded-md border border-slate-700 bg-[#0b0e14] px-1.5 py-0.5 font-data text-[11px] font-semibold ${
                    spot ? '-ml-1.5 -mt-0.5' : '-translate-x-1/2'
                  }`}
                  style={
                    spot
                      ? { left: spot.left, top: LANE_TOP[spot.lane], color: tier.color }
                      : { left: `${Math.min(90, Math.max(10, x))}%`, bottom: tickHeight, color: tier.color }
                  }
                >
                  <PinLabel pin={pin} all />
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-1 flex h-1.5 overflow-hidden rounded-full">
        {SCORE_BANDS.map((color) => (
          <span key={color} className="flex-1 opacity-40" style={{ background: color }} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between font-data text-[10px] text-slate-600">
        <span>0</span>
        <span>25</span>
        <span>50</span>
        <span>75</span>
        <span>100</span>
      </div>
    </div>
  );
}

function Sparkline({ closes }: { closes: number[] | undefined }) {
  if (!closes || closes.length < 2) {
    return <span className="block h-8 w-full rounded bg-slate-800/30" aria-hidden />;
  }
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;
  const points = closes.map((c, i) => `${((i / (closes.length - 1)) * 120).toFixed(1)},${(30 - ((c - min) / span) * 28).toFixed(1)}`).join(' ');
  const up = closes[closes.length - 1] >= closes[0];
  const color = up ? '#34d399' : '#fb7185';
  return (
    <svg viewBox="0 0 120 32" preserveAspectRatio="none" className="h-8 w-full" aria-hidden>
      <polygon points={`0,32 ${points} 120,32`} fill={color} fillOpacity="0.07" />
      <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function ScoreRing({ score }: { score: number }) {
  const tier = getScoreTier(score);
  const circumference = 2 * Math.PI * 14;
  const filled = (Math.min(100, Math.max(0, score)) / 100) * circumference;
  return (
    <span className="flex items-center justify-end gap-2">
      <svg viewBox="0 0 34 34" className="h-[30px] w-[30px] shrink-0" aria-hidden>
        <circle cx="17" cy="17" r="14" fill="none" stroke="#1e293b" strokeWidth="3.5" />
        <circle
          cx="17"
          cy="17"
          r="14"
          fill="none"
          stroke={tier.color}
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeDasharray={`${filled} ${circumference}`}
          transform="rotate(-90 17 17)"
        />
      </svg>
      <span className="w-9 text-right font-data text-[13px] font-semibold" style={{ color: tier.color }}>
        {formatScore(score)}
      </span>
    </span>
  );
}

export function WatchlistPanel({
  symbols,
  market,
  closes,
  onRemove,
}: {
  symbols: string[];
  market: Record<string, StockOverviewItem>;
  closes: Record<string, number[]>;
  onRemove: (symbol: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [active, setActive] = useState<string | null>(null);

  // Highest score first; stocks without scan data go last
  const sorted = useMemo(
    () => [...symbols].sort((a, b) => (market[b]?.score ?? -1) - (market[a]?.score ?? -1)),
    [symbols, market]
  );
  const scored = useMemo(
    () => sorted.filter((s) => market[s]).map((s) => ({ symbol: s, score: market[s].score })),
    [sorted, market]
  );
  const visible = expanded ? sorted : sorted.slice(0, ROWS_COLLAPSED);

  return (
    <Panel>
      <PanelHeader
        icon={Star}
        title="Takip Listem"
        subtitle="Skora göre sıralı · çizgiler son 30 seansın kapanışı"
        accent="amber"
        count={symbols.length}
      />
      {symbols.length === 0 ? (
        <EmptyRow>
          Takip listen boş. Üstteki aramadan veya paneldeki yıldız simgesinden hisse ekleyebilirsin.
          <span className="mt-3 block">
            <Link href="/ana-sayfa" className="inline-flex items-center gap-1.5 text-blue-400 hover:text-blue-300">
              Panele git <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </span>
        </EmptyRow>
      ) : (
        <>
          {scored.length > 0 && <ScoreMap items={scored} active={active} onHover={setActive} />}

          <ul className="divide-y divide-slate-800/70">
            {visible.map((symbol) => {
              const item = market[symbol];
              const series = closes[symbol];
              const periodChange = series && series.length > 1 ? (series[series.length - 1] / series[0] - 1) * 100 : null;
              return (
                <li
                  key={symbol}
                  className={`group relative transition-colors ${active === symbol ? 'bg-slate-800/30' : ''}`}
                  onMouseEnter={() => setActive(symbol)}
                  onMouseLeave={() => setActive(null)}
                >
                  <Link
                    href={`/detay/${symbol}`}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 pl-4 pr-11 hover:bg-slate-800/25 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)_minmax(0,1.1fr)_auto]"
                  >
                    <span className="min-w-0 max-sm:col-start-1 max-sm:row-start-1">
                      <span className="flex items-center gap-1.5 font-data text-sm max-sm:text-[15px] font-semibold text-slate-100">
                        {symbol}
                        {item?.has_primary_filter && item.primary_filter_passed && (
                          <span
                            className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1 py-px text-[10px] font-normal text-amber-300"
                            title="Ana filtreyi geçti"
                          >
                            <Filter className="h-2.5 w-2.5" /> filtre
                          </span>
                        )}
                      </span>
                      <FadeText className="text-[11px] text-slate-500 max-sm:text-xs">{item?.name ?? 'Tarama verisi yok'}</FadeText>
                    </span>

                    <span className="hidden sm:block">
                      {item ? (
                        <>
                          <span className="block font-data text-sm font-semibold text-slate-100">₺{formatPrice(item.current_price)}</span>
                          <span className={`block font-data text-[11px] ${item.change_pct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {formatPct(item.change_pct)} <span className="text-slate-600">bugün</span>
                          </span>
                        </>
                      ) : (
                        <span className="text-[11px] text-slate-600">—</span>
                      )}
                    </span>

                    <span className="flex items-center gap-3 max-sm:col-span-2 max-sm:row-start-2">
                      <span className="min-w-0 flex-1">
                        <Sparkline closes={series} />
                      </span>
                      <span
                        className={`w-14 shrink-0 text-right font-data text-[11px] ${
                          periodChange == null ? 'text-slate-600' : periodChange >= 0 ? 'text-emerald-400/80' : 'text-rose-400/80'
                        }`}
                        title="Son 30 seans"
                      >
                        {periodChange == null ? '' : formatPct(periodChange)}
                      </span>
                    </span>

                    <span className="max-sm:col-start-2 max-sm:row-start-1">
                      {item ? <ScoreRing score={item.score} /> : <span className="font-data text-[11px] text-slate-600">--</span>}
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => onRemove(symbol)}
                    aria-label={`${symbol} takipten çıkar`}
                    title="Takipten çıkar"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-slate-600 opacity-100 transition-all hover:bg-rose-500/10 hover:text-rose-400 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 pointer-coarse:opacity-100!"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>

          {sorted.length > ROWS_COLLAPSED && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="w-full cursor-pointer border-t border-slate-800/80 px-4 py-2.5 text-xs text-blue-400 transition-colors hover:bg-slate-800/30 hover:text-blue-300"
            >
              {expanded ? 'Daha az göster' : `Tümünü göster (${sorted.length})`}
            </button>
          )}
        </>
      )}
    </Panel>
  );
}

// ---- Getting started ------------------------------------------------------

export function GettingStarted({
  steps,
}: {
  steps: { label: string; hint: string; done: boolean; href?: string; onClick?: () => void }[];
}) {
  const done = steps.filter((s) => s.done).length;
  // Stays after the last step as a record of what is set up
  const complete = done === steps.length;

  return (
    <Panel>
      <PanelHeader
        icon={complete ? Check : Compass}
        title="Hesap Kurulumu"
        subtitle={complete ? 'Tüm adımlar tamamlandı' : undefined}
        accent={complete ? 'emerald' : 'blue'}
      />
      <div className="px-4 pt-4">
        <div className="flex items-center justify-between text-xs text-slate-400">
          <span>{complete ? 'Tamamlandı' : 'İlerleme'}</span>
          <span className="font-data text-[11px]">
            {done}/{steps.length}
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
          <div className={`h-full rounded-full transition-[width] duration-500 ${complete ? 'bg-emerald-500' : 'bg-blue-500'}`} style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="space-y-1 p-2.5">
        {steps.map((s, i) => {
          const body = (
            <>
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-data text-[11px] ${
                  s.done ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' : 'border-slate-700 text-slate-500'
                }`}
              >
                {s.done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-sm ${s.done ? 'text-slate-400' : 'text-slate-200'}`}>{s.label}</span>
                {!s.done && <span className="block text-[11px] text-slate-500">{s.hint}</span>}
              </span>
              {!s.done && (s.href || s.onClick) && <ArrowRight className="h-4 w-4 shrink-0 text-slate-600" />}
            </>
          );
          const cls = 'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left';
          return (
            <li key={s.label}>
              {!s.done && s.href ? (
                <Link href={s.href} className={`${cls} transition-colors hover:bg-slate-800/40`}>
                  {body}
                </Link>
              ) : !s.done && s.onClick ? (
                <button type="button" onClick={s.onClick} className={`${cls} cursor-pointer transition-colors hover:bg-slate-800/40`}>
                  {body}
                </button>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}

// ---- Recent notifications -------------------------------------------------

const WEEKDAY_SHORT = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
const RECENT_LIMIT = 5;

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** The last five weekdays up to today, oldest first (BIST sends nothing at weekends). */
function lastWeekdays(count = 5): Date[] {
  const days: Date[] = [];
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  while (days.length < count) {
    if (d.getDay() !== 0 && d.getDay() !== 6) days.unshift(new Date(d));
    d.setDate(d.getDate() - 1);
  }
  return days;
}

function whenOf(iso: string, todayKey: string): string {
  const d = new Date(iso);
  if (dayKey(d) === todayKey) return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (dayKey(d) === dayKey(yesterday)) return 'dün';
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

export function RecentNotifications({
  items,
  onShowAll,
  onRead,
}: {
  items: AppNotification[];
  onShowAll: () => void;
  onRead: (n: AppNotification) => void;
}) {
  const [day, setDay] = useState<string | null>(null);

  const days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of items) {
      const k = dayKey(new Date(n.created_at));
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    return lastWeekdays().map((d) => ({ key: dayKey(d), date: d, count: counts.get(dayKey(d)) ?? 0 }));
  }, [items]);
  const todayKey = dayKey(new Date());
  const max = Math.max(1, ...days.map((d) => d.count));
  const weekTotal = days.reduce((sum, d) => sum + d.count, 0);
  const selected = days.find((d) => d.key === day);

  const list = selected ? items.filter((n) => dayKey(new Date(n.created_at)) === selected.key) : items.slice(0, RECENT_LIMIT);

  return (
    <Panel>
      <PanelHeader
        icon={BellRing}
        title="Son Bildirimler"
        accent="blue"
        right={
          <button
            type="button"
            onClick={onShowAll}
            className="inline-flex cursor-pointer items-center gap-1 text-xs text-blue-400 hover:text-blue-300"
          >
            Tümü <ArrowRight className="h-3.5 w-3.5" />
          </button>
        }
      />

      <div className="border-b border-slate-800/80 px-4 pb-3 pt-4">
        <div className="flex h-[72px] items-end gap-2" role="group" aria-label="Günlere göre bildirimler">
          {days.map((d) => {
            const isSelected = d.key === day;
            const isToday = d.key === todayKey;
            const tone = isSelected ? 'bg-blue-500' : !day && isToday ? 'bg-blue-500/70' : 'bg-slate-700/80 group-hover:bg-slate-600';
            return (
              <button
                key={d.key}
                type="button"
                onClick={() => setDay(isSelected ? null : d.key)}
                aria-pressed={isSelected}
                title={`${d.date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })}: ${d.count} bildirim`}
                className="group flex h-full flex-1 cursor-pointer flex-col items-center justify-end gap-1"
              >
                <span className={`font-data text-[10px] ${isSelected ? 'text-blue-300' : 'text-slate-500'}`}>{d.count || ''}</span>
                <span
                  className={`w-full rounded-t transition-colors ${tone}`}
                  style={{ height: d.count ? Math.max(4, (d.count / max) * 38) : 2 }}
                />
                <span className={`font-data text-[11px] ${isSelected ? 'text-slate-100' : isToday ? 'text-slate-300' : 'text-slate-500'}`}>
                  {isToday ? 'Bugün' : WEEKDAY_SHORT[d.date.getDay()]}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
          {selected ? (
            <>
              <span>
                {selected.date.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', weekday: 'long' })} · {selected.count} bildirim
              </span>
              <button type="button" onClick={() => setDay(null)} className="cursor-pointer text-blue-400 hover:text-blue-300">
                Filtreyi kaldır
              </button>
            </>
          ) : (
            <span>Son 5 iş günü {weekTotal} bildirim · güne tıklayıp süz</span>
          )}
        </div>
      </div>

      {list.length === 0 ? (
        <EmptyRow>{selected ? 'Bu gün bildirim gelmedi.' : 'Henüz bildirim yok. Alarmların tetiklendiğinde burada görünecek.'}</EmptyRow>
      ) : (
        <ol className={`divide-y divide-slate-800/70 ${selected ? 'max-h-[420px] overflow-y-auto' : ''}`}>
          {list.map((n) => {
            const summary = summarizeNotification(n);
            const tone = NOTIFICATION_TONE[summary.kind];
            const body = (
              <>
                <span className="w-11 shrink-0 pt-px font-data text-[11px] text-slate-500">{whenOf(n.created_at, todayKey)}</span>
                <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${tone.dot}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">
                    {n.symbol && <span className={`font-data font-semibold ${n.is_read ? 'text-slate-300' : 'text-white'}`}>{n.symbol} </span>}
                    {summary.title && <span className={tone.text}>{summary.title}</span>}
                  </span>
                  <span className={`mt-0.5 text-xs ${summary.kind === 'other' ? 'line-clamp-2' : 'block truncate'} text-slate-500`} title={n.message}>
                    {summary.detail}
                  </span>
                </span>
                {!n.is_read && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-400" title="Okunmadı" />}
              </>
            );
            const cls = 'flex items-start gap-2.5 px-4 py-3';
            return (
              <li key={n.id}>
                {n.symbol ? (
                  <Link href={`/detay/${n.symbol}`} onClick={() => !n.is_read && onRead(n)} className={`${cls} transition-colors hover:bg-slate-800/25`}>
                    {body}
                  </Link>
                ) : (
                  <div className={cls}>{body}</div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

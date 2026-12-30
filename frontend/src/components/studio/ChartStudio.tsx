'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Camera,
  ChevronsRight,
  ExternalLink,
  Info,
  Loader2,
  Magnet,
  Maximize,
  Minimize,
  Minus,
  Moon,
  MousePointer2,
  ScanSearch,
  SearchX,
  ShieldAlert,
  Slash,
  SlidersHorizontal,
  Sun,
  Trash2,
} from 'lucide-react';
import { BrandMark } from '@/components/brand/BrandMark';
import { formatPct, formatPrice } from '@/components/dashboard/Panel';
import { fetchMarketData, fetchWatchlist, type MarketData } from '@/services/api';
import { getAccessToken } from '@/lib/auth';
import { BRAND } from '@/lib/brand';
import { CHART_INTERVALS, CHART_PERIODS, chartStudioHref, withInterval, withPeriod, type ChartConfig } from '@/lib/chartConfig';
import { signalMarkers, signalPriceLines } from '@/lib/primaryFilter';
import { tfLabel } from '@/lib/timeframes';
import { usePersistentState } from '@/lib/usePersistentState';
import StudioChart, { DRAW_COLORS, drawColorIndex, type DrawPoint, type DrawTool, type Drawing, type StudioChartHandle } from './StudioChart';
import { Divider, IconButton, PanelButton, Seg, SidePanel } from './StudioControls';
import { InfoPanel, ToolsPanel, overlayVisible, type StudioPrefs } from './StudioPanels';
import SymbolPicker from './SymbolPicker';

const PREFS_KEY = 'chart-studio-prefs-v1';
const DRAWINGS_KEY = (symbol: string) => `chart-studio-drawings-v1:${symbol}`;
const REFRESH_MS = 15_000;

const DEFAULT_PREFS: StudioPrefs = {
  theme: 'dark',
  left: true,
  right: true,
  chartType: 'candles',
  log: false,
  grid: true,
  volume: true,
  rsi: true,
  trend: true,
  signals: true,
  magnet: false,
  overlays: {},
};
const NO_PREFS: Partial<StudioPrefs> = {};
const NO_DRAWINGS: Drawing[] = [];

const WIDE_QUERY = '(min-width: 1024px)';
const TOUCH_QUERY = '(pointer: coarse)';

function useMedia(query: string, serverValue: boolean): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    [query]
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => serverValue);
}

function isTyping(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

/**
 * Full-screen chart studio (/grafik/[symbol]): the chart with room to work, tool rail and two
 * folding side panels, its own light and dark theme. Settings and drawings stay in this browser.
 */
export default function ChartStudio({ symbol, initialConfig }: { symbol: string; initialConfig: ChartConfig }) {
  const router = useRouter();
  const [config, setConfig] = useState(initialConfig);
  const configKey = `${config.interval}_${config.period}`;

  const [storedPrefs, setStoredPrefs] = usePersistentState(PREFS_KEY, NO_PREFS);
  const prefs = useMemo<StudioPrefs>(() => ({ ...DEFAULT_PREFS, ...storedPrefs }), [storedPrefs]);
  const setPref = useCallback(
    <K extends keyof StudioPrefs>(key: K, value: StudioPrefs[K]) => setStoredPrefs((prev) => ({ ...prev, [key]: value })),
    [setStoredPrefs]
  );
  const [drawings, setDrawings] = usePersistentState(DRAWINGS_KEY(symbol), NO_DRAWINGS);

  // Below 1024px the side panels cover the chart: both start closed and only one opens at a time
  const wide = useMedia(WIDE_QUERY, true);
  const touch = useMedia(TOUCH_QUERY, false);
  const [overlayPanel, setOverlayPanel] = useState<'left' | 'right' | null>(null);
  const leftOpen = wide ? prefs.left : overlayPanel === 'left';
  const rightOpen = wide ? prefs.right : overlayPanel === 'right';
  const togglePanel = (side: 'left' | 'right') => {
    if (wide) setPref(side, !prefs[side]);
    else setOverlayPanel((open) => (open === side ? null : side));
  };

  const [tool, setTool] = useState<DrawTool>('cursor');
  const [pending, setPending] = useState<DrawPoint | null>(null);
  // Off: the cursor comes back after each drawing, so a stray click does not add another one
  const [repeat, setRepeat] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  // The next drawing takes the color used least on this chart
  const nextColor = useMemo(() => {
    const used = DRAW_COLORS.dark.map((_, c) => drawings.filter((d, i) => drawColorIndex(d, i) === c).length);
    return used.indexOf(Math.min(...used));
  }, [drawings]);
  const chartRef = useRef<StudioChartHandle>(null);

  // The payload is kept with the config it was fetched for, so a candle-size switch never shows old bars
  const [loaded, setLoaded] = useState<{ key: string; data: MarketData | null } | null>(null);
  const data = loaded?.key === configKey ? loaded.data : null;
  const loading = loaded?.key !== configKey;

  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const result = await fetchMarketData(symbol, config.interval, config.period);
        if (!cancelled) setLoaded({ key: configKey, data: result });
      } catch (err) {
        console.error('Grafik verisi alınamadı:', err);
        // a failed refresh keeps the bars on screen
        if (!cancelled) setLoaded((prev) => (prev?.key === configKey ? prev : { key: configKey, data: null }));
      }
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [symbol, config.interval, config.period, configKey]);

  useEffect(() => {
    if (!getAccessToken()) return; // the studio is public; the watchlist needs a session
    fetchWatchlist()
      .then((items) => setWatchlist(items.map((i) => i.symbol)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const pickTool = useCallback((next: DrawTool) => {
    chartRef.current?.cancelDraw();
    setPending(null);
    setTool(next);
    if (next === 'cursor') setRepeat(false);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      if (e.key === 'Escape') pickTool('cursor');
      else if (e.altKey && e.code === 'KeyH') pickTool('hline');
      else if (e.altKey && e.code === 'KeyT') pickTool('trend');
      else if (e.altKey && e.code === 'KeyF') chartRef.current?.fit();
      else return;
      e.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [pickTool]);

  const changeConfig = (next: ChartConfig) => {
    setConfig(next);
    setPending(null); // the chart is rebuilt for the new candles
    window.history.replaceState(null, '', chartStudioHref(symbol, next));
  };
  const openSymbol = (next: string) => router.push(chartStudioHref(next, config));

  const addDrawing = useCallback(
    (d: Drawing) => {
      setDrawings((prev) => [...prev, { ...d, color: nextColor }]);
      setPending(null);
      if (!repeat) setTool('cursor');
    },
    [setDrawings, nextColor, repeat]
  );

  const screenshot = () => {
    const canvas = chartRef.current?.screenshot();
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${symbol}-${tfLabel(config.interval)}-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      URL.revokeObjectURL(url);
    });
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen().catch(() => {});
  };

  const overlays = useMemo(() => data?.indicators ?? [], [data]);
  const visibleOverlays = useMemo(() => overlays.filter((o, i) => overlayVisible(prefs, o.name, i)), [overlays, prefs]);
  const priceLines = useMemo(() => (prefs.signals ? signalPriceLines(data?.primary_confirm) : []), [data, prefs.signals]);
  const markers = useMemo(() => (prefs.signals ? signalMarkers(data?.primary_confirm, data?.rsi_pane) : []), [data, prefs.signals]);
  const hasRsi = !!data?.rsi_pane?.rsi?.length;
  const hasVolume = !!data?.candles?.some((c) => (c.volume ?? 0) > 0);
  const hasSignal = signalPriceLines(data?.primary_confirm).length > 0;
  const daily = config.interval === '1d';
  const up = (data?.change_pct ?? 0) >= 0;
  const light = prefs.theme === 'light';
  const periodLabel = CHART_PERIODS.find((p) => p.value === config.period)?.label ?? config.period;

  return (
    <div className="studio flex h-dvh flex-col overflow-hidden bg-s-bg text-s-text" data-theme={prefs.theme}>
      {/* Top bar */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-s-line bg-s-surface px-2.5 max-lg:h-auto max-lg:flex-wrap max-lg:gap-y-1.5 max-lg:py-1.5">
        <Link href="/ana-sayfa" title={`${BRAND.name} paneline dön`} className="shrink-0 rounded-md p-0.5 transition-opacity hover:opacity-80">
          <BrandMark className="h-7 w-7" />
        </Link>
        <span className="flex max-sm:hidden">
          <Divider vertical />
        </span>
        <SymbolPicker symbol={symbol} name={data?.name} onPick={openSymbol} />
        {data && (
          <div className="hidden shrink-0 items-baseline gap-2 md:flex">
            <span className="font-data text-sm font-semibold text-s-strong">₺{formatPrice(data.current_price)}</span>
            <span className={`font-data text-xs ${up ? (light ? 'text-emerald-600' : 'text-emerald-400') : light ? 'text-rose-600' : 'text-rose-400'}`}>
              {formatPct(data.change_pct)}
            </span>
          </div>
        )}

        <div className="scrollbar-hide mx-auto flex min-w-0 items-center gap-2 overflow-x-auto px-2 max-lg:order-last max-lg:w-full max-lg:gap-1.5 max-lg:px-0 max-lg:*:flex-1">
          <Seg label="Mum" options={CHART_INTERVALS} value={config.interval} onChange={(v) => changeConfig(withInterval(config, v))} />
          <Seg label="Aralık" options={CHART_PERIODS} value={config.period} onChange={(v) => changeConfig(withPeriod(config, v))} />
        </div>

        <div className="flex shrink-0 items-center gap-0.5 max-lg:ml-auto">
          <span className="flex items-center gap-1.5 lg:hidden">
            <PanelButton icon={SlidersHorizontal} label="Ayarlar" active={leftOpen} onClick={() => togglePanel('left')} />
            <PanelButton icon={Info} label="Bilgi" active={rightOpen} onClick={() => togglePanel('right')} />
            <span className="flex max-sm:hidden">
              <Divider vertical />
            </span>
          </span>
          <span className="flex max-sm:hidden">
            <IconButton icon={Camera} label="Grafiği PNG olarak indir" onClick={screenshot} disabled={!data} />
            <IconButton icon={fullscreen ? Minimize : Maximize} label={fullscreen ? 'Tam ekrandan çık' : 'Tam ekran'} onClick={toggleFullscreen} />
          </span>
          <IconButton
            icon={light ? Moon : Sun}
            label={light ? 'Koyu temaya geç' : 'Açık temaya geç'}
            onClick={() => setPref('theme', light ? 'dark' : 'light')}
          />
          <span className="flex max-sm:hidden">
            <Divider vertical />
          </span>
          <a
            href={`/detay/${symbol}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Hisse detay sayfası (yeni sekme)"
            className="hidden items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-s-muted transition-colors hover:bg-s-hover hover:text-s-strong sm:inline-flex"
          >
            Detay <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {/* Tool rail */}
        <nav aria-label="Çizim araçları" className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-s-line bg-s-surface py-2">
          <IconButton icon={MousePointer2} label="İmleç" shortcut="Esc" active={tool === 'cursor'} onClick={() => pickTool('cursor')} />
          <IconButton icon={Minus} label="Yatay seviye" shortcut="Alt+H" active={tool === 'hline'} onClick={() => pickTool('hline')} />
          <IconButton icon={Slash} label="Trend çizgisi" shortcut="Alt+T" active={tool === 'trend'} onClick={() => pickTool('trend')} />
          <Divider />
          <IconButton icon={Magnet} label="Mıknatıs" active={prefs.magnet} onClick={() => setPref('magnet', !prefs.magnet)} />
          <IconButton icon={ScanSearch} label="Tüm geçmişi sığdır" shortcut="Alt+F" onClick={() => chartRef.current?.fit()} />
          <IconButton icon={ChevronsRight} label="Son muma git" onClick={() => chartRef.current?.toLatest()} />
          <Divider />
          <IconButton icon={Trash2} label="Çizimleri sil" disabled={drawings.length === 0} onClick={() => setDrawings([])} />
        </nav>

        <SidePanel side="left" title="Ayarlar" icon={SlidersHorizontal} open={leftOpen} docked={wide} onToggle={() => togglePanel('left')}>
            <ToolsPanel
              prefs={prefs}
              setPref={setPref}
              overlays={overlays}
              hasRsi={hasRsi}
              hasVolume={hasVolume}
              hasSignal={hasSignal}
              drawings={drawings}
              daily={daily}
              onHighlight={setHighlightId}
              onRecolor={(id) =>
                setDrawings((prev) => prev.map((d, i) => (d.id === id ? { ...d, color: (drawColorIndex(d, i) + 1) % DRAW_COLORS.dark.length } : d)))
              }
              onRemoveDrawing={(id) => setDrawings((prev) => prev.filter((d) => d.id !== id))}
              onClearDrawings={() => setDrawings([])}
            />
        </SidePanel>

        <main className="relative min-w-0 flex-1">
          {data && data.candles?.length > 0 ? (
            <StudioChart
              key={configKey}
              ref={chartRef}
              theme={prefs.theme}
              candles={data.candles}
              daily={daily}
              title={`${symbol} · ${tfLabel(config.interval)}`}
              overlays={visibleOverlays}
              rsiPane={data.rsi_pane}
              showRsi={prefs.rsi && hasRsi}
              showTrend={prefs.trend}
              showVolume={prefs.volume}
              chartType={prefs.chartType}
              logScale={prefs.log}
              showGrid={prefs.grid}
              magnet={prefs.magnet}
              priceLines={priceLines}
              markers={markers}
              drawings={drawings}
              tool={tool}
              drawColor={DRAW_COLORS[prefs.theme][nextColor]}
              highlightId={highlightId}
              onDraw={addDrawing}
              onPendingChange={setPending}
            />
          ) : loading ? (
            <div className="flex h-full items-center justify-center gap-2 font-data text-xs text-s-faint">
              <Loader2 className="h-4 w-4 animate-spin text-blue-500" /> Grafik hazırlanıyor
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
              <SearchX className="h-8 w-8 text-rose-500" />
              <p className="text-sm font-semibold text-s-strong">{symbol} için grafik verisi bulunamadı</p>
              <p className="max-w-sm text-xs text-s-muted">Kod hatalı olabilir ya da hisse taranan evrende değildir. Üstten başka bir hisse seçebilirsiniz.</p>
            </div>
          )}

          {tool !== 'cursor' && (
            <div className="pointer-events-none absolute inset-x-2 top-10 z-30 flex justify-center max-sm:bottom-10 max-sm:top-auto">
              <div className="flex items-center gap-1 rounded-lg border border-s-line bg-s-surface py-1 pl-3 pr-1 text-xs text-s-text shadow-lg">
                <span className="mr-2">
                  {tool === 'hline' ? 'Yatay seviye: fiyata' : pending ? 'Trend çizgisi: bitiş noktasına' : 'Trend çizgisi: başlangıç noktasına'}{' '}
                  {touch ? 'dokunun' : 'tıklayın'}
                </span>
                <button
                  type="button"
                  onClick={() => setRepeat((v) => !v)}
                  aria-pressed={repeat}
                  title="Açıkken araç, her çizimden sonra seçili kalır"
                  className={`pointer-events-auto cursor-pointer whitespace-nowrap rounded-md px-2 py-1.5 transition-colors ${
                    repeat ? 'bg-blue-500/15 text-blue-500' : 'text-s-muted hover:bg-s-hover hover:text-s-strong'
                  }`}
                >
                  Art arda
                </button>
                <button
                  type="button"
                  onClick={() => pickTool('cursor')}
                  title="Esc"
                  className="pointer-events-auto cursor-pointer rounded-md px-2 py-1.5 text-s-muted transition-colors hover:bg-s-hover hover:text-s-strong"
                >
                  Vazgeç
                </button>
              </div>
            </div>
          )}
        </main>

        <SidePanel side="right" title="Hisse Bilgisi" icon={Info} open={rightOpen} docked={wide} onToggle={() => togglePanel('right')}>
          {data && <InfoPanel data={data} symbol={symbol} theme={prefs.theme} watchlist={watchlist} onPick={openSymbol} />}
        </SidePanel>
      </div>

      {/* Status bar with the legal disclaimer (required on every page) */}
      <footer className="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-s-line bg-s-surface px-3 text-[11px] text-s-faint">
        <p className="flex min-w-0 items-center gap-2">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span className="truncate" title={`Gösterge ve skorlar yatırım danışmanlığı kapsamında değildir. ${BRAND.disclaimer}`}>
            <strong className="font-semibold text-s-muted">Yasal uyarı: </strong>
            Gösterge ve skorlar yatırım danışmanlığı kapsamında değildir. {BRAND.disclaimer} Fiyatlar yaklaşık 15 dakika gecikmelidir.
          </span>
          <Link href="/yasal" className="shrink-0 text-s-muted underline-offset-2 hover:text-s-strong hover:underline">
            Yasal
          </Link>
        </p>
        <p className="hidden shrink-0 font-data md:block">
          {data ? `${data.candles.length} mum · ` : ''}
          {tfLabel(config.interval)} · {periodLabel} · {BRAND.name}
        </p>
      </footer>
    </div>
  );
}

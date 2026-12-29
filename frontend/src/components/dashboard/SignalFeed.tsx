import { Activity } from 'lucide-react';
import type { SignalEvent, StockOverviewItem } from '@/services/api';
import { formatBarTime } from '@/lib/primaryFilter';
import { EmptyRow, Panel, PanelHeader, formatPct, formatPrice } from './Panel';

const num = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

const time = (at: number) =>
  new Date(at * 1000).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' });

const KINDS = {
  signal: { dot: 'bg-amber-400', badge: 'text-amber-300', label: '1. adım' },
  confirmed: { dot: 'bg-emerald-400', badge: 'text-emerald-300', label: 'geçti' },
  failed: { dot: 'bg-rose-400', badge: 'text-rose-300', label: 'bozuldu' },
  expired: { dot: 'bg-slate-500', badge: 'text-slate-400', label: 'süre doldu' },
} as const;

function describe(e: SignalEvent, label: string): { title: string; detail: string } {
  const signal = e.signal_price ? `₺${formatPrice(e.signal_price)}` : '—';
  if (e.kind === 'confirmed') {
    return {
      title: 'Ana filtreden geçti',
      detail: `${formatBarTime(e.bar)} mumu${e.price ? ` ₺${formatPrice(e.price)}` : ''} ile ${label} üstünde kapandı · sinyal ${signal}`,
    };
  }
  if (e.kind === 'failed') {
    return {
      title: 'Sinyal bozuldu',
      detail:
        e.reason === 'price' && e.drop != null
          ? `Fiyat sinyalden %${num(e.drop)} düştü (${signal} → ₺${formatPrice(e.price ?? 0)})`
          : `RSI çizginin ${e.gap != null ? `${num(e.gap)} puan ` : ''}altına döndü · sinyal ${signal}`,
    };
  }
  if (e.kind === 'expired') {
    return {
      title: 'Bekleme süresi doldu',
      detail: e.confirmed
        ? `Filtreden geçmişti, pencere kapanışta doldu ve listeden çıktı · sinyal ${signal}`
        : `${label} teyidi gelmeden pencere kapandı · sinyal ${signal}`,
    };
  }
  return {
    title: e.stage === 'near' ? 'RSI çizgiye yaklaştı (erken sinyal)' : 'RSI kırılımı',
    detail: `Sinyal fiyatı ${signal} · ${label} teyidi bekleniyor`,
  };
}

/** What happened in the primary filter today, newest first; a row opens the stock. */
export default function SignalFeed({
  events,
  items,
  confirmLabel = '5dk MA(20)',
  loading,
  selectedSymbol,
  onSelect,
}: {
  events: SignalEvent[];
  items: Record<string, StockOverviewItem>;
  confirmLabel?: string;
  loading?: boolean;
  selectedSymbol?: string | null;
  onSelect: (symbol: string) => void;
}) {
  const today = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', timeZone: 'Europe/Istanbul' });
  return (
    <Panel>
      <PanelHeader
        icon={Activity}
        title="Bugünün Sinyal Akışı"
        subtitle="Ana filtrede bugün olanlar, en yeni üstte. Satıra tıklayınca hisse açılır."
        accent="blue"
        right={<span className="font-data text-[11px] text-slate-500">{today} · {events.length} olay</span>}
      />
      {events.length === 0 ? (
        <EmptyRow>{loading ? 'Yükleniyor…' : 'Bugün henüz ana filtrede bir hareket yok.'}</EmptyRow>
      ) : (
        <ol className="max-h-[420px] divide-y divide-slate-800/60 overflow-y-auto">
          {events.map((e) => {
            const kind = KINDS[e.kind] ?? KINDS.signal;
            const { title, detail } = describe(e, confirmLabel);
            const now = items[e.symbol]?.current_price;
            const since = now && e.signal_price ? ((now - e.signal_price) / e.signal_price) * 100 : null;
            return (
              <li key={`${e.kind}-${e.symbol}-${e.at}`}>
                <button
                  type="button"
                  onClick={() => onSelect(e.symbol)}
                  className={`grid w-full cursor-pointer grid-cols-[44px_10px_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-800/30 ${
                    selectedSymbol === e.symbol ? 'bg-slate-800/40' : ''
                  }`}
                >
                  <span className="pt-px font-data text-xs text-slate-500">{time(e.at)}</span>
                  <span className={`mt-1.5 h-2.5 w-2.5 rounded-full ${kind.dot}`} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-slate-200">
                      <span className="font-data font-semibold text-slate-100">{e.symbol}</span> · {title}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-500">{detail}</span>
                  </span>
                  <span className="flex flex-col items-end gap-1">
                    <span className={`rounded-md border border-slate-800 px-2 py-0.5 font-data text-[10px] uppercase tracking-[0.16em] ${kind.badge}`}>
                      {kind.label}
                    </span>
                    {since != null && (
                      <span
                        className={`font-data text-[10px] ${since >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                        title="Sinyal fiyatından bu yana değişim"
                      >
                        {formatPct(since)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Panel>
  );
}

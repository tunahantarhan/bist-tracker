import { Route } from 'lucide-react';
import type { MarketData } from '@/services/api';
import { tfLabel } from '@/lib/timeframes';
import { SIGNAL_COLORS, confirmWindowText, failureText, formatBarTime, formatUnix, signalLevels } from '@/lib/primaryFilter';
import { Heading, Panel, formatPrice } from '@/components/dashboard/Panel';

type Tone = 'amber' | 'emerald' | 'fuchsia' | 'slate';

const BADGE: Record<Tone, string> = {
  amber: 'bg-amber-400 text-[#0b0e14]',
  emerald: 'bg-emerald-400 text-[#0b0e14]',
  fuchsia: 'bg-fuchsia-400 text-[#0b0e14]', // SIGNAL_COLORS.threshold
  slate: 'bg-slate-700 text-slate-300',
};

const pct = (v: number) => v.toLocaleString('tr-TR', { maximumFractionDigits: 2 });

function Card({ mark, tone, title, value, detail }: { mark: string; tone: Tone; title: string; value: string; detail?: string }) {
  return (
    <li className="rounded-xl border border-slate-800/80 bg-[#0d1118] p-3.5">
      <div className="flex items-center gap-2">
        <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-data text-[10px] font-bold ${BADGE[tone]}`}>
          {mark}
        </span>
        <span className="text-xs font-medium text-slate-300">{title}</span>
      </div>
      <p className="mt-2.5 font-data text-sm text-slate-100">{value}</p>
      {detail && <p className="mt-1 text-[11px] leading-relaxed text-slate-500">{detail}</p>}
    </li>
  );
}

/** Where the price stands between the failure threshold and the signal price. */
function DistanceBar({ price, signal, threshold }: { price: number; signal: number; threshold: number }) {
  const top = Math.max(price, signal) * 1.01;
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - threshold) / (top - threshold)) * 100));
  const room = ((price - threshold) / price) * 100;
  const now = pos(price);
  // keep the price label inside the bar's width
  const nowShift = now > 85 ? '-translate-x-full' : now < 15 ? '' : '-translate-x-1/2';
  return (
    <div className="mt-4">
      <div className="relative h-4 font-data text-[11px]">
        <span className="absolute left-0" style={{ color: SIGNAL_COLORS.threshold }}>
          Bozulma ₺{formatPrice(threshold)}
        </span>
        <span className="absolute -translate-x-1/2" style={{ left: `${pos(signal)}%`, color: SIGNAL_COLORS.signal }}>
          Sinyal ₺{formatPrice(signal)}
        </span>
      </div>
      <div className="relative mt-1.5 h-2 rounded-full bg-slate-800/80">
        <span className="absolute left-0 top-0 h-2 w-1.5 rounded-l-full" style={{ backgroundColor: SIGNAL_COLORS.threshold }} />
        <span className="absolute -top-[3px] h-3.5 w-0.5 -translate-x-1/2" style={{ left: `${pos(signal)}%`, backgroundColor: SIGNAL_COLORS.signal }} />
        <span
          className="absolute -top-1 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-[#12161f] bg-slate-100"
          style={{ left: `${now}%` }}
        />
      </div>
      <div className="relative mt-1.5 h-4 font-data text-[11px] text-slate-200">
        <span className={`absolute whitespace-nowrap ${nowShift}`} style={{ left: `${now}%` }}>
          Anlık fiyat ₺{formatPrice(price)}
        </span>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        {room > 0 ? (
          <>
            Fiyat bozulma eşiğine <span className="font-data text-slate-300">%{pct(room)}</span> uzaklıkta.
          </>
        ) : (
          <>Fiyat bozulma eşiğinin altında.</>
        )}
      </p>
    </div>
  );
}

/** One line for an armed signal: both steps, how long it stays listed, and the failure threshold. */
export default function SignalJourney({ data }: { data: MarketData }) {
  const confirm = data.primary_confirm;
  const levels = signalLevels(confirm);
  if (!confirm || !levels) return null;

  const failed = !!confirm.failed_at;
  const tf = tfLabel(data.primary_filter_timeframe ?? '4h');
  const drop = confirm.fail_drop_pct ?? 0;
  const signalTime = formatUnix(confirm.signal_at ?? confirm.armed_at);

  const confirmCard = confirm.confirmed_at
    ? {
        tone: 'emerald' as Tone,
        value: `${formatBarTime(confirm.confirm_bar)} mumu · ₺${formatPrice(confirm.confirm_close ?? 0)}`,
        detail: `Kapanış, ortalamanın (₺${formatPrice(confirm.confirm_average ?? 0)}) üstünde.`,
      }
    : failed
      ? { tone: 'slate' as Tone, value: 'Aranmıyor', detail: 'Sinyal teyitten önce bozuldu.' }
      : {
          tone: 'slate' as Tone,
          value: 'Bekleniyor',
          detail:
            confirm.last_close != null && confirm.average != null
              ? `Son mum (${formatBarTime(confirm.last_bar)}) ₺${formatPrice(confirm.last_close)} · ortalama ₺${formatPrice(confirm.average)}`
              : undefined,
        };

  return (
    <Panel className="p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Heading className="inline-flex items-center gap-1.5">
          <Route className="h-3.5 w-3.5 text-amber-300" /> Sinyalin Yolculuğu
        </Heading>
        <span className="text-[11px] text-slate-500">İki adım, listede kalma süresi ve bozulma eşiği</span>
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <Card
          mark="1"
          tone="amber"
          title={`RSI kırılımı · ${tf}`}
          value={`${signalTime} · ₺${formatPrice(levels.signal)}`}
          detail="RSI düşen trend çizgisini yukarı kesti."
        />
        <Card mark="2" title={`${confirm.label} teyidi`} {...confirmCard} />
        <Card
          mark="⏱"
          tone="slate"
          title="Listede kalma"
          value={failed ? `${formatUnix(confirm.failed_at)} · bozuldu` : `${formatUnix(confirm.deadline)}’a kadar`}
          detail={failed ? failureText(confirm) : `Bekleme penceresi: ${confirmWindowText(confirm.window_sessions)}.`}
        />
        <Card
          mark="!"
          tone="fuchsia"
          title="Bozulma eşiği"
          value={levels.threshold != null ? `₺${formatPrice(levels.threshold)} (−%${pct(drop)})` : 'Fiyat eşiği kapalı'}
          detail={`Fiyat bu eşiğin altına inerse ya da RSI çizginin ${pct(data.rules_breakdown?.find((r) => r.is_primary_filter)?.indicator_2_params?.near_gap ?? 5)} puan altına dönerse sinyal bozulur.`}
        />
      </ul>
      {levels.threshold != null && !failed && (
        <DistanceBar price={data.current_price} signal={levels.signal} threshold={levels.threshold} />
      )}
    </Panel>
  );
}

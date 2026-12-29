import { ArrowUpRight, CandlestickChart } from 'lucide-react';
import { chartStudioHref, type ChartConfig } from '@/lib/chartConfig';

/**
 * Entry point to the full-screen chart studio (new tab). A faint, slow glow makes it noticed;
 * on hover the background fills from left to right and the label turns bold. The bold copy is
 * stacked under the regular one, so the button does not change width.
 */
export default function ChartStudioLink({ symbol, config, className = '' }: { symbol: string; config?: ChartConfig; className?: string }) {
  const label = 'Grafiği İncele';
  return (
    <a
      href={chartStudioHref(symbol, config)}
      target="_blank"
      rel="noopener noreferrer"
      title={`${symbol} grafiğini tam ekran inceleme ekranında aç (yeni sekme)`}
      className={`studio-cta group relative isolate inline-flex items-center gap-2 overflow-hidden rounded-lg border border-emerald-500/35 bg-emerald-500/[0.06] px-3.5 py-2 text-[13px] text-emerald-200 transition-colors duration-300 hover:border-emerald-400/60 hover:text-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/50 ${className}`}
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 -z-10 origin-left scale-x-0 bg-gradient-to-r from-emerald-500/30 via-emerald-500/20 to-sky-500/15 transition-transform duration-500 ease-out group-hover:scale-x-100 group-focus-visible:scale-x-100"
      />
      <CandlestickChart className="h-4 w-4 text-emerald-400 transition-colors group-hover:text-emerald-300" />
      <span className="grid">
        <span className="col-start-1 row-start-1 font-medium transition-opacity duration-200 group-hover:opacity-0">{label}</span>
        <span aria-hidden="true" className="col-start-1 row-start-1 font-bold opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          {label}
        </span>
      </span>
      <ArrowUpRight className="h-3.5 w-3.5 text-emerald-500/70 transition-transform duration-300 group-hover:-translate-y-px group-hover:translate-x-0.5 group-hover:text-emerald-300" />
    </a>
  );
}

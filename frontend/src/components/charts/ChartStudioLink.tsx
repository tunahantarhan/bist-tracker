import { CandlestickChart } from 'lucide-react';
import { ACTION_BUTTON, ACTION_BUTTON_IDLE } from '@/components/dashboard/Panel';
import { chartStudioHref, type ChartConfig } from '@/lib/chartConfig';

/** Entry point to the full-screen chart studio (new tab), styled like the other stock actions. */
export default function ChartStudioLink({ symbol, config }: { symbol: string; config?: ChartConfig }) {
  return (
    <a
      href={chartStudioHref(symbol, config)}
      target="_blank"
      rel="noopener noreferrer"
      title={`${symbol} grafiğini tam ekran inceleme ekranında aç (yeni sekme)`}
      className={`${ACTION_BUTTON} ${ACTION_BUTTON_IDLE}`}
    >
      <CandlestickChart className="h-3.5 w-3.5" />
      Grafiği İncele
    </a>
  );
}

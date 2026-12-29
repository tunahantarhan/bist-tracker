import type { Metadata } from 'next';
import ChartStudio from '@/components/studio/ChartStudio';
import { parseChartConfig } from '@/lib/chartConfig';

type Props = {
  params: Promise<{ symbol: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params;
  return { title: `${decodeURIComponent(symbol).toUpperCase()} Grafik` };
}

/** Full-screen chart studio; `?mum=4h&aralik=6mo` opens it on the chart the user came from. */
export default async function ChartStudioPage({ params, searchParams }: Props) {
  const { symbol } = await params;
  const query = await searchParams;
  const code = decodeURIComponent(symbol).toUpperCase();
  return <ChartStudio key={code} symbol={code} initialConfig={parseChartConfig(first(query.mum), first(query.aralik))} />;
}

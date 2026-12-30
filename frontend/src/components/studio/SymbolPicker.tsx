'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { fetchUniverse } from '@/services/api';

const MAX_RESULTS = 30;
const normalize = (value: string) => value.toLocaleLowerCase('tr-TR');

/** The stock on screen; opens a search over the scanned universe ("/" opens it too). */
export default function SymbolPicker({ symbol, name, onPick }: { symbol: string; name?: string; onPick: (symbol: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [stocks, setStocks] = useState<{ symbol: string; name: string }[] | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const show = () => {
    setOpen(true);
    setQuery('');
    setActive(0);
    if (!stocks) fetchUniverse().then(setStocks).catch(() => setStocks([]));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === '/' && !typing) {
        e.preventDefault();
        show();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const q = normalize(query.trim());
  const results = (stocks ?? [])
    .filter((s) => !q || normalize(s.symbol).includes(q) || normalize(s.name).includes(q))
    .sort((a, b) => Number(normalize(b.symbol).startsWith(q)) - Number(normalize(a.symbol).startsWith(q)))
    .slice(0, MAX_RESULTS);

  const pick = (s: string) => {
    setOpen(false);
    if (s !== symbol) onPick(s);
  };

  return (
    <div ref={wrapperRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : show())}
        title="Hisse değiştir (/)"
        className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border border-s-line px-2.5 py-1 transition-colors hover:border-s-faint hover:bg-s-hover"
      >
        <Search className="h-3.5 w-3.5 shrink-0 text-s-muted" />
        <span className="font-data text-base font-bold tracking-tight text-s-strong">{symbol}</span>
        {name && name !== symbol && <span className="hidden max-w-[220px] truncate text-xs text-s-muted xl:inline">{name}</span>}
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-s-muted" />
      </button>

      {open && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-80 overflow-hidden rounded-lg border border-s-line bg-s-surface shadow-2xl">
          <div className="flex items-center gap-2 border-b border-s-line px-3 py-2">
            <Search className="h-3.5 w-3.5 text-s-faint" />
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((i) => Math.min(i + 1, results.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((i) => Math.max(i - 1, 0));
                } else if (e.key === 'Enter' && results[active]) {
                  pick(results[active].symbol);
                } else if (e.key === 'Escape') {
                  setOpen(false);
                }
              }}
              placeholder="Hisse ara… (ör. THYAO)"
              className="w-full bg-transparent text-sm text-s-strong placeholder:text-s-faint focus:outline-none"
            />
          </div>
          <ul className="max-h-80 overflow-y-auto py-1" role="listbox" aria-label="Hisseler">
            {stocks === null ? (
              <li className="px-3 py-3 text-xs text-s-faint">Yükleniyor…</li>
            ) : results.length === 0 ? (
              <li className="px-3 py-3 text-xs text-s-faint">Sonuç yok.</li>
            ) : (
              results.map((s, i) => (
                <li key={s.symbol} role="option" aria-selected={i === active}>
                  <button
                    type="button"
                    onMouseEnter={() => setActive(i)}
                    onClick={() => pick(s.symbol)}
                    className={`flex w-full cursor-pointer items-center gap-3 px-3 py-1.5 text-left ${i === active ? 'bg-s-hover' : ''}`}
                  >
                    <span className={`w-16 shrink-0 font-data text-xs font-semibold ${s.symbol === symbol ? 'text-blue-500' : 'text-s-strong'}`}>
                      {s.symbol}
                    </span>
                    <span className="truncate text-xs text-s-muted">{s.name}</span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

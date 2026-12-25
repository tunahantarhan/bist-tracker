'use client';

import { useState, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Check, Loader2, X, SlidersHorizontal } from 'lucide-react';
import { createAlert, CustomAlert, deleteAlert, fetchAlerts, fetchRules } from '@/services/api';
import { getAccessToken } from '@/lib/auth';
import { Rule } from '@/types';

interface StockAlertDropdownProps {
  symbol: string;
  buttonClassName?: string;
}

export default function StockAlertDropdown({ symbol, buttonClassName }: StockAlertDropdownProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [rules, setRules] = useState<Rule[]>([]);
  const [userAlerts, setUserAlerts] = useState<CustomAlert[]>([]);
  // True until the first rules/alerts response for this symbol (only shown inside the open dropdown)
  const [loading, setLoading] = useState(true);
  const [togglingRuleId, setTogglingRuleId] = useState<number | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  // The panel lives in a portal with fixed position: cards with overflow-hidden (detail hero)
  // would clip it. Right-aligned to the button, moved left/up when the viewport is too small.
  useLayoutEffect(() => {
    if (!isOpen) return; // a stale position is replaced before the next open paints
    const place = () => {
      const button = dropdownRef.current?.getBoundingClientRect();
      if (!button) return;
      const margin = 8;
      const width = Math.min(352, window.innerWidth - margin * 2);
      let left = button.right - width;
      if (left < margin) left = Math.min(button.left, window.innerWidth - width - margin);
      left = Math.max(margin, left);
      const height = panelRef.current?.offsetHeight ?? 0;
      let top = button.bottom + margin;
      if (height && top + height > window.innerHeight - margin && button.top - height - margin > margin) {
        top = button.top - height - margin;
      }
      setPos({ top, left, width });
    };
    place();
    const raf = requestAnimationFrame(place); // again once the panel has its height
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [isOpen, loading, rules.length]);

  // Close dropdown on click outside (the button and the portal panel count as inside)
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => e.key === 'Escape' && setIsOpen(false);
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKey);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [isOpen]);

  // Load available rules and this symbol's alerts (the component is keyed by symbol, so this runs per symbol)
  useEffect(() => {
    if (!getAccessToken() || !symbol) return;
    Promise.all([
      fetchRules().catch(() => [] as Rule[]),
      fetchAlerts().catch(() => [] as CustomAlert[]),
    ])
      .then(([rulesData, alertsData]) => {
        setRules(rulesData.filter((r) => r.is_active && !r.is_primary_filter));
        setUserAlerts(alertsData.filter((a) => a.symbol === symbol.toUpperCase()));
      })
      .finally(() => setLoading(false));
  }, [symbol]);

  // Toggle alert registration for a specific rule
  const handleToggleRuleAlert = async (rule: Rule) => {
    if (!getAccessToken() || !symbol) return;

    setTogglingRuleId(rule.id);
    const existingAlert = userAlerts.find((a) => a.rule_id === rule.id);

    try {
      if (existingAlert) {
        await deleteAlert(existingAlert.id);
        setUserAlerts((prev) => prev.filter((a) => a.id !== existingAlert.id));
      } else {
        const newAlert = await createAlert({
          symbol: symbol.toUpperCase(),
          rule_id: rule.id,
          timeframe: rule.timeframe || '15m',
        });
        setUserAlerts((prev) => [...prev, newAlert]);
      }
    } catch (err) {
      console.error('Toggle alert error:', err);
      alert(err instanceof Error ? err.message : 'Sunucuyla bağlantı kurulamadı.');
    } finally {
      setTogglingRuleId(null);
    }
  };

  const activeAlertCount = userAlerts.length;

  return (
    <div ref={dropdownRef} className="relative inline-block text-left">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={
          buttonClassName ||
          `flex items-center space-x-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono font-medium transition-all cursor-pointer ${
            activeAlertCount > 0
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25 shadow-[0_0_10px_rgba(245,158,11,0.2)]'
              : 'bg-[#161b26] border-slate-700 hover:bg-slate-800 text-slate-300 hover:text-white'
          }`
        }
        title="Bu hisse için kural alarmları kur"
      >
        <Bell className={`h-3.5 w-3.5 ${activeAlertCount > 0 ? 'fill-amber-400 text-amber-400' : 'text-slate-400'}`} />
        <span>{activeAlertCount > 0 ? `Alarm (${activeAlertCount})` : 'Alarm Kur'}</span>
      </button>

      {isOpen && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={`${symbol} kural alarmları`}
          style={pos ? { top: pos.top, left: pos.left, width: pos.width } : { top: 0, left: 0, visibility: 'hidden' }}
          className="fixed z-[60] rounded-xl border border-slate-800 bg-[#12161f] p-3 text-left shadow-2xl animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
            <div className="flex items-center space-x-2">
              <SlidersHorizontal className="h-4 w-4 text-amber-400" />
              <span className="font-data text-[13px] font-semibold text-slate-100">{symbol} Kural Alarmları</span>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="p-1 rounded-md text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <p className="text-[11px] text-slate-400 mt-2 mb-3 leading-relaxed">
            Seçtiğiniz kurallar sağlandığında bildirim kutunuz ve kayıtlı e-postanıza anlık uyarı iletilir.
          </p>

          <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
            {loading ? (
              <div className="py-6 flex items-center justify-center space-x-2 text-xs font-mono text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
                <span>Kurallar yükleniyor...</span>
              </div>
            ) : rules.length === 0 ? (
              <div className="py-4 text-center text-xs text-slate-500">Kullanılabilir özel kural bulunamadı.</div>
            ) : (
              rules.map((rule) => {
                const isChecked = userAlerts.some((a) => a.rule_id === rule.id);
                const isProcessing = togglingRuleId === rule.id;

                return (
                  <div
                    key={rule.id}
                    onClick={() => !isProcessing && handleToggleRuleAlert(rule)}
                    className={`flex items-center justify-between p-2 rounded-lg border text-xs cursor-pointer select-none transition-all ${
                      isChecked
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                        : 'bg-slate-900/40 border-slate-800 hover:bg-slate-800/40 text-slate-300'
                    }`}
                  >
                    <div className="flex flex-col min-w-0 pr-2">
                      <span className="font-medium truncate text-[11px]">{rule.name}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Periyot: {rule.timeframe?.toUpperCase()}
                      </span>
                    </div>

                    <div className="shrink-0 flex items-center justify-center">
                      {isProcessing ? (
                        <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                      ) : (
                        <div
                          className={`h-4 w-4 rounded border flex items-center justify-center transition-colors ${
                            isChecked
                              ? 'bg-amber-500 border-amber-400 text-slate-950'
                              : 'border-slate-600 bg-slate-800'
                          }`}
                        >
                          {isChecked && <Check className="h-3 w-3 stroke-[3]" />}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

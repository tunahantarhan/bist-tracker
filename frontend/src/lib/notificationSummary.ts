import type { AppNotification } from '@/services/api';

export type NotificationKind = 'passed' | 'failed' | 'alert' | 'other';

export interface NotificationSummary {
  kind: NotificationKind;
  /** Short lower-case title shown after the symbol ("ana filtre geçti") */
  title: string;
  /** One line taken from the message: the confirming bar, the failure reason or the rule */
  detail: string;
}

export const NOTIFICATION_TONE: Record<NotificationKind, { dot: string; text: string }> = {
  passed: { dot: 'bg-emerald-400', text: 'text-emerald-300' },
  failed: { dot: 'bg-rose-400', text: 'text-rose-300' },
  alert: { dot: 'bg-blue-400', text: 'text-blue-300' },
  other: { dot: 'bg-slate-500', text: 'text-slate-300' },
};

// a TL amount without a sentence's closing full stop ("₺4,23." -> "₺4,23")
const PRICE = '₺[\\d.,]*\\d';

function capitalize(text: string): string {
  return text ? text[0].toLocaleUpperCase('tr-TR') + text.slice(1) : text;
}

/** Reads the backend's alert sentences (alert_dispatcher) back into a title and a short detail.
 * Unknown wording falls back to the whole message, so older notifications still read fine. */
export function summarizeNotification(n: Pick<AppNotification, 'message'>): NotificationSummary {
  const msg = n.message.trim();

  if (msg.includes('sinyali bozuldu')) {
    const reason = msg.match(/bozuldu:\s*(.+?)\.\s+(?=Sinyal fiyatı|güncel fiyat|Hisse)/i)?.[1];
    return { kind: 'failed', title: 'sinyal bozuldu', detail: reason ? capitalize(reason) : msg };
  }

  if (msg.includes('koşulunu sağladı')) {
    const bar = msg.match(new RegExp(`5 dk mum (${PRICE}) ile (?:\\S+ )?(MA\\(\\d+\\))`));
    const price = msg.match(new RegExp(`Güncel fiyat: (${PRICE})`))?.[1];
    const detail = bar ? `5 dk mum ${bar[1]} ile ${bar[2]} üstünde kapandı` : price ? `Güncel fiyat ${price}` : 'RSI trend kırılımı';
    return { kind: 'passed', title: 'ana filtre geçti', detail };
  }

  const rule = msg.match(/'([^']+)' kuralı sağlandı/)?.[1];
  if (rule) {
    return { kind: 'alert', title: 'alarm', detail: `${rule} sağlandı` };
  }

  return { kind: 'other', title: '', detail: msg };
}

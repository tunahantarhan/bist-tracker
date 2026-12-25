import { MailCheck } from 'lucide-react';
import type { UserProfile } from '@/services/api';
import { formatDate, relativeTime } from '@/lib/time';

export function initialsOf(profile: Pick<UserProfile, 'first_name' | 'last_name' | 'email'>): string {
  const text = `${profile.first_name?.[0] ?? ''}${profile.last_name?.[0] ?? ''}`;
  return (text || profile.email[0]).toLocaleUpperCase('tr-TR');
}

export interface ProfileStats {
  watchlist: number;
  activeAlerts: number;
  totalAlerts: number;
  triggeredAlerts: number;
  unread: number;
}

/** The brand mark's idea drawn large and out of focus: RSI breaking its descending trendline. */
function BrandMotif() {
  return (
    <svg
      viewBox="0 0 1220 300"
      preserveAspectRatio="none"
      aria-hidden
      className="pointer-events-none absolute inset-0 h-full w-full opacity-60 blur-[5px]"
      style={{
        maskImage: 'linear-gradient(to right, transparent 25%, black 70%)',
        WebkitMaskImage: 'linear-gradient(to right, transparent 25%, black 70%)',
      }}
    >
      <line x1="560" y1="40" x2="1220" y2="250" stroke="#3b82f6" strokeOpacity=".4" strokeWidth="3" strokeDasharray="9 9" />
      <polyline
        points="520,250 600,150 660,205 720,170 790,235 850,215 910,262 960,238 1010,250 1060,150 1110,95 1170,60 1220,40"
        fill="none"
        stroke="#a855f7"
        strokeOpacity=".55"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      <circle cx="1028" cy="214" r="22" fill="#34d399" fillOpacity=".2" />
      <circle cx="1028" cy="214" r="8" fill="#34d399" fillOpacity=".8" />
    </svg>
  );
}

function Figure({ value, label, tone = 'text-slate-100', onClick }: { value: number; label: string; tone?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group min-w-0 flex-1 cursor-pointer px-4 py-1 text-left transition-colors first:pl-1 sm:px-5"
    >
      <span className={`block font-data text-2xl font-semibold ${tone}`}>{value}</span>
      <span className="mt-0.5 block whitespace-nowrap text-xs text-slate-400 group-hover:text-slate-200">{label}</span>
    </button>
  );
}

function Chip({ tone, children }: { tone: 'emerald' | 'amber'; children: React.ReactNode }) {
  const cls = tone === 'emerald' ? 'border-emerald-500/30 text-emerald-300' : 'border-amber-500/35 text-amber-300';
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs ${cls}`}>{children}</span>;
}

export default function ProfileHero({
  profile,
  stats,
  onNavigate,
}: {
  profile: UserProfile;
  stats: ProfileStats;
  onNavigate: (tab: 'ozet' | 'alarmlar' | 'bildirimler' | 'hesap') => void;
}) {
  const fullName = [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.email;

  return (
    <section className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-gradient-to-b from-[#121826] to-[#0e131c]">
      <BrandMotif />

      <div className="relative flex flex-col gap-6 p-5 md:p-7 xl:flex-row xl:items-center">
        <div className="flex min-w-0 flex-1 flex-col gap-5 sm:flex-row sm:items-center">
          <div className="relative w-fit shrink-0">
            <div className="rounded-[22px] bg-gradient-to-br from-blue-500/70 via-slate-700 to-emerald-500/60 p-px">
              <div className="flex h-20 w-20 items-center justify-center rounded-[21px] bg-[#0d1118] font-data text-2xl font-semibold text-slate-100">
                {initialsOf(profile)}
              </div>
            </div>
            {profile.is_verified && (
              <span
                className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[#121826] bg-emerald-500 text-[#0b0e14]"
                title="E-posta doğrulandı"
              >
                <MailCheck className="h-3 w-3" strokeWidth={2.5} />
              </span>
            )}
          </div>

          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight text-white md:text-[32px] md:leading-tight">{fullName}</h1>
            <p className="mt-2 text-sm text-slate-400">
              <span className="font-data text-[13px]">{profile.email}</span>
              <span className="mx-2 text-slate-600">·</span>
              {formatDate(profile.created_at)} tarihinden beri üye
              <span className="mx-2 text-slate-600">·</span>
              son giriş {relativeTime(profile.last_login_at, '—').toLocaleLowerCase('tr-TR')}
            </p>
            {(!profile.is_verified || profile.is_admin) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {!profile.is_verified && <Chip tone="amber">E-posta doğrulama bekliyor</Chip>}
                {profile.is_admin && (
                  <Chip tone={profile.totp_enabled ? 'emerald' : 'amber'}>
                    Yönetici · {profile.totp_enabled ? '2FA açık' : '2FA kapalı'}
                  </Chip>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex divide-x divide-slate-800 rounded-xl border border-slate-800/80 bg-[#0b0e14]/80 px-3 py-3 backdrop-blur-sm sm:px-4">
          <Figure value={stats.watchlist} label="hisse takipte" onClick={() => onNavigate('ozet')} />
          <Figure
            value={stats.activeAlerts}
            label={stats.totalAlerts > stats.activeAlerts ? `aktif alarm · ${stats.totalAlerts - stats.activeAlerts} duraklatıldı` : 'aktif alarm'}
            onClick={() => onNavigate('alarmlar')}
          />
          <Figure value={stats.triggeredAlerts} label="tetiklenen alarm" onClick={() => onNavigate('alarmlar')} />
          <Figure
            value={stats.unread}
            label="okunmamış"
            tone={stats.unread > 0 ? 'text-blue-300' : 'text-slate-100'}
            onClick={() => onNavigate('bildirimler')}
          />
        </div>
      </div>
    </section>
  );
}

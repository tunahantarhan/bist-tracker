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

function Figure({ value, label, shortLabel, title, tone = 'text-slate-100', onClick }: {
  value: number;
  label: string;
  shortLabel: string; // phones: four figures share one row
  title?: string;
  tone?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className="group min-w-0 flex-1 cursor-pointer px-1 py-1 text-center transition-colors sm:px-5 sm:text-left sm:first:pl-1 xl:flex-auto"
    >
      <span className={`block font-data text-2xl font-semibold max-sm:text-xl ${tone}`}>{value}</span>
      <span className="mt-0.5 block whitespace-nowrap text-xs text-slate-400 group-hover:text-slate-200 max-sm:text-[11px]">
        <span className="sm:hidden">{shortLabel}</span>
        <span className="max-sm:hidden">{label}</span>
      </span>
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

      <div className="relative flex flex-col gap-6 p-5 max-sm:gap-4 max-sm:p-4 md:p-7 xl:flex-row xl:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-5 max-sm:items-start max-sm:gap-3.5">
          <div className="relative w-fit shrink-0">
            <div className="rounded-[22px] bg-gradient-to-br from-blue-500/70 via-slate-700 to-emerald-500/60 p-px">
              <div className="flex h-20 w-20 items-center justify-center rounded-[21px] bg-[#0d1118] font-data text-2xl max-sm:h-14 max-sm:w-14 max-sm:text-lg font-semibold text-slate-100">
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
            <h1 className="truncate text-2xl font-semibold tracking-tight text-white max-sm:text-xl md:text-[32px] md:leading-tight">{fullName}</h1>
            {/* One line where it fits; below xl the e-mail has its own line */}
            <div className="mt-2 text-sm text-slate-400 max-sm:mt-1 max-sm:text-xs">
              <span className="block truncate font-data text-[13px] max-sm:text-xs xl:inline">{profile.email}</span>
              <span className="mx-2 hidden text-slate-600 xl:inline">·</span>
              <span className="block max-xl:mt-1 xl:inline">
                <span className="sm:hidden">Üyelik </span>
                {formatDate(profile.created_at)}
                <span className="max-sm:hidden"> tarihinden beri üye</span>
                <span className="mx-2 text-slate-600">·</span>
                <span className="whitespace-nowrap">son giriş {relativeTime(profile.last_login_at, '—').toLocaleLowerCase('tr-TR')}</span>
              </span>
            </div>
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

        <div className="flex shrink-0 divide-x divide-slate-800 rounded-xl border border-slate-800/80 bg-[#0b0e14]/80 px-1 py-2.5 backdrop-blur-sm sm:px-4 sm:py-3">
          <Figure value={stats.watchlist} label="hisse takipte" shortLabel="takipte" onClick={() => onNavigate('ozet')} />
          <Figure
            value={stats.activeAlerts}
            label="aktif alarm"
            shortLabel="aktif alarm"
            title={stats.totalAlerts > stats.activeAlerts ? `${stats.totalAlerts - stats.activeAlerts} alarm duraklatıldı` : undefined}
            onClick={() => onNavigate('alarmlar')}
          />
          <Figure value={stats.triggeredAlerts} label="tetiklenen alarm" shortLabel="tetiklenen" onClick={() => onNavigate('alarmlar')} />
          <Figure
            value={stats.unread}
            label="okunmamış"
            shortLabel="okunmamış"
            tone={stats.unread > 0 ? 'text-blue-300' : 'text-slate-100'}
            onClick={() => onNavigate('bildirimler')}
          />
        </div>
      </div>
    </section>
  );
}

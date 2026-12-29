import { Rule, RuleParams } from '@/types';
import { clearSession, getAccessToken, getRefreshToken, LoginResponse, saveSession } from '@/lib/auth';

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://127.0.0.1:8000/api/v1';
export const API_URL = API_BASE_URL;

// ---------------------------------------------------------------------------
// Core HTTP + silent token refresh
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  status: number;
  /** Machine-readable reason sent by the backend, e.g. "email_not_verified" */
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const buildHeaders = (extra?: HeadersInit, tokenOverride?: string | null): Record<string, string> => {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = tokenOverride ?? getAccessToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return { ...headers, ...(extra as Record<string, string> | undefined) };
};

let refreshPromise: Promise<string | null> | null = null;

/**
 * Exchanges the refresh token for a new token pair. Concurrent callers share a single
 * in-flight request. Resolves to the new access token, or null when the session is over.
 */
export function refreshSession(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;

  const refreshToken = getRefreshToken();
  if (!refreshToken) return Promise.resolve(null);

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      });
      if (!res.ok) return null;
      const data: LoginResponse = await res.json();
      saveSession(data);
      return data.access_token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

function endSession(): never {
  clearSession();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('session-expired'));
  }
  throw new ApiError('Oturum süreniz doldu.', 401);
}

async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
  const doFetch = (token?: string | null) =>
    fetch(url, { ...options, headers: buildHeaders(options.headers, token) });

  let res: Response;
  try {
    res = await doFetch();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    throw new ApiError('Sunucuya bağlanılamadı. Lütfen biraz bekleyip tekrar deneyin.', 0);
  }

  if (res.status !== 401 || typeof window === 'undefined' || !getAccessToken()) {
    return res;
  }

  const newToken = await refreshSession();
  if (!newToken) endSession();
  return doFetch(newToken);
}

/** Turns a FastAPI error body (string, {code, message} or validation list) into an ApiError. */
async function toApiError(res: Response, fallback: string): Promise<ApiError> {
  try {
    const data = await res.json();
    const detail = data.detail;
    if (Array.isArray(detail)) {
      const message = detail
        .map((d: { msg?: string }) => (d.msg || '').replace(/^Value error, /, ''))
        .filter(Boolean)
        .join(', ');
      return new ApiError(message || fallback, res.status, 'validation_error');
    }
    if (detail && typeof detail === 'object') {
      return new ApiError(detail.message || fallback, res.status, detail.code);
    }
    return new ApiError(detail || fallback, res.status);
  } catch {
    return new ApiError(fallback, res.status);
  }
}

async function requestJson<T>(path: string, options: RequestInit = {}, errorMessage = 'İstek başarısız oldu'): Promise<T> {
  const res = await fetchWithAuth(`${API_BASE_URL}${path}`, { cache: 'no-store', ...options });
  if (!res.ok) throw await toApiError(res, errorMessage);
  return res.json();
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface TrendChecks {
  peak: boolean;
  second_peak: boolean;
  rising_break: boolean;
  low_break: boolean;
  fresh: boolean;
  confirmed: boolean;
  /** line falls at least `min_slope` points per bar */
  steep?: boolean;
  /** RSI itself dipped to `max_rsi_dip` after the second peak */
  rsi_dip?: boolean;
  /** early signal: RSI rising just under the line (only when `near_gap` > 0) */
  near?: boolean;
}

/** Second step of the primary filter: after the RSI signal a 5m bar must close above its MA(N) */
export interface PrimaryConfirm {
  /** bars of the moving average, e.g. 20 */
  length: number;
  /** candle size of the average, e.g. "5m" */
  timeframe: string;
  /** short label, e.g. "5dk MA(20)" */
  label: string;
  /** sessions the stock waits for the confirmation after the RSI signal */
  window_sessions?: number;
  /** latest closed bar: its average, close, start time and whether it closed above */
  average: number | null;
  last_close?: number | null;
  last_bar?: string | null;
  /** the bar has to close this far above the average: average × (1 + margin_pct / 100) */
  margin_pct?: number;
  /** the signal fails once the price is this many percent under the signal price (0 = off) */
  fail_drop_pct?: number;
  threshold?: number | null;
  above?: boolean | null;
  /** Unix seconds: RSI signal (stock armed), end of the waiting window, confirmation */
  armed_at: number | null;
  /** trade time of the price that gave the RSI signal */
  signal_at?: number | null;
  deadline: number | null;
  confirmed_at: number | null;
  /** the window is over; the same breakout does not start a second signal (detail page only) */
  window_ended?: boolean;
  /** price when the RSI signal came */
  rsi_price?: number | null;
  /** the bar that confirmed the signal */
  confirm_bar?: string | null;
  confirm_close?: number | null;
  confirm_average?: number | null;
  /** Unix seconds when the signal failed and why: RSI back under the line (RSI, line and gap at
   * that moment) or the price `fail_drop` percent under the signal price */
  failed_at?: number | null;
  fail_reason?: 'rsi' | 'price' | null;
  fail_rsi?: number | null;
  fail_line?: number | null;
  fail_gap?: number | null;
  fail_price?: number | null;
  fail_drop?: number | null;
}

/** Live settings of both primary filter steps (for the "how it works" texts) */
export interface PrimaryFilterInfo {
  name: string;
  timeframe: string;
  lookback: number;
  min_peak: number;
  max_trend_end: number;
  confirm_bars: number;
  max_bars_since_break: number;
  near_gap: number;
  confirm: {
    length: number; timeframe: string; label: string; window_sessions: number; margin_pct?: number; fail_drop_pct?: number;
  } | null;
}

/** A scan where a large share of the universe gave an RSI signal at once (index-driven move) */
export interface MarketWideState {
  active: boolean;
  rsi_signals: number;
  universe: number;
  ratio: number;
  threshold: number;
  /** BIST 100 return over `sessions` sessions, in percent */
  index_return: number | null;
  sessions: number;
}

export interface RuleBreakdownItem {
  id: number;
  name: string;
  timeframe?: string;
  is_primary_filter?: boolean;
  condition_text: string;
  condition?: string;
  target_type?: 'static' | 'indicator' | string;
  indicator_1?: string;
  indicator_1_params?: RuleParams | null;
  indicator_2?: string | null;
  indicator_2_params?: RuleParams | null;
  static_value?: number | null;
  is_met: boolean;
  score_impact: number;
  earned_score: number;
  current_value?: number | null;
  target_value?: number | null;
  slope?: number | null;
  peak_rsi?: number | null;
  peak_qualifies?: boolean | null;
  /** RSI_TRENDLINE breakout checks (backend `RuleEngine.trendline_signal`) */
  trend_checks?: TrendChecks | null;
  break_bars_ago?: number | null;
  line_at_break?: number | null;
  stage?: 'break' | 'near' | null;
  rsi_dip?: number | null;
  near_gap?: number | null;
  /** Unix seconds of the RSI signal this primary row is held by: the breakout is no longer
   * fresh, but the stock is still listed, so the step keeps its points until it fails */
  held_since?: number | null;
  error?: string;
}

export interface IndicatorOverlay {
  name: string;
  color: string;
  data: { time: string | number; value: number }[];
}

export interface RsiPaneData {
  rsi: { time: string | number; value: number }[];
  trendline: { time: string | number; value: number }[];
  slope?: number | null;
  peak_rsi?: number | null;
  /** Why the line is or is not drawn, e.g. "İkinci tepe oluşmadı, düşen trend yok" */
  trend_note?: string | null;
}

export interface Candle {
  time: string | number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Shares traded in the bar (0 when Yahoo has none) */
  volume?: number;
}

export interface PeriodicReturnItem {
  label: string;
  period: string;
  change_pct: number;
}

export interface StockFundamentals {
  market_cap?: number | null;
  pe_ratio?: number | null;
  pb_ratio?: number | null;
  free_float_pct?: number | null;
  year_high?: number | null;
  year_low?: number | null;
  /** traded value in TL: today's session so far and the 3-month daily average (information only) */
  turnover_today?: number | null;
  turnover_avg?: number | null;
}

export interface MarketData {
  symbol: string;
  name?: string;
  interval?: string;
  period?: string | null;
  current_price: number;
  change_pct: number;
  /** Official previous session close the change is measured against */
  prev_close?: number | null;
  /** Unix seconds of the trade the price reflects (feed is delayed for BIST) */
  price_time?: number | null;
  delay_minutes?: number;
  market_state?: MarketState;
  candles: Candle[];
  score?: number;
  primary_filter_passed?: boolean;
  /** RSI step alone (the filter itself may wait for the average, see `primary_confirm`) */
  primary_rsi_passed?: boolean;
  primary_confirm?: PrimaryConfirm | null;
  primary_filter_timeframe?: string;
  has_primary_filter?: boolean;
  rules_breakdown?: RuleBreakdownItem[];
  indicators?: IndicatorOverlay[];
  rsi_pane?: RsiPaneData;
  periodic_returns?: PeriodicReturnItem[];
  fundamentals?: StockFundamentals;
}

export type MarketState = 'open' | 'auction' | 'closed';

export interface TickerItem {
  symbol: string;
  current_price: number;
  change_pct: number;
}

export interface MacroItem {
  symbol: string;
  label: string;
  current_price: number;
  change_pct: number;
  prefix: string;
  suffix: string;
  as_of?: number | null;
}

export interface StockOverviewItem {
  symbol: string;
  name: string;
  current_price: number;
  change_pct: number;
  score: number;
  primary_filter_passed: boolean;
  primary_rsi_passed?: boolean;
  primary_confirm?: PrimaryConfirm | null;
  has_primary_filter: boolean;
  /** return over the last few sessions minus BIST 100's, in percentage points */
  rel_strength?: number | null;
  /** traded value in TL: today's session so far and the 3-month daily average (information only) */
  turnover_today?: number | null;
  turnover_avg?: number | null;
}

/** One line of today's primary filter feed (backend `signal_event`) */
export interface SignalEvent {
  kind: 'signal' | 'confirmed' | 'failed' | 'expired';
  symbol: string;
  name?: string;
  /** Unix seconds: the signal's trade time, the end of the confirming bar, the failing scan,
   *  or the close that ended the window */
  at: number;
  signal_price?: number | null;
  stage?: 'break' | 'near' | null;
  /** confirmed, expired: close of the confirming bar; failed (price): the price at the failure */
  price?: number | null;
  bar?: string | null;
  /** confirmed: Unix seconds of the scan that confirmed it (`seen_at - at` = alert latency) */
  seen_at?: number | null;
  reason?: 'rsi' | 'price' | null;
  drop?: number | null;
  gap?: number | null;
  /** expired: whether the signal had passed the second step before its window closed */
  confirmed?: boolean;
}

export interface MarketOverviewResponse {
  items: StockOverviewItem[];
  rsi_passed: StockOverviewItem[];
  /** RSI signal given, waiting for a 5m bar to close above the average */
  primary_waiting?: StockOverviewItem[];
  /** RSI fell back under the trendline after the signal (listed until the window ends) */
  primary_failed?: StockOverviewItem[];
  primary_filter?: PrimaryFilterInfo | null;
  /** today's signals, confirmations and failures, newest first */
  signal_events?: SignalEvent[];
  /** set when many stocks signal at once; the lists are then ranked by `rel_strength` */
  market_wide?: MarketWideState | null;
  top_scored: StockOverviewItem[];
  top_priced: StockOverviewItem[];
  primary_filter_timeframe?: string;
  /** Unix seconds of the scan that produced this payload */
  generated_at?: number;
  /** `warming`: the very first scan is still running; items are partial */
  status?: 'ready' | 'warming';
  progress?: { done: number; total: number };
  quotes_as_of?: number | null;
  delay_minutes?: number;
  market_state?: MarketState;
  scan_seconds?: number;
  universe_size?: number;
}

export interface AppNotification {
  id: number;
  user_id: number;
  rule_id: number | null;
  symbol: string | null;
  message: string;
  is_read: boolean;
  created_at: string;
}

export interface CustomAlert {
  id: number;
  symbol: string;
  rule_id: number | null;
  timeframe: string;
  is_active: boolean;
  created_at: string;
  last_triggered_at?: string | null;
}

export interface UserProfile {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  tier: string;
  is_active: boolean;
  is_admin: boolean;
  is_verified: boolean;
  totp_enabled: boolean;
  terms_accepted_at: string;
  created_at: string;
  last_login_at: string | null;
}

export interface DataPipelineStats {
  calls_last_hour: number;
  total_calls: number;
  rate_limited: number;
  failures: number;
  breaker_open: boolean;
  breaker_seconds_left: number;
  last_rate_limit_at: number | null;
  max_rps: number;
  cached_quotes: number;
  last_quote_refresh: number | null;
  symbols_cached: number;
  frames_cached: number;
  candles_cached: number;
  full_fetches: number;
  delta_fetches: number;
  derived: number;
  l2_restores: number;
  scan_running: boolean;
  scan_progress: { done: number; total: number };
  last_scan_seconds: number | null;
  snapshot_generated_at: number | null;
  snapshot_items: number;
  memoised_symbols: number;
}

export interface AdminStats {
  total_users: number;
  active_stocks: number;
  active_rules: number;
  data_pipeline?: DataPipelineStats;
}

export interface AdminUserItem {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  tier: 'FREE' | 'STANDARD' | 'PREMIUM';
  is_admin: boolean;
  is_active: boolean;
  is_verified: boolean;
  totp_enabled: boolean;
  created_at: string;
  last_login_at: string | null;
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

async function postPublic<T>(path: string, body: unknown, errorMessage: string): Promise<T> {
  // Auth endpoints never go through the refresh flow (a wrong password is also a 401)
  let res: Response;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Sunucuya bağlanılamadı. Lütfen biraz bekleyip tekrar deneyin.', 0);
  }
  if (!res.ok) throw await toApiError(res, errorMessage);
  return res.json();
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  return postPublic('/auth/login', { email, password }, 'Giriş başarısız oldu.');
}

export async function register(payload: {
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  terms_accepted: boolean;
}): Promise<{ message: string; email: string }> {
  return postPublic('/auth/register', payload, 'Kayıt başarısız oldu.');
}

export async function verifyEmail(token: string): Promise<{ message: string; email: string }> {
  return postPublic('/auth/verify-email', { token }, 'E-posta doğrulanamadı.');
}

export async function resendVerification(email: string): Promise<{ message: string }> {
  return postPublic('/auth/resend-verification', { email }, 'E-posta gönderilemedi.');
}

export async function forgotPassword(email: string): Promise<{ message: string }> {
  return postPublic('/auth/forgot-password', { email }, 'İstek gönderilemedi.');
}

export async function resetPassword(token: string, password: string): Promise<{ message: string }> {
  return postPublic('/auth/reset-password', { token, password }, 'Şifre güncellenemedi.');
}

export interface AdminLoginResponse {
  status: 'totp_required' | 'totp_setup_required';
  mfa_token: string;
  totp_secret?: string | null;
  otpauth_uri?: string | null;
}

export async function adminLogin(email: string, password: string): Promise<AdminLoginResponse> {
  return postPublic('/auth/admin/login', { email, password }, 'Giriş başarısız oldu.');
}

export async function adminVerifyTotp(mfaToken: string, code: string): Promise<LoginResponse> {
  return postPublic('/auth/admin/totp', { mfa_token: mfaToken, code }, 'Doğrulama başarısız oldu.');
}

export async function fetchMe(): Promise<UserProfile> {
  return requestJson('/auth/me', {}, 'Profil alınamadı');
}

export async function updateProfile(payload: { first_name: string; last_name: string }): Promise<UserProfile> {
  return requestJson('/auth/me', { method: 'PATCH', body: JSON.stringify(payload) }, 'Profil güncellenemedi.');
}

/** Changes the password; the backend revokes other sessions and returns a fresh pair for this one. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const tokens = await requestJson<LoginResponse>(
    '/auth/change-password',
    { method: 'POST', body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }) },
    'Şifre değiştirilemedi.'
  );
  saveSession(tokens);
}

export async function logoutAllSessions(): Promise<void> {
  await requestJson('/auth/logout-all', { method: 'POST' }, 'Oturumlar kapatılamadı.');
  clearSession();
}

export async function deleteAccount(password: string): Promise<void> {
  await requestJson('/auth/delete-account', { method: 'POST', body: JSON.stringify({ password }) }, 'Hesap silinemedi.');
  clearSession();
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export async function fetchRules(): Promise<Rule[]> {
  return requestJson('/rules', {}, 'Kurallar alınamadı');
}

export async function createRule(
  data: Omit<Rule, 'id' | 'created_at' | 'updated_at'>
): Promise<Rule> {
  return requestJson('/rules', { method: 'POST', body: JSON.stringify(data) }, 'Kural eklenemedi');
}

// Used for both editing and the active/passive toggle
export async function updateRule(id: number, ruleData: Partial<Rule>): Promise<Rule> {
  return requestJson(`/rules/${id}`, { method: 'PATCH', body: JSON.stringify(ruleData) }, 'Kural güncellenemedi');
}

export async function deleteRule(id: number): Promise<{ detail: string }> {
  return requestJson(`/rules/${id}`, { method: 'DELETE' }, 'Kural silinemedi');
}

/** Adds the default rule suite; existing rule names and a second primary filter are skipped. */
export async function seedDefaultRules(): Promise<Rule[]> {
  return requestJson('/rules/seed-defaults', { method: 'POST' }, 'Varsayılan kurallar eklenemedi');
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

export async function fetchMarketData(
  symbol: string,
  interval: string = '4h',
  period: string = '6mo',
  signal?: AbortSignal
): Promise<MarketData> {
  const params = new URLSearchParams({ interval, period });
  return requestJson(`/market/${encodeURIComponent(symbol)}?${params.toString()}`, { signal }, 'Piyasa verisi alınamadı');
}

export async function fetchMarketOverview(): Promise<MarketOverviewResponse> {
  return requestJson('/market/overview', {}, 'Piyasa özeti alınamadı');
}

/** Last 30 daily closes per symbol, oldest first (watchlist sparklines; at most 100 symbols) */
export async function fetchRecentCloses(symbols: string[]): Promise<Record<string, number[]>> {
  if (symbols.length === 0) return {};
  const query = encodeURIComponent(symbols.join(','));
  const res = await requestJson<{ closes: Record<string, number[]> }>(`/market/closes?symbols=${query}`, {}, 'Kapanışlar alınamadı');
  return res.closes;
}

export async function fetchTicker(): Promise<TickerItem[]> {
  try {
    return await requestJson<TickerItem[]>('/market/ticker');
  } catch (err) {
    console.warn('Ticker fetch warning:', err);
    return [];
  }
}

export async function fetchMacroData(): Promise<MacroItem[]> {
  try {
    return await requestJson<MacroItem[]>('/market/macro');
  } catch (err) {
    console.warn('Macro market data fetch warning:', err);
    return [];
  }
}

/** Full selectable catalog (symbol + company name). */
export async function fetchUniverse(): Promise<{ symbol: string; name: string }[]> {
  return requestJson('/market/universe', {}, 'Hisse evreni alınamadı');
}

/** Symbols currently scanned by the engine. */
export async function fetchActiveUniverse(): Promise<string[]> {
  return requestJson('/market/universe/active', {}, 'Aktif hisse evreni alınamadı');
}

export async function updateActiveUniverse(symbols: string[]): Promise<{ status: string; active_count: number }> {
  return requestJson(
    '/market/universe/update',
    { method: 'POST', body: JSON.stringify(symbols) },
    'Evren güncellenirken bir hata oluştu'
  );
}

// ---------------------------------------------------------------------------
// Watchlist
// ---------------------------------------------------------------------------

export async function fetchWatchlist(): Promise<{ id: number; symbol: string }[]> {
  return requestJson('/watchlist/', {}, 'Takip listesi alınamadı');
}

export async function addToWatchlist(symbol: string) {
  return requestJson(`/watchlist/${encodeURIComponent(symbol)}`, { method: 'POST' }, 'Hisse eklenemedi');
}

export async function removeFromWatchlist(symbol: string) {
  return requestJson(`/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' }, 'Hisse silinemedi');
}

// ---------------------------------------------------------------------------
// Custom alerts
// ---------------------------------------------------------------------------

export async function fetchAlerts(): Promise<CustomAlert[]> {
  return requestJson('/alerts', {}, 'Alarmlar alınamadı');
}

export async function createAlert(payload: { symbol: string; rule_id: number | null; timeframe: string }): Promise<CustomAlert> {
  return requestJson('/alerts', { method: 'POST', body: JSON.stringify(payload) }, 'Alarm eklenirken bir hata oluştu.');
}

export async function setAlertActive(id: number, isActive: boolean): Promise<CustomAlert> {
  return requestJson(`/alerts/${id}`, { method: 'PATCH', body: JSON.stringify({ is_active: isActive }) }, 'Alarm güncellenemedi.');
}

export async function deleteAlert(id: number): Promise<void> {
  await requestJson(`/alerts/${id}`, { method: 'DELETE' }, 'Alarm silinirken bir hata oluştu.');
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

export async function fetchNotifications(limit: number = 20): Promise<AppNotification[]> {
  return requestJson(`/notifications?limit=${limit}`, {}, 'Bildirimler alınamadı');
}

export async function fetchUnreadNotificationCount(): Promise<number> {
  try {
    const data = await requestJson<{ unread_count: number }>('/notifications/unread-count');
    return data.unread_count ?? 0;
  } catch {
    return 0;
  }
}

export async function markNotificationAsRead(id: number): Promise<void> {
  await requestJson(`/notifications/${id}/read`, { method: 'PATCH' });
}

export async function markAllNotificationsAsRead(): Promise<void> {
  await requestJson('/notifications/read-all', { method: 'PATCH' });
}

export async function deleteNotification(id: number): Promise<void> {
  await requestJson(`/notifications/${id}`, { method: 'DELETE' });
}

export async function clearAllNotifications(): Promise<void> {
  await requestJson('/notifications/clear-all', { method: 'DELETE' });
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export async function fetchAdminStats(): Promise<AdminStats> {
  return requestJson('/admin/stats', {}, 'İstatistikler alınamadı');
}

export async function fetchAdminUsers(): Promise<AdminUserItem[]> {
  return requestJson('/admin/users', {}, 'Kullanıcılar alınamadı');
}

export async function updateAdminUser(
  userId: number,
  data: { tier?: string; is_active?: boolean; is_admin?: boolean }
): Promise<{ status: string; user: AdminUserItem }> {
  return requestJson(`/admin/users/${userId}`, { method: 'PATCH', body: JSON.stringify(data) }, 'Kullanıcı güncellenemedi');
}

export async function inviteAdminUser(
  data: { email: string; first_name: string; last_name: string }
): Promise<{ status: string; user: AdminUserItem }> {
  return requestJson('/admin/users', { method: 'POST', body: JSON.stringify(data) }, 'Kullanıcı davet edilemedi');
}

export async function resendAdminInvite(userId: number): Promise<{ status: string }> {
  return requestJson(`/admin/users/${userId}/resend-invite`, { method: 'POST' }, 'Davet e-postası gönderilemedi');
}

export async function resetAdminUser2fa(userId: number): Promise<{ status: string; user: AdminUserItem }> {
  return requestJson(`/admin/users/${userId}/reset-2fa`, { method: 'POST' }, 'İki adımlı doğrulama sıfırlanamadı');
}

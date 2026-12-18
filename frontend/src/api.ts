import { AppSettings, DashboardData, TransactionItem } from './types';

const BASE = '/api';

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(options?.headers || {}) },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: '请求失败' }));
    throw new Error(err.detail || `HTTP ${res.status}`);
  }
  return res.json();
}

export const api = {
  getDashboard: () => request<DashboardData>('/dashboard'),
  refreshQuotes: () => request<{ updated: number; failed: number }>('/quotes/refresh', { method: 'POST' }),
  lookupQuote: (symbol: string, market: string, assetClass: string) =>
    request<{ name: string; price: number; prev_close: number; change_pct: number }>(
      `/quotes/lookup?symbol=${encodeURIComponent(symbol)}&market=${encodeURIComponent(market)}&asset_class=${encodeURIComponent(assetClass)}`
    ),
  createAccount: (payload: Record<string, unknown>) =>
    request('/accounts', { method: 'POST', body: JSON.stringify(payload) }),
  updateAccount: (id: number, payload: Record<string, unknown>) =>
    request(`/accounts/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  reconcilePosition: (payload: Record<string, unknown>) =>
    request('/positions/reconcile', { method: 'POST', body: JSON.stringify(payload) }),
  createTransaction: (payload: Record<string, unknown>) =>
    request('/transactions', { method: 'POST', body: JSON.stringify(payload) }),
  createCashflow: (payload: Record<string, unknown>) =>
    request('/cashflows', { method: 'POST', body: JSON.stringify(payload) }),
  createTransfer: (payload: Record<string, unknown>) =>
    request('/transfers', { method: 'POST', body: JSON.stringify(payload) }),
  checkinSnapshots: (items: { account_id: number; total_value_native: number; note?: string }[]) =>
    request('/snapshots/checkin', { method: 'POST', body: JSON.stringify({ items }) }),
  getTransactions: () => request<TransactionItem[]>('/transactions?limit=40'),
  updateSettings: (payload: Partial<AppSettings>) =>
    request<AppSettings>('/settings', { method: 'PATCH', body: JSON.stringify(payload) }),
  importCsv: async (accountId: number, file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${BASE}/import/csv?account_id=${accountId}`, { method: 'POST', body: form });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: '导入失败' }));
      throw new Error(err.detail || '导入失败');
    }
    return res.json() as Promise<{ imported: number; skipped: number; errors: string[] }>;
  },
  resetDemo: () => request('/demo/reset', { method: 'POST' }),
  clearDemo: () => request('/demo/clear', { method: 'POST' }),

  // Research & Knowledge Base
  getResearchOverview: () =>
    request<{
      document_count: number;
      chunk_count: number;
      report_count: number;
      filing_count: number;
      libraries: { id: number; name: string; kind: string; enabled: number; document_count?: number }[];
      notes_dir: string;
      turtle_kit_ready: boolean;
    }>('/research/overview'),
  updatePositionDiscipline: (
    positionId: number,
    payload: {
      stop_loss_price?: number | null;
      take_profit_price?: number | null;
      thesis_note?: string | null;
      annual_dividend?: number | null;
    }
  ) =>
    request<{
      id: number;
      stop_loss_price: number | null;
      take_profit_price: number | null;
      thesis_note: string | null;
      annual_dividend: number | null;
    }>(`/positions/${positionId}/discipline`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  backupExportUrl: `${BASE}/backup/export`,
  searchResearch: (q: string, libraryId?: number | null, limit = 20) => {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (libraryId) params.set('library_id', String(libraryId));
    return request<{
      query: string;
      count: number;
      items: {
        chunk_id: number;
        document_id: number;
        title: string;
        file_name: string;
        source_date: string;
        locator: string;
        content: string;
        library_names?: string[];
      }[];
    }>(`/research/search?${params.toString()}`);
  },
  getResearchDocuments: (libraryId?: number | null, limit = 40) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (libraryId) params.set('library_id', String(libraryId));
    return request<{
      items: {
        id: number;
        title: string;
        file_name: string;
        file_type: string;
        source_date: string;
        chunk_count: number;
        source_path: string;
      }[];
    }>(`/research/documents?${params.toString()}`);
  },
  getResearchLibraryTree: () =>
    request<{
      groups: {
        key: string;
        title: string;
        subtitle: string;
        items: {
          name: string;
          file_name: string;
          rel_path: string;
          ext: string;
          size_bytes: number;
          group: string;
          in_git: boolean;
        }[];
      }[];
    }>('/research/library-tree'),
  getResearchDocContent: (relPath: string) =>
    request<{
      rel_path: string;
      file_name: string;
      ext: string;
      content: string;
    }>(`/research/doc-content?rel_path=${encodeURIComponent(relPath)}`),
  createResearchNote: (payload: {
    title: string;
    content: string;
    library_id?: number | null;
    source_date?: string;
    tags?: string;
  }) =>
    request<{ ok: boolean; file_path: string }>('/research/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  scanResearchDir: (payload: { source_dir?: string; library_id?: number | null }) =>
    request<{ ok: boolean; source_dir: string; summary: Record<string, unknown> }>('/research/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getResearchReports: (school?: 'sanxiuzong' | 'turtle') => {
    const params = new URLSearchParams();
    if (school) params.set('school', school);
    const qs = params.toString();
    return request<{
      items: {
        id: number;
        symbol: string;
        title: string;
        provider: string;
        created_at: string;
        review_status?: string;
        preview: string;
      }[];
    }>(`/research/reports${qs ? `?${qs}` : ''}`);
  },
  getResearchReportDetail: (id: number) =>
    request<{
      id: number;
      symbol: string;
      title: string;
      provider: string;
      created_at: string;
      markdown: string;
    }>(`/research/reports/${id}`),
  getMarketTemperature: (force = false) =>
    request<{
      configured: boolean;
      ths_configured?: boolean;
      ths_ok?: boolean;
      from_cache?: boolean;
      stale_warning?: string;
      updated_at?: string;
      total_turnover_trillion?: number | null;
      regime?: { level: string; label: string; tone: string; tip: string } | null;
      indices?: { thscode: string; name: string; last_price: number; change_pct: number; turnover_yi: number }[];
      hk_indices?: { code: string; name: string; last_price: number; change_pct: number }[];
      us_indices?: { code: string; name: string; last_price: number; change_pct: number }[];
      us10y?: { yield_pct?: number; warning?: boolean };
      crypto_tickers?: { symbol: string; last_price: number; change_pct: number }[];
      crypto_fng?: { value?: number; label?: string; label_en?: string };
      limit_stats?: {
        trade_date?: string;
        limit_up_count?: number;
        open_count?: number;
        touched_count?: number;
        seal_rate_pct?: number;
      };
      hot_stocks?: {
        rank: number;
        thscode: string;
        ticker: string;
        name: string;
        heat: string | number;
        rank_change?: number | string | null;
      }[];
      sanxiuzong_signals?: {
        overall: {
          tone: 'positive' | 'warning' | 'danger' | string;
          headline: string;
          action_tip: string;
          red_count: number;
          yellow_count: number;
          green_count: number;
        };
        signals: {
          id: string;
          title: string;
          tone: 'positive' | 'warning' | 'danger' | string;
          badge: string;
          metric: string;
          summary: string;
          rule: string;
          details: { label: string; value: string; tone: string }[];
        }[];
      } | null;
      error?: string;
    }>(`/research/market-temperature?force=${force ? 'true' : 'false'}`),
  getStockProfile: (q: string) =>
    request<{
      thscode: string;
      name: string;
      quote: {
        last_price?: number;
        price_change?: number;
        change_pct?: number;
        turnover_yi?: number;
      };
      valuation: {
        pe_ttm?: number | null;
        pe_mrq?: number | null;
        pb_mrq?: number | null;
        ps_ttm?: number | null;
        pcf_ttm?: number | null;
      };
      report_period: string;
      financial_highlights: { key: string; label: string; value: string; raw: number | null }[];
      sanxiuzong_flags: string[];
      turtle_flags?: string[];
      updated_at: string;
    }>(`/research/stock-profile?q=${encodeURIComponent(q)}`),
  getWatchlist: (refresh = false, school?: string) => {
    const params = new URLSearchParams({ refresh: refresh ? 'true' : 'false' });
    if (school) params.set('school', school);
    return request<{
      updated_at: string;
      triggered_count: number;
      highlight_count?: number;
      market_red_count?: number;
      items: {
        id: number;
        symbol: string;
        name: string;
        asset_type: string;
        school: string;
        direction: string;
        target_price: number;
        status_tag?: string;
        note: string | null;
        current_price: number | null;
        change_pct: number | null;
        distance_pct: number | null;
        triggered: boolean;
        has_highlight_tip?: boolean;
        held_quantity?: number;
        held_pnl_pct?: number | null;
        indicators?: {
          ma20?: number | null;
          ma60?: number | null;
          rsi14?: number | null;
          dd60_pct?: number | null;
          dividend_yield_pct?: number | null;
        };
        smart_tips?: {
          level: 'positive' | 'warning' | 'danger' | 'info' | string;
          text: string;
        }[];
      }[];
    }>(`/research/watchlist?${params.toString()}`);
  },
  createWatchItem: (payload: {
    symbol: string;
    name?: string;
    asset_type: string;
    school: string;
    direction: string;
    target_price?: number;
    status_tag?: string;
    note?: string;
  }) =>
    request<{ ok: boolean; id: number; name?: string }>('/research/watchlist', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchWatchItem: (
    id: number,
    payload: {
      status_tag?: string;
      target_price?: number;
      direction?: string;
      school?: string;
      note?: string;
    }
  ) =>
    request<{ ok: boolean }>(`/research/watchlist/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteWatchItem: (id: number) =>
    request<{ ok: boolean }>(`/research/watchlist/${id}`, {
      method: 'DELETE',
    }),
};

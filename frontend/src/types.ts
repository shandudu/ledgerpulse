export interface DashboardSummary {
  total_asset_cny: number;
  invest_asset_cny: number;
  holdings_value_cny?: number;
  broker_cash_cny?: number;
  off_market_cash_cny?: number;
  receivable_cny?: number;
  available_cash_cny?: number;
  non_invest_cny: number;
  total_asset_usd: number;
  total_asset_btc: number;
  net_deposit_cny: number;
  today_pnl_cny: number;
  today_pnl_pct: number;
  total_pnl_cny: number;
  total_return_pct: number;
  twr_return_pct: number;
}

export interface AppSettings {
  display_currency: 'CNY' | 'USD' | 'BTC';
  color_scheme: 'CN_RED_UP' | 'INTL_GREEN_UP';
  cost_method: 'DILUTED' | 'MOVING_AVG';
  privacy_mode: boolean;
  theme: 'light' | 'dark';
}

export interface AllocationItem {
  asset_class: string;
  label: string;
  value_cny: number;
  weight_pct: number;
  today_pnl_cny: number;
}

export interface CurrencyExposureItem {
  currency: string;
  value_cny: number;
  weight_pct: number;
}

export interface AccountItem {
  id: number;
  name: string;
  account_type: string;
  platform: string | null;
  base_currency: string;
  tracking_mode: 'SNAPSHOT' | 'POSITION' | 'LEDGER';
  cash_balance: number;
  snapshot_value: number;
  total_value_cny: number;
  today_pnl_cny: number;
  total_deposit_cny: number;
  total_withdraw_cny: number;
  account_pnl_cny: number;
  account_return_pct: number;
  include_in_total: boolean;
  is_archived: boolean;
  position_count: number;
  note: string | null;
}

export interface PositionItem {
  id: number;
  account_id: number;
  account_name: string;
  asset_id: number;
  symbol: string;
  name: string;
  asset_class: string;
  asset_class_label: string;
  market: string;
  currency: string;
  quantity: number;
  avg_cost: number;
  diluted_cost: number;
  display_cost: number;
  last_price: number;
  price_change_pct: number;
  is_estimated: boolean;
  market_value_native: number;
  market_value_cny: number;
  unrealized_pnl_native: number;
  unrealized_pnl_cny: number;
  pnl_pct: number;
  today_pnl_cny: number;
  realized_pnl_native: number;
  weight_pct: number;
  tags: string[];
  stop_loss_price?: number | null;
  take_profit_price?: number | null;
  thesis_note?: string | null;
  annual_dividend?: number | null;
  custom_annual_dividend?: number | null;
  dividend_yield_pct?: number | null;
  est_annual_dividend_cny?: number;
  discipline_alert?: 'STOP_LOSS' | 'TAKE_PROFIT' | null;
  account_include_in_total?: boolean;
  account_is_archived?: boolean;
}

export interface NavHistoryPoint {
  date: string;
  total_asset_cny: number;
  net_deposit_cny: number;
  total_pnl_cny: number;
  daily_pnl_cny: number;
  prev_day_delta_cny?: number | null;
  prev_day_delta_pct?: number | null;
  nav_unit: number;
  twr_pct: number;
  bench_hs300_pct: number;
  bench_btc_pct: number;
}

export interface HistoricalPnlItem {
  key: string;
  account_name: string;
  symbol: string;
  name: string;
  status: string;
  total_pnl_cny: number;
  return_pct: number;
}

export interface RiskHealthData {
  layers: {
    safety_cash_cny: number;
    safety_cash_pct: number;
    fixed_income_cny: number;
    fixed_income_pct: number;
    risk_equity_cny: number;
    risk_equity_pct: number;
    receivable_excluded_cny?: number;
  };
  single_stock_count: number;
  max_single_name: string | null;
  max_single_weight_pct: number;
  discipline_alerts: {
    position_id: number;
    account_name: string;
    symbol: string;
    name: string;
    alert_type: 'STOP_LOSS' | 'TAKE_PROFIT';
    last_price: number;
    trigger_price: number;
    thesis_note?: string | null;
  }[];
  warnings: {
    level: 'danger' | 'warning' | 'positive';
    title: string;
    detail: string;
  }[];
}

export interface TurtleDividendItem {
  symbol: string;
  name: string;
  currency?: string;
  source: string;
  last_price: number;
  annual_dividend: number;
  yield_pct: number;
  zone: string;
  zone_tone: 'positive' | 'warning' | 'danger';
  quantity: number;
  market_value_cny: number;
  est_annual_dividend_cny: number;
  target_price?: number | null;
  direction?: string | null;
  gap_pct?: number | null;
  triggered?: boolean;
  status_tag?: string | null;
  watch_note?: string | null;
}

export interface WatchSignalItem {
  id: number;
  symbol: string;
  clean_symbol: string;
  name: string;
  school: string;
  direction: string;
  target_price: number;
  last_price: number | null;
  gap_pct: number | null;
  triggered: boolean;
  status_tag: string;
  note: string;
}

export interface TurtleDividendData {
  total_est_annual_dividend_cny: number;
  portfolio_yield_on_holdings_pct: number;
  items: TurtleDividendItem[];
}

export interface DashboardData {
  summary: DashboardSummary;
  fx_rates: Record<string, number>;
  settings: AppSettings;
  allocations: AllocationItem[];
  currency_exposure: CurrencyExposureItem[];
  accounts: AccountItem[];
  positions: PositionItem[];
  historical_pnl?: HistoricalPnlItem[];
  risk_health?: RiskHealthData;
  turtle_dividend?: TurtleDividendData;
  watch_signals?: WatchSignalItem[];
  nav_history: NavHistoryPoint[];
}

export interface TransactionItem {
  id: number;
  account_id: number;
  account_name: string;
  symbol: string | null;
  asset_name: string | null;
  tx_type: string;
  quantity: number;
  price: number;
  amount: number;
  fee: number;
  currency: string;
  tx_time: string;
  note: string | null;
}

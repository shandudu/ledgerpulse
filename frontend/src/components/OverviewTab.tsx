import React, { useState } from 'react';
import {
  Area,
  AreaChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Eye, EyeOff, RefreshCw, TrendingUp, Layers, CalendarCheck2, ChevronDown } from 'lucide-react';
import { AppSettings, DashboardData } from '../types';
import { ASSET_CLASS_COLORS, formatMoney, formatPct, pnlBgClass, pnlColorClass } from '../utils/format';

interface Props {
  data: DashboardData;
  refreshing: boolean;
  onRefreshQuotes: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onOpenQuickEntry: (tab: 'tx' | 'reconcile' | 'snapshot') => void;
}

export const OverviewTab: React.FC<Props> = ({
  data,
  refreshing,
  onRefreshQuotes,
  onUpdateSettings,
  onOpenQuickEntry,
}) => {
  const { summary, settings, allocations, nav_history, fx_rates, positions, accounts } = data;
  const [range, setRange] = useState<'30' | '60' | 'ALL'>('60');
  const [chartMode, setChartMode] = useState<'asset' | 'twr' | 'pnl'>('asset');
  const [showBench, setShowBench] = useState<'NONE' | 'HS300' | 'BTC'>('HS300');
  const [showTodayBreakdown, setShowTodayBreakdown] = useState(false);
  const [breakdownTab, setBreakdownTab] = useState<'positions' | 'accounts'>('positions');
  const isDark = settings.theme === 'dark';

  const curDiv =
    settings.display_currency === 'USD'
      ? fx_rates.USD || 7.24
      : settings.display_currency === 'BTC'
      ? fx_rates.BTC || 680000
      : 1.0;

  const displayTotal =
    settings.display_currency === 'USD'
      ? summary.total_asset_usd
      : settings.display_currency === 'BTC'
      ? summary.total_asset_btc
      : summary.total_asset_cny;

  const rawSlice =
    range === '30' ? nav_history.slice(-30) : range === '60' ? nav_history.slice(-60) : nav_history;
  const chartData = rawSlice.map((pt) => ({
    ...pt,
    display_asset: Number((pt.total_asset_cny / curDiv).toFixed(settings.display_currency === 'BTC' ? 4 : 2)),
    display_deposit: Number((pt.net_deposit_cny / curDiv).toFixed(settings.display_currency === 'BTC' ? 4 : 2)),
    display_pnl: Number((pt.total_pnl_cny / curDiv).toFixed(settings.display_currency === 'BTC' ? 4 : 2)),
  }));
  const pnlPositive = summary.total_pnl_cny >= 0;
  const pnlStroke =
    settings.color_scheme === 'CN_RED_UP'
      ? pnlPositive
        ? '#E11D48'
        : '#059669'
      : pnlPositive
      ? '#059669'
      : '#E11D48';

  const cycleCurrency = () => {
    const order: AppSettings['display_currency'][] = ['CNY', 'USD', 'BTC'];
    const next = order[(order.indexOf(settings.display_currency) + 1) % order.length];
    onUpdateSettings({ display_currency: next });
  };

  const tooltipStyle = {
    backgroundColor: isDark ? '#0B0F19' : '#FFFFFF',
    borderColor: isDark ? '#242E42' : '#E2E8F0',
    color: isDark ? '#F8FAFC' : '#0F172A',
    borderRadius: '12px',
    fontSize: '12px',
    boxShadow: isDark ? 'none' : '0 4px 16px rgba(15, 23, 42, 0.08)',
  };

  return (
    <div className="space-y-4">
      {/* Triggered Discipline Stop-Loss / Take-Profit Alert Banner */}
      {data.risk_health && data.risk_health.discipline_alerts.length > 0 && (
        <section className="rounded-2xl border border-rose-200 bg-rose-50/80 p-3.5 dark:border-rose-500/30 dark:bg-rose-500/10">
          <div className="text-xs font-bold text-rose-800 dark:text-rose-200">
            ⚠️ 交易纪律提醒（{data.risk_health.discipline_alerts.length} 只标的已触发止损 / 止盈线）
          </div>
          <div className="mt-1.5 space-y-1">
            {data.risk_health.discipline_alerts.map((al) => (
              <div
                key={`al-${al.position_id}`}
                className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-300"
              >
                <span>
                  <strong>{al.name}</strong>（{al.symbol} · {al.account_name}）：现价{' '}
                  <span className="font-mono font-semibold">{al.last_price}</span> 已
                  {al.alert_type === 'STOP_LOSS' ? '跌破止损线' : '突破止盈线'}{' '}
                  <span className="font-mono font-semibold">{al.trigger_price}</span>
                  {al.thesis_note ? ` ｜ ${al.thesis_note}` : ''}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Hero Net Worth Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-black/20">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium tracking-wider text-slate-500 uppercase dark:text-slate-400">
              总净资产 ({settings.display_currency})
            </span>
            <button
              onClick={cycleCurrency}
              className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 transition hover:border-amber-500/50 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-amber-400"
              title="切换本位币"
            >
              切换币种
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => onUpdateSettings({ privacy_mode: !settings.privacy_mode })}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:text-slate-900 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300 dark:hover:text-white"
              aria-label="隐私模式"
            >
              {settings.privacy_mode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
            <button
              onClick={onRefreshQuotes}
              disabled={refreshing}
              className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:border-amber-500/50 disabled:opacity-60 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-amber-500' : ''}`} />
              <span>{refreshing ? '刷新中' : '行情'}</span>
            </button>
          </div>
        </div>

        <div className="mt-3 flex items-baseline gap-3">
          <h1 className="font-mono text-3xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-white sm:text-4xl">
            {formatMoney(displayTotal, settings.display_currency, settings.privacy_mode)}
          </h1>
          <span
            className={`inline-flex items-center rounded-lg px-2 py-0.5 font-mono text-xs font-semibold tabular-nums ${pnlBgClass(
              summary.today_pnl_cny,
              settings.color_scheme
            )}`}
          >
            今日 {formatPct(summary.today_pnl_pct)}
          </span>
        </div>

        {(() => {
          const holdingsCny = summary.holdings_value_cny ?? summary.invest_asset_cny;
          const brokerCashCny = summary.broker_cash_cny ?? 0;
          const offMarketCashCny = summary.off_market_cash_cny ?? 0;
          const receivableCny = summary.receivable_cny ?? 0;
          const availableCashCny =
            summary.available_cash_cny ?? brokerCashCny + offMarketCashCny;
          const holdingPct =
            summary.total_asset_cny > 0 ? (holdingsCny / summary.total_asset_cny) * 100 : 0;
          const availableCashPct =
            summary.total_asset_cny > 0 ? (availableCashCny / summary.total_asset_cny) * 100 : 0;
          const receivablePct =
            summary.total_asset_cny > 0 ? (receivableCny / summary.total_asset_cny) * 100 : 0;
          const hasSplitCash =
            summary.off_market_cash_cny !== undefined || summary.receivable_cny !== undefined;
          return (
            <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                实际持仓{' '}
                <strong className="font-mono font-medium text-slate-700 tabular-nums dark:text-slate-200">
                  {formatMoney(holdingsCny / curDiv, settings.display_currency, settings.privacy_mode)}
                </strong>
                <span className="ml-1 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                  ({holdingPct.toFixed(1)}%)
                </span>
              </span>
              {hasSplitCash ? (
                <>
                  {Math.abs(availableCashCny) > 0.01 && (
                    <>
                      <span>·</span>
                      <span
                        title={`证券可用 ${formatMoney(brokerCashCny / curDiv, settings.display_currency, settings.privacy_mode)} + 场外活钱 ${formatMoney(offMarketCashCny / curDiv, settings.display_currency, settings.privacy_mode)}（已剔除借出）`}
                      >
                        可用资金{' '}
                        <strong
                          className={`font-mono font-medium tabular-nums ${
                            availableCashCny < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatMoney(availableCashCny / curDiv, settings.display_currency, settings.privacy_mode)}
                        </strong>
                        <span
                          className={`ml-1 font-mono text-[10px] ${
                            availableCashCny < 0
                              ? 'text-rose-500 dark:text-rose-400'
                              : 'text-emerald-600/80 dark:text-emerald-400/80'
                          }`}
                        >
                          ({availableCashPct.toFixed(1)}%)
                        </span>
                        <span className="ml-1 text-[10px] text-slate-400">
                          [券商{formatMoney(brokerCashCny / curDiv, settings.display_currency, settings.privacy_mode)}
                          {Math.abs(offMarketCashCny) > 0.01
                            ? `+活钱${formatMoney(offMarketCashCny / curDiv, settings.display_currency, settings.privacy_mode)}`
                            : ''}]
                        </span>
                      </span>
                    </>
                  )}
                  {Math.abs(receivableCny) > 0.01 && (
                    <>
                      <span>·</span>
                      <span>
                        借出应收(非可用){' '}
                        <strong className="font-mono font-medium text-slate-500 tabular-nums dark:text-slate-400">
                          {formatMoney(receivableCny / curDiv, settings.display_currency, settings.privacy_mode)}
                        </strong>
                        <span className="ml-1 font-mono text-[10px] text-slate-400">
                          ({receivablePct.toFixed(1)}%)
                        </span>
                      </span>
                    </>
                  )}
                </>
              ) : (
                <>
                  {Math.abs(brokerCashCny) > 0.01 && (
                    <>
                      <span>·</span>
                      <span>
                        账户可用现金{' '}
                        <strong
                          className={`font-mono font-medium tabular-nums ${
                            brokerCashCny < 0
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {formatMoney(brokerCashCny / curDiv, settings.display_currency, settings.privacy_mode)}
                        </strong>
                      </span>
                    </>
                  )}
                  {Math.abs(summary.non_invest_cny) > 0.01 && (
                    <>
                      <span>·</span>
                      <span>
                        场外现金/应收{' '}
                        <strong className="font-mono font-medium text-slate-700 tabular-nums dark:text-slate-200">
                          {formatMoney(summary.non_invest_cny / curDiv, settings.display_currency, settings.privacy_mode)}
                        </strong>
                      </span>
                    </>
                  )}
                </>
              )}
            </div>
          );
        })()}

        {/* Metrics Row */}
        <div className="mt-5 grid grid-cols-3 gap-2.5 border-t border-slate-100 pt-4 dark:border-[#242E42]">
          <button
            type="button"
            onClick={() => setShowTodayBreakdown((v) => !v)}
            title="点击查看今日赚亏明细（按标的 / 按账户）"
            className={`-m-1.5 rounded-xl p-1.5 text-left transition hover:bg-slate-50 dark:hover:bg-[#1B2335]/70 ${
              showTodayBreakdown ? 'bg-amber-50/70 ring-1 ring-amber-200 dark:bg-[#1B2335] dark:ring-amber-500/30' : ''
            }`}
          >
            <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
              <span>今日预估盈亏</span>
              <span className="inline-flex items-center gap-0.5 rounded bg-amber-100/80 px-1 py-0.5 text-[9px] font-medium text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
                明细
                <ChevronDown
                  className={`h-2.5 w-2.5 transition-transform ${showTodayBreakdown ? 'rotate-180' : ''}`}
                />
              </span>
            </div>
            <div
              className={`mt-1 font-mono text-sm font-semibold tabular-nums ${pnlColorClass(
                summary.today_pnl_cny,
                settings.color_scheme
              )}`}
            >
              {formatMoney(summary.today_pnl_cny / curDiv, settings.display_currency, settings.privacy_mode, true)}
            </div>
          </button>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">累计总盈亏</div>
            <div
              className={`mt-1 font-mono text-sm font-semibold tabular-nums ${pnlColorClass(
                summary.total_pnl_cny,
                settings.color_scheme
              )}`}
            >
              {formatMoney(summary.total_pnl_cny / curDiv, settings.display_currency, settings.privacy_mode, true)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">净值收益率 (TWR)</div>
            <div
              className={`mt-1 font-mono text-sm font-semibold tabular-nums ${pnlColorClass(
                summary.twr_return_pct,
                settings.color_scheme
              )}`}
            >
              {formatPct(summary.twr_return_pct)}
            </div>
          </div>
        </div>

        {/* Today PnL Breakdown Drawer */}
        {showTodayBreakdown && (() => {
          const toDisp = (cny: number) => (curDiv > 0 ? cny / curDiv : cny);
          const includedAccIds = new Set(
            accounts.filter((a) => a.include_in_total).map((a) => a.id)
          );
          const includedPositions = positions.filter((p) => includedAccIds.has(p.account_id));
          const winners = includedPositions
            .filter((p) => p.today_pnl_cny > 0.005)
            .sort((a, b) => b.today_pnl_cny - a.today_pnl_cny);
          const losers = includedPositions
            .filter((p) => p.today_pnl_cny < -0.005)
            .sort((a, b) => a.today_pnl_cny - b.today_pnl_cny);
          const activeAccs = accounts
            .filter(
              (a) =>
                a.include_in_total &&
                (!a.is_archived || Math.abs(a.today_pnl_cny) > 0.005) &&
                a.account_type !== 'CASH' &&
                a.account_type !== 'RECEIVABLE'
            )
            .sort((a, b) => Math.abs(b.today_pnl_cny) - Math.abs(a.today_pnl_cny));

          return (
            <div className="mt-3 rounded-xl border border-amber-200/80 bg-slate-50/80 p-3 dark:border-amber-500/20 dark:bg-[#0E1320]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <span>今日盈亏明细</span>
                  <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                    上涨 {winners.length} 只 · 下跌 {losers.length} 只
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-[11px] dark:bg-[#1B2335]">
                    <button
                      type="button"
                      onClick={() => setBreakdownTab('positions')}
                      className={`rounded-md px-2 py-0.5 font-medium transition ${
                        breakdownTab === 'positions'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131926] dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      按标的
                    </button>
                    <button
                      type="button"
                      onClick={() => setBreakdownTab('accounts')}
                      className={`rounded-md px-2 py-0.5 font-medium transition ${
                        breakdownTab === 'accounts'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-[#131926] dark:text-white'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      按账户
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowTodayBreakdown(false)}
                    className="rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    收起
                  </button>
                </div>
              </div>

              {breakdownTab === 'positions' ? (
                <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {/* Winners */}
                  <div className="rounded-lg bg-white p-2.5 dark:bg-[#131926]">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <span>今日赚钱（{winners.length}）</span>
                      <span className={`font-mono ${pnlColorClass(1, settings.color_scheme)}`}>
                        {formatMoney(
                          toDisp(winners.reduce((s, x) => s + x.today_pnl_cny, 0)),
                          settings.display_currency,
                          settings.privacy_mode,
                          true
                        )}
                      </span>
                    </div>
                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                      {winners.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-slate-400">暂无上涨标的</div>
                      ) : (
                        winners.map((p) => (
                          <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                                {p.name}
                              </div>
                              <div className="truncate text-[10px] text-slate-400">
                                {p.account_name} · {p.symbol}
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono tabular-nums">
                              <div
                                className={`font-semibold ${pnlColorClass(
                                  p.today_pnl_cny,
                                  settings.color_scheme
                                )}`}
                              >
                                {formatMoney(
                                  toDisp(p.today_pnl_cny),
                                  settings.display_currency,
                                  settings.privacy_mode,
                                  true
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {formatPct(p.price_change_pct)}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Losers */}
                  <div className="rounded-lg bg-white p-2.5 dark:bg-[#131926]">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      <span>今日亏钱（{losers.length}）</span>
                      <span className={`font-mono ${pnlColorClass(-1, settings.color_scheme)}`}>
                        {formatMoney(
                          toDisp(losers.reduce((s, x) => s + x.today_pnl_cny, 0)),
                          settings.display_currency,
                          settings.privacy_mode,
                          true
                        )}
                      </span>
                    </div>
                    <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                      {losers.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-slate-400">暂无下跌标的</div>
                      ) : (
                        losers.map((p) => (
                          <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                                {p.name}
                              </div>
                              <div className="truncate text-[10px] text-slate-400">
                                {p.account_name} · {p.symbol}
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono tabular-nums">
                              <div
                                className={`font-semibold ${pnlColorClass(
                                  p.today_pnl_cny,
                                  settings.color_scheme
                                )}`}
                              >
                                {formatMoney(
                                  toDisp(p.today_pnl_cny),
                                  settings.display_currency,
                                  settings.privacy_mode,
                                  true
                                )}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {formatPct(p.price_change_pct)}
                              </div>
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {activeAccs.map((acc) => (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-xs dark:bg-[#131926]"
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-800 dark:text-slate-100">
                          {acc.name}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          持仓 {acc.position_count} 只
                        </div>
                      </div>
                      <div
                        className={`shrink-0 font-mono font-semibold tabular-nums ${pnlColorClass(
                          acc.today_pnl_cny,
                          settings.color_scheme
                        )}`}
                      >
                        {formatMoney(
                          toDisp(acc.today_pnl_cny),
                          settings.display_currency,
                          settings.privacy_mode,
                          true
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {/* Quick Actions Strip */}
        <div className="mt-4 grid grid-cols-3 gap-2">
          <button
            onClick={() => onOpenQuickEntry('tx')}
            className="min-h-[40px] rounded-xl bg-amber-500 px-3 text-xs font-semibold text-slate-950 shadow-sm shadow-amber-500/20 transition hover:bg-amber-400 active:scale-[0.98]"
          >
            + 记一笔流水
          </button>
          <button
            onClick={() => onOpenQuickEntry('reconcile')}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:border-amber-500/40 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
          >
            持仓一键平账
          </button>
          <button
            onClick={() => onOpenQuickEntry('snapshot')}
            className="min-h-[40px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:border-amber-500/40 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
          >
            快照打卡
          </button>
        </div>
      </section>

      {/* Asset / Return / PnL Curve Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-amber-500" />
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs dark:bg-[#0E1320]">
              {(
                [
                  { id: 'asset', label: '总净资产' },
                  { id: 'twr', label: '投资收益率' },
                  { id: 'pnl', label: '累计盈亏' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setChartMode(m.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    chartMode === m.id
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#1B2335] dark:text-amber-400'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {chartMode === 'twr' && (
            <div className="flex items-center gap-1.5 text-[11px]">
              {(['HS300', 'BTC', 'NONE'] as const).map((b) => (
                <button
                  key={b}
                  onClick={() => setShowBench(b)}
                  className={`rounded-lg px-2 py-1 font-medium transition ${
                    showBench === b
                      ? 'bg-amber-500/15 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400'
                      : 'bg-slate-100 text-slate-500 hover:text-slate-900 dark:bg-[#1B2335] dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {b === 'HS300' ? '对比沪深300' : b === 'BTC' ? '对比BTC' : '仅看自己'}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="mt-3 h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 8, right: 12, left: chartMode === 'twr' ? -18 : 0, bottom: 0 }}>
              <defs>
                <linearGradient id="navGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#F59E0B" stopOpacity={isDark ? 0.35 : 0.25} />
                  <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.0} />
                </linearGradient>
                <linearGradient id="pnlGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={pnlStroke} stopOpacity={isDark ? 0.35 : 0.22} />
                  <stop offset="95%" stopColor={pnlStroke} stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <XAxis
                dataKey="date"
                tickFormatter={(v: string) => v.slice(5)}
                tick={{ fill: isDark ? '#64748B' : '#94A3B8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                domain={['auto', 'auto']}
                tickFormatter={(v: number) => {
                  if (chartMode === 'twr') return `${v}%`;
                  if (settings.privacy_mode) return '****';
                  if (settings.display_currency === 'BTC') return `${v.toFixed(2)}`;
                  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(1)}万`;
                  return `${Math.round(v)}`;
                }}
                tick={{ fill: isDark ? '#64748B' : '#94A3B8', fontSize: 11 }}
                axisLine={false}
                tickLine={false}
                width={chartMode === 'twr' ? 42 : 52}
              />
              <Tooltip
                contentStyle={tooltipStyle}
                formatter={(value: number, name: string) => {
                  if (chartMode === 'twr') {
                    return [
                      `${value > 0 ? '+' : ''}${value.toFixed(2)}%`,
                      name === 'twr_pct' ? '我的收益率' : name === 'bench_hs300_pct' ? '沪深300' : 'BTC',
                    ];
                  }
                  if (chartMode === 'asset') {
                    return [
                      formatMoney(value, settings.display_currency, settings.privacy_mode),
                      name === 'display_asset' ? '总净资产（含现金/应收）' : '投资净投入本金',
                    ];
                  }
                  return [formatMoney(value, settings.display_currency, settings.privacy_mode, true), '累计总盈亏'];
                }}
              />

              {chartMode === 'asset' && (
                <>
                  <Area
                    type="monotone"
                    dataKey="display_asset"
                    stroke="#D97706"
                    strokeWidth={2}
                    dot={chartData.length <= 14 ? { r: 3.5, fill: '#D97706' } : false}
                    fillOpacity={1}
                    fill="url(#navGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="display_deposit"
                    stroke="#64748B"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    fill="none"
                  />
                </>
              )}

              {chartMode === 'twr' && (
                <>
                  <Area
                    type="monotone"
                    dataKey="twr_pct"
                    stroke="#D97706"
                    strokeWidth={2}
                    dot={chartData.length <= 14 ? { r: 3.5, fill: '#D97706' } : false}
                    fillOpacity={1}
                    fill="url(#navGrad)"
                  />
                  {showBench === 'HS300' && (
                    <Area
                      type="monotone"
                      dataKey="bench_hs300_pct"
                      stroke="#0284C7"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      fill="none"
                    />
                  )}
                  {showBench === 'BTC' && (
                    <Area
                      type="monotone"
                      dataKey="bench_btc_pct"
                      stroke="#059669"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      fill="none"
                    />
                  )}
                </>
              )}

              {chartMode === 'pnl' && (
                <Area
                  type="monotone"
                  dataKey="display_pnl"
                  stroke={pnlStroke}
                  strokeWidth={2}
                  dot={chartData.length <= 14 ? { r: 3.5, fill: pnlStroke } : false}
                  fillOpacity={1}
                  fill="url(#pnlGrad)"
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {nav_history.length < 5
              ? `当前已记录 ${nav_history.length} 个净值日，每次刷新行情会自动沉淀每日快照`
              : chartMode === 'asset'
              ? '实线：总净资产 ｜ 虚线：投资净投入本金'
              : `共 ${nav_history.length} 个历史净值点`}
          </span>
          <div className="flex gap-1.5">
            {(['30', '60', 'ALL'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                  range === r
                    ? 'bg-slate-200 text-slate-900 dark:bg-[#1B2335] dark:text-white'
                    : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {r === 'ALL' ? '全部' : `近${r}天`}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Daily Asset Freeze & Comparison Card */}
      {(() => {
        const toDisp = (cny: number) => (curDiv > 0 ? cny / curDiv : cny);
        const recentSnaps = [...nav_history].slice(-14).reverse();
        const latestSnap = recentSnaps[0];
        const firstSnap = nav_history[0];
        const weekBaseSnap =
          nav_history.length >= 2
            ? nav_history[Math.max(0, nav_history.length - 8)]
            : undefined;
        const weekDeltaCny =
          latestSnap && weekBaseSnap
            ? latestSnap.total_asset_cny - weekBaseSnap.total_asset_cny
            : null;
        const weekDeltaPct =
          weekDeltaCny !== null && weekBaseSnap && weekBaseSnap.total_asset_cny > 0
            ? (weekDeltaCny / weekBaseSnap.total_asset_cny) * 100
            : null;
        const allDeltaCny =
          latestSnap && firstSnap && nav_history.length >= 2
            ? latestSnap.total_asset_cny - firstSnap.total_asset_cny
            : null;
        const allDeltaPct =
          allDeltaCny !== null && firstSnap && firstSnap.total_asset_cny > 0
            ? (allDeltaCny / firstSnap.total_asset_cny) * 100
            : null;

        return (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarCheck2 className="h-4 w-4 text-emerald-500" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    每日总资产固化记录（涨跌对比）
                  </h2>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                  每日 15:35 / 22:00 自动刷新行情并固化当日总资产，直观对比资产增减
                </p>
              </div>
              <button
                onClick={onRefreshQuotes}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                {refreshing ? '固化中...' : '立即固化今日资产'}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-[#1B2335]/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">较前日固化</div>
                {latestSnap?.prev_day_delta_cny !== null &&
                latestSnap?.prev_day_delta_cny !== undefined ? (
                  <div className="mt-1 flex items-baseline gap-2">
                    <span
                      className={`text-sm font-semibold tabular-nums ${pnlColorClass(
                        latestSnap.prev_day_delta_cny,
                        settings.color_scheme
                      )}`}
                    >
                      {formatMoney(
                        toDisp(latestSnap.prev_day_delta_cny),
                        settings.display_currency,
                        settings.privacy_mode,
                        true
                      )}
                    </span>
                    {latestSnap.prev_day_delta_pct !== null &&
                      latestSnap.prev_day_delta_pct !== undefined && (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${pnlBgClass(
                            latestSnap.prev_day_delta_pct,
                            settings.color_scheme
                          )}`}
                        >
                          {formatPct(latestSnap.prev_day_delta_pct)}
                        </span>
                      )}
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-400">暂无前日对比（需至少 2 天记录）</div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-[#1B2335]/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  近 {Math.min(7, Math.max(1, nav_history.length - 1))} 个记录日变化
                </div>
                {weekDeltaCny !== null ? (
                  <div className="mt-1 flex items-baseline gap-2">
                    <span
                      className={`text-sm font-semibold tabular-nums ${pnlColorClass(
                        weekDeltaCny,
                        settings.color_scheme
                      )}`}
                    >
                      {formatMoney(
                        toDisp(weekDeltaCny),
                        settings.display_currency,
                        settings.privacy_mode,
                        true
                      )}
                    </span>
                    {weekDeltaPct !== null && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${pnlBgClass(
                          weekDeltaPct,
                          settings.color_scheme
                        )}`}
                      >
                        {formatPct(weekDeltaPct)}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-400">待累计更多固化日</div>
                )}
              </div>

              <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-[#1B2335]/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  较最早固化日（{firstSnap?.date || '-'}）
                </div>
                {allDeltaCny !== null ? (
                  <div className="mt-1 flex items-baseline gap-2">
                    <span
                      className={`text-sm font-semibold tabular-nums ${pnlColorClass(
                        allDeltaCny,
                        settings.color_scheme
                      )}`}
                    >
                      {formatMoney(
                        toDisp(allDeltaCny),
                        settings.display_currency,
                        settings.privacy_mode,
                        true
                      )}
                    </span>
                    {allDeltaPct !== null && (
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${pnlBgClass(
                          allDeltaPct,
                          settings.color_scheme
                        )}`}
                      >
                        {formatPct(allDeltaPct)}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="mt-1 text-xs text-slate-400">今日为首个固化基准日</div>
                )}
              </div>
            </div>

            {recentSnaps.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] text-slate-400 dark:border-[#242E42]">
                      <th className="py-2 pr-3 font-medium">固化日期</th>
                      <th className="py-2 px-3 text-right font-medium">总净资产</th>
                      <th className="py-2 px-3 text-right font-medium">较前日变化</th>
                      <th className="py-2 px-3 text-right font-medium">当日投资盈亏</th>
                      <th className="py-2 pl-3 text-right font-medium">投资净投入</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E273B]">
                    {recentSnaps.map((snap, idx) => (
                      <tr key={snap.date} className="hover:bg-slate-50/70 dark:hover:bg-[#1B2335]/40">
                        <td className="py-2 pr-3 font-medium text-slate-700 dark:text-slate-200">
                          <span>{snap.date}</span>
                          {idx === 0 && (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              最新
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums text-slate-900 dark:text-white">
                          {formatMoney(
                            toDisp(snap.total_asset_cny),
                            settings.display_currency,
                            settings.privacy_mode
                          )}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums">
                          {snap.prev_day_delta_cny !== null &&
                          snap.prev_day_delta_cny !== undefined ? (
                            <span
                              className={`font-medium ${pnlColorClass(
                                snap.prev_day_delta_cny,
                                settings.color_scheme
                              )}`}
                            >
                              {formatMoney(
                                toDisp(snap.prev_day_delta_cny),
                                settings.display_currency,
                                settings.privacy_mode,
                                true
                              )}
                              {snap.prev_day_delta_pct !== null &&
                                snap.prev_day_delta_pct !== undefined && (
                                  <span className="ml-1 text-[10px] opacity-80">
                                    ({formatPct(snap.prev_day_delta_pct)})
                                  </span>
                                )}
                            </span>
                          ) : (
                            <span className="text-slate-400">基准日</span>
                          )}
                        </td>
                        <td
                          className={`py-2 px-3 text-right tabular-nums ${pnlColorClass(
                            snap.daily_pnl_cny,
                            settings.color_scheme
                          )}`}
                        >
                          {formatMoney(
                            toDisp(snap.daily_pnl_cny),
                            settings.display_currency,
                            settings.privacy_mode,
                            true
                          )}
                        </td>
                        <td className="py-2 pl-3 text-right tabular-nums text-slate-600 dark:text-slate-300">
                          {formatMoney(
                            toDisp(snap.net_deposit_cny),
                            settings.display_currency,
                            settings.privacy_mode
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        );
      })()}

      {/* Asset Allocation Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">全市场资产配置</h2>
        </div>

        <div className="mt-4 grid grid-cols-1 items-center gap-4 sm:grid-cols-12">
          <div className="mx-auto h-44 w-44 sm:col-span-5">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={allocations}
                  dataKey="value_cny"
                  nameKey="label"
                  innerRadius={52}
                  outerRadius={76}
                  paddingAngle={2}
                  stroke="none"
                >
                  {allocations.map((entry) => (
                    <Cell
                      key={entry.asset_class}
                      fill={ASSET_CLASS_COLORS[entry.asset_class] || '#64748B'}
                    />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v: number) => formatMoney(v, 'CNY', settings.privacy_mode)}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="space-y-2.5 sm:col-span-7">
            {allocations.map((item) => (
              <div
                key={item.asset_class}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 dark:bg-[#1B2335]/60"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: ASSET_CLASS_COLORS[item.asset_class] || '#64748B' }}
                  />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {item.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {item.weight_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="text-right">
                  <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums dark:text-white">
                    {formatMoney(item.value_cny, 'CNY', settings.privacy_mode)}
                  </div>
                  {Math.abs(item.today_pnl_cny) > 0.01 && (
                    <div
                      className={`font-mono text-[11px] tabular-nums ${pnlColorClass(
                        item.today_pnl_cny,
                        settings.color_scheme
                      )}`}
                    >
                      {formatMoney(item.today_pnl_cny, 'CNY', settings.privacy_mode, true)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};

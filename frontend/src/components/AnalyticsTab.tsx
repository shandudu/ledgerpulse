import React, { useEffect, useState } from 'react';
import { Activity, Award, ChevronDown, Clock, Compass, Flame, Globe2, History, RefreshCw, ShieldCheck, TrendingDown } from 'lucide-react';
import { api } from '../api';
import { DashboardData, TransactionItem } from '../types';
import { currencySymbol, formatMoney, formatPct, formatUnitPrice, pnlColorClass } from '../utils/format';

interface Props {
  data: DashboardData;
  transactions: TransactionItem[];
  onRefreshDashboard?: () => Promise<void>;
}

let lastSignalUpgradeTryAt = 0;

const TX_LABELS: Record<string, string> = {
  BUY: '买入',
  SELL: '卖出',
  DIVIDEND: '分红',
  AIRDROP: '空投',
  STAKING: '质押生息',
  FUTURES_PNL: '合约盈亏',
  FEE: '费用',
  ADJUSTMENT: '平账校准',
};

export const AnalyticsTab: React.FC<Props> = ({ data, transactions, onRefreshDashboard }) => {
  const { positions, currency_exposure, settings, fx_rates, historical_pnl = [], risk_health, turtle_dividend, watch_signals = [] } = data;
  const [subTab, setSubTab] = useState<'market' | 'turtle_risk' | 'account'>('market');
  const [monthlyLivingCost, setMonthlyLivingCost] = useState<number>(3000);
  const [showAllHist, setShowAllHist] = useState(false);
  const [histOpen, setHistOpen] = useState(true);
  const [txOpen, setTxOpen] = useState(true);
  const [radarOpen, setRadarOpen] = useState(true);
  const [expandedSignalId, setExpandedSignalId] = useState<string | null>(null);
  const [showHotStocks, setShowHotStocks] = useState(false);
  const [mktTemp, setMktTemp] = useState<Awaited<ReturnType<typeof api.getMarketTemperature>> | null>(null);

  const formatHeat = (raw: string | number | undefined | null) => {
    if (raw === undefined || raw === null || String(raw).trim() === '') return '';
    const num = Number(raw);
    if (!Number.isNaN(num) && num >= 10000) {
      return `${(num / 10000).toFixed(1)}万`;
    }
    return String(raw);
  };
  const [loadingTemp, setLoadingTemp] = useState(false);

  const loadTemp = async (force = false) => {
    setLoadingTemp(true);
    try {
      const res = await api.getMarketTemperature(force);
      setMktTemp(res);
      if (!force && res?.configured && !res.sanxiuzong_signals && Date.now() - lastSignalUpgradeTryAt > 60_000) {
        lastSignalUpgradeTryAt = Date.now();
        const upgraded = await api.getMarketTemperature(true);
        setMktTemp(upgraded);
      }
      if (force && onRefreshDashboard) {
        await onRefreshDashboard();
      }
    } catch {
      // ignore if offline
    } finally {
      setLoadingTemp(false);
    }
  };

  useEffect(() => {
    loadTemp(false);
  }, []);

  const activeIncludedPositions = positions.filter(
    (p) => p.account_include_in_total !== false && !p.account_is_archived
  );
  const sortedByPnl = [...activeIncludedPositions].sort((a, b) => b.unrealized_pnl_cny - a.unrealized_pnl_cny);
  const topWinners = sortedByPnl.filter((p) => p.unrealized_pnl_cny > 0).slice(0, 5);
  const topLosers = [...sortedByPnl].reverse().filter((p) => p.unrealized_pnl_cny < 0).slice(0, 5);

  const histLimit = showAllHist ? 12 : 6;
  const histWinners = historical_pnl.filter((h) => h.total_pnl_cny > 0).slice(0, histLimit);
  const histLosers = [...historical_pnl].reverse().filter((h) => h.total_pnl_cny < 0).slice(0, histLimit);

  return (
    <div className="space-y-4">
      {/* Sub-tab Switcher (Plan B: Market & Sanxiuzong Signals vs Account PnL & Logs) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none">
        <div className="inline-flex w-full rounded-xl bg-slate-100 p-1 sm:w-auto dark:bg-[#0E1320]">
          <button
            type="button"
            onClick={() => setSubTab('market')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:flex-none ${
              subTab === 'market'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1B2335] dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Compass className="h-3.5 w-3.5 text-amber-500" />
            <span>大盘与宗主指标</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('turtle_risk')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:flex-none ${
              subTab === 'turtle_risk'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1B2335] dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            <span>龟龟红利与风控</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('account')}
            className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition sm:flex-none ${
              subTab === 'account'
                ? 'bg-white text-slate-900 shadow-xs dark:bg-[#1B2335] dark:text-white'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5 text-amber-500" />
            <span>账户战绩与流水</span>
          </button>
        </div>
        <span className="hidden px-2 text-[11px] text-slate-400 sm:inline">
          {subTab === 'market'
            ? '全球行情温度计 + 散修宗 6 大技术指标雷达（数据库持久化秒开）'
            : subTab === 'turtle_risk'
            ? '家庭三层资金安全垫 · 仓位红线体检 · 龟龟红利穿透回报率与被动分红'
            : '多币种敞口 · 当前持仓 · 历史全量战绩 · 近期流水日志'}
        </span>
      </div>

      {subTab === 'market' && (
        <>
      {!mktTemp && (
        <section className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-400">
          {loadingTemp ? '正在加载全球市场温度计与散修宗指标...' : '暂未获取大盘数据，请点击刷新重试'}
        </section>
      )}
      {/* THS A-Share Market Thermometer (Sanxiuzong Volume Regime) */}
      {mktTemp?.configured && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                全球市场温度计（A股 · 港股 · 美股 · 币圈）
              </h2>
              {mktTemp.regime && (
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    mktTemp.regime.tone === 'positive'
                      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : mktTemp.regime.tone === 'warning'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                  }`}
                >
                  {mktTemp.regime.label}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {mktTemp.updated_at && (
                <span className="hidden text-[11px] text-slate-400 sm:inline">
                  {mktTemp.from_cache ? '已固化缓存' : '已实时刷新'} · {mktTemp.updated_at.slice(5, 16)}
                </span>
              )}
              <button
                type="button"
                onClick={() => loadTemp(true)}
                disabled={loadingTemp}
                title="点击实时拉取最新全球行情并更新缓存"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:border-amber-400 hover:text-amber-600 disabled:opacity-60 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
              >
                <RefreshCw className={`h-3 w-3 ${loadingTemp ? 'animate-spin text-amber-500' : ''}`} />
                <span>{loadingTemp ? '刷新中...' : '实时刷新'}</span>
              </button>
            </div>
          </div>

          {mktTemp.stale_warning && (
            <div className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
              {mktTemp.stale_warning}
            </div>
          )}

          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-[#0E1320]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">沪深两市成交额</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {mktTemp.total_turnover_trillion !== null && mktTemp.total_turnover_trillion !== undefined
                  ? `${mktTemp.total_turnover_trillion.toFixed(3)} 万亿`
                  : '-- 万亿'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-[#0E1320]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">涨停 / 炸板</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {mktTemp.limit_stats?.limit_up_count ?? '--'}{' '}
                <span className="text-xs font-normal text-slate-400">
                  / {mktTemp.limit_stats?.open_count ?? '--'}
                </span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-[#0E1320]">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">封板成功率</div>
              <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {mktTemp.limit_stats?.seal_rate_pct ?? '--'}%
              </div>
            </div>
            <button
              type="button"
              onClick={() => setShowHotStocks((v) => !v)}
              disabled={!mktTemp.hot_stocks || mktTemp.hot_stocks.length === 0}
              className="rounded-xl bg-slate-50 p-2.5 text-left transition hover:bg-amber-50/70 focus:outline-none disabled:cursor-default dark:bg-[#0E1320] dark:hover:bg-[#182133]"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>热股风向</span>
                {mktTemp.hot_stocks && mktTemp.hot_stocks.length > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                    {showHotStocks ? '收起' : `查看全部(${mktTemp.hot_stocks.length})`}
                    <ChevronDown
                      className={`h-3 w-3 transition-transform ${showHotStocks ? 'rotate-180' : ''}`}
                    />
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-200">
                {mktTemp.hot_stocks && mktTemp.hot_stocks.length > 0 ? (
                  mktTemp.hot_stocks.slice(0, 3).map((s) => (
                    <span
                      key={s.thscode || s.name}
                      className="rounded bg-white px-1.5 py-0.5 text-[11px] shadow-xs dark:bg-[#1B2335]"
                    >
                      {s.name}
                    </span>
                  ))
                ) : (
                  <span className="text-slate-400">--</span>
                )}
              </div>
            </button>
          </div>

          {showHotStocks && mktTemp.hot_stocks && mktTemp.hot_stocks.length > 0 && (
            <div className="mt-3 rounded-xl border border-amber-200/70 bg-amber-50/40 p-3 dark:border-amber-500/20 dark:bg-[#0E1320]">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  同花顺今日热股风向榜（Top {mktTemp.hot_stocks.length}）
                </span>
                <button
                  type="button"
                  onClick={() => setShowHotStocks(false)}
                  className="text-[11px] text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  收起
                </button>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {mktTemp.hot_stocks.map((s, i) => (
                  <div
                    key={s.thscode || `${s.name}-${i}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-white px-3 py-2 dark:border-[#242E42] dark:bg-[#131926]"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold ${
                          i < 3
                            ? 'bg-amber-500 text-white'
                            : 'bg-slate-100 text-slate-500 dark:bg-[#1B2335] dark:text-slate-400'
                        }`}
                      >
                        {s.rank || i + 1}
                      </span>
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {s.name}
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">
                        {s.ticker || s.thscode}
                      </span>
                    </div>
                    {formatHeat(s.heat) && (
                      <div className="shrink-0 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400">
                        🔥 {formatHeat(s.heat)}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {((mktTemp.indices && mktTemp.indices.length > 0) ||
            (mktTemp.hk_indices && mktTemp.hk_indices.length > 0)) && (
            <div className="mt-3">
              <div className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                A 股与港股核心指数
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
                {(mktTemp.indices || []).map((idx) => (
                  <div
                    key={idx.thscode}
                    className="rounded-xl border border-slate-100 px-2.5 py-2 text-xs dark:border-[#242E42]"
                  >
                    <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">{idx.name}</div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {idx.last_price.toFixed(2)}
                    </div>
                    <div
                      className={`font-mono text-[11px] font-medium tabular-nums ${pnlColorClass(
                        idx.change_pct,
                        settings.color_scheme
                      )}`}
                    >
                      {formatPct(idx.change_pct)}
                    </div>
                  </div>
                ))}
                {(mktTemp.hk_indices || []).map((idx) => (
                  <div
                    key={idx.code}
                    className="rounded-xl border border-amber-200/70 bg-amber-50/30 px-2.5 py-2 text-xs dark:border-amber-500/20 dark:bg-amber-500/5"
                  >
                    <div className="truncate text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      {idx.name}
                    </div>
                    <div className="mt-0.5 font-mono font-semibold tabular-nums text-slate-900 dark:text-white">
                      {idx.last_price.toFixed(2)}
                    </div>
                    <div
                      className={`font-mono text-[11px] font-medium tabular-nums ${pnlColorClass(
                        idx.change_pct,
                        settings.color_scheme
                      )}`}
                    >
                      {formatPct(idx.change_pct)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* US & Crypto Row */}
          {((mktTemp.us_indices && mktTemp.us_indices.length > 0) ||
            (mktTemp.crypto_tickers && mktTemp.crypto_tickers.length > 0)) && (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* US Market + 10Y Treasury */}
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-[#242E42] dark:bg-[#0E1320]">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">美股 & 宏观锚</span>
                  {mktTemp.us10y?.yield_pct !== undefined && (
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        mktTemp.us10y.warning
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300'
                      }`}
                    >
                      10Y美债 {mktTemp.us10y.yield_pct.toFixed(2)}%
                    </span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(mktTemp.us_indices || []).map((idx) => (
                    <div key={idx.code} className="rounded-lg bg-white p-2 dark:bg-[#131926]">
                      <div className="text-[10px] text-slate-400">{idx.name}</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                        {idx.last_price.toFixed(0)}
                      </div>
                      <div
                        className={`font-mono text-[10px] font-medium tabular-nums ${pnlColorClass(
                          idx.change_pct,
                          settings.color_scheme
                        )}`}
                      >
                        {formatPct(idx.change_pct)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Crypto Market + Fear & Greed */}
              <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-[#242E42] dark:bg-[#0E1320]">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">币圈 24h</span>
                  {mktTemp.crypto_fng?.value !== undefined && (
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                        mktTemp.crypto_fng.value <= 25
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                          : mktTemp.crypto_fng.value >= 70
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300'
                      }`}
                    >
                      恐慌贪婪 {mktTemp.crypto_fng.value} · {mktTemp.crypto_fng.label}
                    </span>
                  )}
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  {(mktTemp.crypto_tickers || []).map((c) => (
                    <div key={c.symbol} className="rounded-lg bg-white p-2 dark:bg-[#131926]">
                      <div className="text-[10px] text-slate-400">{c.symbol}</div>
                      <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                        ${c.last_price >= 1000 ? c.last_price.toFixed(0) : c.last_price.toFixed(2)}
                      </div>
                      <div
                        className={`font-mono text-[10px] font-medium tabular-nums ${pnlColorClass(
                          c.change_pct,
                          settings.color_scheme
                        )}`}
                      >
                        {formatPct(c.change_pct)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {mktTemp.regime?.tip && (
            <div className="mt-2.5 rounded-xl bg-amber-50/70 px-3 py-2 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
              {mktTemp.regime.tip}
            </div>
          )}
        </section>
      )}

      {/* Sanxiuzong 6 Technical & Macro Signal Radar (Plan A inside dedicated Market page) */}
      {mktTemp?.sanxiuzong_signals && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Compass className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                散修宗技术指标信号雷达
              </h2>
              <div className="flex items-center gap-1 text-[10px] font-semibold">
                <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
                  红灯 {mktTemp.sanxiuzong_signals.overall.red_count}
                </span>
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
                  黄灯 {mktTemp.sanxiuzong_signals.overall.yellow_count}
                </span>
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                  绿灯 {mktTemp.sanxiuzong_signals.overall.green_count}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setRadarOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-amber-400 hover:text-amber-600 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
            >
              <span>{radarOpen ? '收起' : '展开'}</span>
              <ChevronDown className={`h-3 w-3 transition-transform ${radarOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>

          {radarOpen && (
            <>
              {/* Overall Action Directive Banner */}
              <div
                className={`mt-3 rounded-xl border p-3 ${
                  mktTemp.sanxiuzong_signals.overall.tone === 'danger'
                    ? 'border-rose-200 bg-rose-50/70 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
                    : mktTemp.sanxiuzong_signals.overall.tone === 'warning'
                    ? 'border-amber-200 bg-amber-50/70 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                }`}
              >
                <div className="text-xs font-bold">
                  {mktTemp.sanxiuzong_signals.overall.headline}
                </div>
                <div className="mt-1 text-[11px] leading-relaxed opacity-90">
                  {mktTemp.sanxiuzong_signals.overall.action_tip}
                </div>
              </div>

              {/* 6 Signal Light Cards */}
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {mktTemp.sanxiuzong_signals.signals.map((sig) => {
                  const isExp = expandedSignalId === sig.id;
                  const dotCls =
                    sig.tone === 'danger'
                      ? 'bg-rose-500'
                      : sig.tone === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';
                  const badgeCls =
                    sig.tone === 'danger'
                      ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'
                      : sig.tone === 'warning'
                      ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                      : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';

                  return (
                    <div
                      key={sig.id}
                      className={`rounded-xl border p-3 transition ${
                        isExp
                          ? 'border-amber-300 bg-amber-50/25 dark:border-amber-500/40 dark:bg-[#0E1320]'
                          : 'border-slate-100 bg-slate-50/70 hover:border-slate-300 dark:border-[#242E42] dark:bg-[#0E1320] dark:hover:border-slate-600'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedSignalId(isExp ? null : sig.id)}
                        className="w-full text-left focus:outline-none"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${dotCls}`} />
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                              {sig.title}
                            </span>
                          </div>
                          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${badgeCls}`}>
                            {sig.badge}
                          </span>
                        </div>
                        <div className="mt-1.5 flex items-baseline justify-between gap-2">
                          <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-white">
                            {sig.metric}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                            {isExp ? '收起明细' : '看明细'}
                            <ChevronDown
                              className={`h-3 w-3 transition-transform ${isExp ? 'rotate-180' : ''}`}
                            />
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                          {sig.summary}
                        </p>
                      </button>

                      {isExp && (
                        <div className="mt-2.5 space-y-1.5 border-t border-slate-200/70 pt-2.5 dark:border-[#242E42]">
                          {sig.details.map((d, idx) => (
                            <div
                              key={`${sig.id}-d-${idx}`}
                              className="flex items-start justify-between gap-2 text-[11px]"
                            >
                              <span className="text-slate-500 dark:text-slate-400">{d.label}</span>
                              <span
                                className={`text-right font-mono font-medium tabular-nums ${
                                  d.tone === 'danger'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : d.tone === 'warning'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : d.tone === 'positive'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-700 dark:text-slate-200'
                                }`}
                              >
                                {d.value}
                              </span>
                            </div>
                          ))}
                          <div className="mt-2 rounded-lg bg-white/80 px-2.5 py-1.5 text-[10px] leading-relaxed text-slate-500 dark:bg-[#131926] dark:text-slate-400">
                            {sig.rule}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* Sanxiuzong Watchlist Penetration (from Research watch_alerts) */}
      {watch_signals.filter((w) => w.school === '散修宗').length > 0 && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-amber-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                散修宗点位监控穿透（同步自投研）
              </h2>
            </div>
            <span className="text-[11px] text-slate-400">到点自动标绿提醒</span>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {watch_signals
              .filter((w) => w.school === '散修宗')
              .map((w) => (
                <div
                  key={`ws-${w.id}`}
                  className={`rounded-xl border p-3 ${
                    w.triggered
                      ? 'border-emerald-300 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                      : 'border-slate-100 bg-slate-50/70 dark:border-[#242E42] dark:bg-[#0E1320]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-semibold text-slate-900 dark:text-white">{w.name}</span>
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400">{w.symbol}</span>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        w.triggered
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                          : w.status_tag.includes('可买')
                          ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                          : 'bg-slate-200/80 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300'
                      }`}
                    >
                      {w.triggered ? '🎯 已到目标点位' : w.status_tag}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-baseline gap-3 font-mono text-xs tabular-nums">
                    <span className="font-bold text-slate-900 dark:text-white">
                      现价 {w.last_price !== null ? w.last_price : '--'}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      目标 {w.direction === 'BELOW' ? '≤' : '≥'} {w.target_price}
                    </span>
                    {w.gap_pct !== null && (
                      <span className="text-[11px] text-slate-400">
                        (距目标 {w.gap_pct > 0 ? `+${w.gap_pct}%` : `${w.gap_pct}%`})
                      </span>
                    )}
                  </div>
                  {w.note && <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{w.note}</div>}
                </div>
              ))}
          </div>
        </section>
      )}
        </>
      )}

      {subTab === 'turtle_risk' && (
        <>
          {/* Module 2: Three-Layer Family Safety Cushion & Position Discipline Health */}
          {risk_health && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-500" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    家庭三层资金安全垫 & 仓位红线体检
                  </h2>
                </div>
                {mktTemp?.sanxiuzong_signals?.overall && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${
                      mktTemp.sanxiuzong_signals.overall.red_count > 0
                        ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                        : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                    }`}
                  >
                    联动宗主信号：红灯 {mktTemp.sanxiuzong_signals.overall.red_count} · 权益仓位{' '}
                    {risk_health.layers.risk_equity_pct}%
                  </span>
                )}
              </div>

              {/* Three-Layer Stacked Bar */}
              <div className="mt-3.5">
                <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#1B2335]">
                  <div
                    className="bg-emerald-500 transition-all"
                    style={{ width: `${Math.max(0, risk_health.layers.safety_cash_pct)}%` }}
                    title={`安全现金层 ${risk_health.layers.safety_cash_pct}%`}
                  />
                  <div
                    className="bg-sky-500 transition-all"
                    style={{ width: `${Math.max(0, risk_health.layers.fixed_income_pct)}%` }}
                    title={`固收债基层 ${risk_health.layers.fixed_income_pct}%`}
                  />
                  <div
                    className="bg-amber-500 transition-all"
                    style={{ width: `${Math.max(0, risk_health.layers.risk_equity_pct)}%` }}
                    title={`风险权益层 ${risk_health.layers.risk_equity_pct}%`}
                  />
                </div>
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-emerald-500" />
                        安全现金层（场外+账户现金）
                      </span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {risk_health.layers.safety_cash_pct}%
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(risk_health.layers.safety_cash_cny, 'CNY', settings.privacy_mode)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      {settings.privacy_mode
                        ? '约覆盖 ••• 个月刚性生活费'
                        : `约覆盖 ${monthlyLivingCost > 0 ? (risk_health.layers.safety_cash_cny / monthlyLivingCost).toFixed(1) : '--'} 个月刚性生活费`}
                      {!settings.privacy_mode &&
                      (risk_health.layers.receivable_excluded_cny ?? 0) > 0.01
                        ? ` · 已剔除借出 ${formatMoney(risk_health.layers.receivable_excluded_cny || 0, 'CNY', false)}`
                        : ''}
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-sky-500" />
                        低波动固收层（债基/短融）
                      </span>
                      <span className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                        {risk_health.layers.fixed_income_pct}%
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(risk_health.layers.fixed_income_cny, 'CNY', settings.privacy_mode)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">稳心态底仓，缓冲股市波动</div>
                  </div>

                  <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-amber-500" />
                        风险权益层（股/基/币）
                      </span>
                      <span className="font-mono font-semibold text-amber-600 dark:text-amber-400">
                        {risk_health.layers.risk_equity_pct}%
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                      {formatMoney(risk_health.layers.risk_equity_cny, 'CNY', settings.privacy_mode)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400">
                      个股 {risk_health.single_stock_count} 只 · 最大单一标的 {risk_health.max_single_weight_pct}%
                    </div>
                  </div>
                </div>
              </div>

              {/* Risk Warnings / Health Checks */}
              <div className="mt-3 space-y-2">
                {risk_health.warnings.map((w, idx) => (
                  <div
                    key={`rw-${idx}`}
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      w.level === 'danger'
                        ? 'border-rose-200 bg-rose-50/70 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-200'
                        : w.level === 'warning'
                        ? 'border-amber-200 bg-amber-50/70 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200'
                        : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200'
                    }`}
                  >
                    <div className="font-semibold">{w.title}</div>
                    <div className="mt-0.5 text-[11px] opacity-90">{w.detail}</div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Module 1: Turtle Dividend Penetration Yield & Passive Cashflow */}
          {turtle_dividend && (
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <Award className="h-4 w-4 text-amber-500" />
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                      龟龟框架 · 红利穿透回报率 & 被动股息现金流
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    按实时股价自动测算动态股息穿透率（A股 ≥5% 建仓区 · 3%~5% 观察区 · &lt;3% 偏贵），可在「持仓 → 纪律」中微调每股分红
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>月刚性开销</span>
                  <input
                    type="number"
                    min={500}
                    step={500}
                    value={monthlyLivingCost}
                    onChange={(e) => setMonthlyLivingCost(Math.max(100, Number(e.target.value) || 3000))}
                    className="w-20 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-xs text-slate-900 focus:border-amber-400 focus:outline-none dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                  />
                  <span>元</span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div className="rounded-xl bg-emerald-50/70 p-3 dark:bg-emerald-500/10">
                  <div className="text-[11px] text-emerald-700 dark:text-emerald-300">持仓年度预计被动分红</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-emerald-800 dark:text-emerald-200">
                    {formatMoney(turtle_dividend.total_est_annual_dividend_cny, 'CNY', settings.privacy_mode)}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">折合覆盖刚性生活费</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {settings.privacy_mode
                      ? '••• 个月/年'
                      : monthlyLivingCost > 0
                      ? `${(turtle_dividend.total_est_annual_dividend_cny / monthlyLivingCost).toFixed(2)} 个月/年`
                      : '--'}
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">红利占总持仓综合股息率</div>
                  <div className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                    {turtle_dividend.portfolio_yield_on_holdings_pct.toFixed(2)}%
                  </div>
                </div>
              </div>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-[11px] text-slate-400 dark:border-[#242E42]">
                      <th className="py-2 pr-3 font-medium">标的</th>
                      <th className="py-2 px-2 text-right font-medium">现价</th>
                      <th className="py-2 px-2 text-right font-medium">参考年分红/股</th>
                      <th className="py-2 px-2 text-right font-medium">实时股息穿透率</th>
                      <th className="py-2 px-2 text-center font-medium">龟龟区间</th>
                      <th className="py-2 px-2 text-center font-medium">投研监控点位 / 买入信号</th>
                      <th className="py-2 pl-2 text-right font-medium">预计年收股息</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E273B]">
                    {turtle_dividend.items.map((it) => (
                      <tr key={`${it.source}-${it.symbol}`} className="hover:bg-slate-50/70 dark:hover:bg-[#1B2335]/40">
                        <td className="py-2 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-slate-800 dark:text-slate-100">{it.name}</span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                it.source === '持仓中'
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-500 dark:bg-[#1B2335] dark:text-slate-400'
                              }`}
                            >
                              {it.source}
                            </span>
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">{it.symbol}</div>
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {formatUnitPrice(it.last_price, it.currency || 'CNY', 2)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                          {formatUnitPrice(it.annual_dividend, it.currency || 'CNY', 3)}
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                          {it.yield_pct.toFixed(2)}%
                        </td>
                        <td className="py-2 px-2 text-center">
                          <span
                            className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                              it.zone_tone === 'positive'
                                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                : it.zone_tone === 'warning'
                                ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                : 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                            }`}
                          >
                            {it.zone}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-center">
                          {it.target_price ? (
                            <div className="flex flex-col items-center gap-0.5">
                              <span
                                className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  it.triggered
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                    : (it.status_tag || '').includes('可买')
                                    ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                                    : 'bg-slate-100 text-slate-500 dark:bg-[#1B2335] dark:text-slate-400'
                                }`}
                              >
                                {it.triggered ? '🎯 已到目标价' : it.status_tag || '观察中'}
                              </span>
                              <span className="font-mono text-[10px] text-slate-400">
                                目标 {it.direction === 'ABOVE' ? '≥' : '≤'}
                                {currencySymbol(it.currency || 'CNY')}
                                {it.target_price}
                                {it.gap_pct !== null && it.gap_pct !== undefined
                                  ? ` (${it.gap_pct > 0 ? `+${it.gap_pct}%` : `${it.gap_pct}%`})`
                                  : ''}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">--</span>
                          )}
                        </td>
                        <td className="py-2 pl-2 text-right font-mono font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                          {it.est_annual_dividend_cny > 0
                            ? formatMoney(it.est_annual_dividend_cny, 'CNY', settings.privacy_mode)
                            : '--'}
                        </td>
                      </tr>
                    ))}
                    {turtle_dividend.items.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-6 text-center text-xs text-slate-400">
                          暂无红利股数据，可在「持仓」中为标的设置参考每股年分红
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}

      {subTab === 'account' && (
        <>
      {/* Multi-Currency Exposure */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe2 className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">多币种风险敞口</h2>
          </div>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            USD {(fx_rates.USD || 7.24).toFixed(2)} · HKD {(fx_rates.HKD || 0.93).toFixed(2)}
          </span>
        </div>

        <div className="mt-4 space-y-3">
          {currency_exposure.map((item) => (
            <div key={item.currency}>
              <div className="mb-1 flex justify-between text-xs">
                <span className="font-mono font-medium text-slate-700 dark:text-slate-200">
                  {item.currency}
                </span>
                <span className="font-mono text-slate-600 tabular-nums dark:text-slate-300">
                  {formatMoney(item.value_cny, 'CNY', settings.privacy_mode)} ({item.weight_pct.toFixed(1)}%)
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-[#1B2335]">
                <div
                  className="h-full rounded-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${Math.min(100, item.weight_pct)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Current Holdings PnL Leaderboard */}
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-amber-500" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">当前持仓盈利榜</h3>
          </div>
          <div className="mt-3 space-y-2.5">
            {topWinners.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{p.name}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                    {p.symbol}
                  </span>
                </div>
                <div
                  className={`shrink-0 font-mono font-semibold tabular-nums ${pnlColorClass(
                    p.unrealized_pnl_cny,
                    settings.color_scheme
                  )}`}
                >
                  {formatMoney(p.unrealized_pnl_cny, 'CNY', settings.privacy_mode, true)} ({formatPct(p.pnl_pct)})
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none">
          <div className="flex items-center gap-2">
            <TrendingDown className="h-4 w-4 text-slate-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">当前持仓回撤榜</h3>
          </div>
          <div className="mt-3 space-y-2.5">
            {topLosers.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0 truncate">
                  <span className="font-medium text-slate-800 dark:text-slate-100">{p.name}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">
                    {p.symbol}
                  </span>
                </div>
                <div
                  className={`shrink-0 font-mono font-semibold tabular-nums ${pnlColorClass(
                    p.unrealized_pnl_cny,
                    settings.color_scheme
                  )}`}
                >
                  {formatMoney(p.unrealized_pnl_cny, 'CNY', settings.privacy_mode, true)} ({formatPct(p.pnl_pct)})
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Historical Cumulative PnL Leaderboard (Closed + Active) */}
      {historical_pnl.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <History className="h-3.5 w-3.5 text-amber-500" />
              <span>历史全量战绩榜（含已清仓 + 持仓中）</span>
            </div>
            <div className="flex items-center gap-2">
              {histOpen && (
                <button
                  type="button"
                  onClick={() => setShowAllHist((v) => !v)}
                  className="text-[11px] font-medium text-amber-600 hover:text-amber-500 dark:text-amber-400"
                >
                  {showAllHist ? '收起至 Top 6' : '展开 Top 12'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistOpen((v) => !v)}
                className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-amber-400 hover:text-amber-600 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300"
              >
                <span>{histOpen ? '收起' : `展开(${historical_pnl.length})`}</span>
                <ChevronDown className={`h-3 w-3 transition-transform ${histOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>
          </div>
          {histOpen && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none">
              <div className="flex items-center gap-2">
                <Award className="h-4 w-4 text-amber-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">历史收益榜</h3>
              </div>
              <div className="mt-3 space-y-2.5">
                {histWinners.map((h) => (
                  <div key={h.key} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-800 dark:text-slate-100">{h.name}</span>
                        <span
                          className={`shrink-0 rounded px-1 py-0.5 text-[10px] ${
                            h.status === '已清仓'
                              ? 'bg-slate-100 text-slate-500 dark:bg-[#1B2335] dark:text-slate-400'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {h.account_name} · {h.symbol}
                      </div>
                    </div>
                    <div
                      className={`shrink-0 text-right font-mono font-semibold tabular-nums ${pnlColorClass(
                        h.total_pnl_cny,
                        settings.color_scheme
                      )}`}
                    >
                      <div>{formatMoney(h.total_pnl_cny, 'CNY', settings.privacy_mode, true)}</div>
                      <div className="text-[10px] font-normal opacity-80">{formatPct(h.return_pct)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none">
              <div className="flex items-center gap-2">
                <TrendingDown className="h-4 w-4 text-slate-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">历史回撤榜</h3>
              </div>
              <div className="mt-3 space-y-2.5">
                {histLosers.map((h) => (
                  <div key={h.key} className="flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-slate-800 dark:text-slate-100">{h.name}</span>
                        <span
                          className={`shrink-0 rounded px-1 py-0.5 text-[10px] ${
                            h.status === '已清仓'
                              ? 'bg-slate-100 text-slate-500 dark:bg-[#1B2335] dark:text-slate-400'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                          }`}
                        >
                          {h.status}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {h.account_name} · {h.symbol}
                      </div>
                    </div>
                    <div
                      className={`shrink-0 text-right font-mono font-semibold tabular-nums ${pnlColorClass(
                        h.total_pnl_cny,
                        settings.color_scheme
                      )}`}
                    >
                      <div>{formatMoney(h.total_pnl_cny, 'CNY', settings.privacy_mode, true)}</div>
                      <div className="text-[10px] font-normal opacity-80">{formatPct(h.return_pct)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          )}
        </section>
      )}

      {/* Recent Transactions & Adjustments */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">近期流水与平账日志</h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:bg-[#1B2335] dark:text-slate-400">
              {transactions.length} 条
            </span>
          </div>
          <button
            type="button"
            onClick={() => setTxOpen((v) => !v)}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 hover:border-amber-400 hover:text-amber-600 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
          >
            <span>{txOpen ? '收起' : '展开'}</span>
            <ChevronDown className={`h-3 w-3 transition-transform ${txOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
        {txOpen && (
        <div className="mt-3 divide-y divide-slate-100 dark:divide-[#242E42]">
          {transactions.map((tx) => {
            const title = tx.asset_name || tx.symbol || tx.account_name;
            const showAccInSub = Boolean(tx.asset_name || tx.symbol);
            return (
              <div key={tx.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-[#1B2335] dark:text-amber-400">
                      {TX_LABELS[tx.tx_type] || tx.tx_type}
                    </span>
                    <span className="font-medium text-slate-900 dark:text-white">{title}</span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {showAccInSub ? `${tx.account_name} · ` : ''}
                    {tx.tx_time.slice(0, 10)}
                    {tx.note ? ` · ${tx.note}` : ''}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(tx.amount, tx.currency, settings.privacy_mode)}
                  </div>
                  {tx.quantity > 0 && tx.price > 0 && tx.tx_type !== 'FUTURES_PNL' && (
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      {tx.quantity} @ {tx.price}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {transactions.length === 0 && (
            <div className="py-8 text-center text-xs text-slate-500">暂无流水记录</div>
          )}
        </div>
        )}
      </section>
        </>
      )}
    </div>
  );
};

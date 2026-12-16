import React, { useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Check,
  Edit3,
  Lightbulb,
  Plus,
  Radar,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { DashboardData } from '../types';
import { formatPct, pnlColorClass } from '../utils/format';

interface Props {
  data: DashboardData;
  onToast: (msg: string) => void;
  onBadgeChange?: (highlightCount: number, triggeredCount: number) => void;
}

type WatchlistResp = Awaited<ReturnType<typeof api.getWatchlist>>;
type WatchRow = WatchlistResp['items'][number];

const STATUS_OPTIONS = ['可买一手观察', '继续等待', '已有底仓·等加仓', '持有观望'] as const;

const ASSET_TYPE_LABELS: Record<string, string> = {
  A_STOCK: 'A股',
  ETF: '场内ETF',
  INDEX: '指数',
  HK_US: '港美股',
  OTC_FUND: '场外基金',
  CRYPTO: '加密货币',
};

export const WatchlistTab: React.FC<Props> = ({ data, onToast, onBadgeChange }) => {
  const { settings } = data;
  const [watchlist, setWatchlist] = useState<WatchlistResp | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<'ALL' | 'TIPS' | 'TRIGGERED' | '龟龟框架' | '散修宗' | '通用自选' | 'HELD'>('ALL');

  // Add form state
  const [showAdd, setShowAdd] = useState(false);
  const [sym, setSym] = useState('');
  const [name, setName] = useState('');
  const [assetType, setAssetType] = useState('A_STOCK');
  const [school, setSchool] = useState('龟龟框架');
  const [direction, setDirection] = useState('BELOW');
  const [targetPrice, setTargetPrice] = useState('');
  const [statusTag, setStatusTag] = useState<string>('继续等待');
  const [note, setNote] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editTarget, setEditTarget] = useState('');
  const [editDir, setEditDir] = useState('BELOW');
  const [editSchool, setEditSchool] = useState('龟龟框架');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const loadList = async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const res = await api.getWatchlist(forceRefresh);
      setWatchlist(res);
      onBadgeChange?.(res.highlight_count ?? res.triggered_count, res.triggered_count);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载自选监控失败');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadList(false);
  }, []);

  const handleLookup = async () => {
    const clean = sym.trim().toUpperCase();
    if (!clean) return;
    setLookingUp(true);
    try {
      const mkt =
        assetType === 'CRYPTO'
          ? 'CRYPTO'
          : assetType === 'HK_US'
          ? /^\d+$/.test(clean.replace('.HK', ''))
            ? 'HK'
            : 'US'
          : 'CN';
      const qClass = assetType === 'INDEX' ? 'A_STOCK' : assetType;
      const q = await api.lookupQuote(clean, mkt, qClass);
      if (q?.name) setName(q.name);
      onToast(`已识别：${q.name}（现价 ${q.price}）`);
    } catch {
      onToast('未能自动查到名称，可留空直接添加或手动填写名称');
    } finally {
      setLookingUp(false);
    }
  };

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sym.trim()) {
      onToast('请输入标的代码');
      return;
    }
    const tpNum = targetPrice.trim() ? Number(targetPrice) : 0;
    if (Number.isNaN(tpNum) || tpNum < 0) {
      onToast('目标价不能为负数');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createWatchItem({
        symbol: sym.trim(),
        name: name.trim(),
        asset_type: assetType,
        school,
        direction,
        target_price: tpNum,
        status_tag: statusTag,
        note: note.trim() || undefined,
      });
      setSym('');
      setName('');
      setTargetPrice('');
      setNote('');
      setShowAdd(false);
      await loadList(false);
      onToast(`已加入自选监控：${res.name || sym.trim().toUpperCase()}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '添加自选失败');
    } finally {
      setSubmitting(false);
    }
  };

  const cycleStatus = async (item: WatchRow) => {
    const cur = item.status_tag || '继续等待';
    const idx = STATUS_OPTIONS.indexOf(cur as (typeof STATUS_OPTIONS)[number]);
    const next = STATUS_OPTIONS[(idx + 1) % STATUS_OPTIONS.length];
    try {
      await api.patchWatchItem(item.id, { status_tag: next });
      await loadList(false);
      onToast(`${item.name} 状态切换为「${next}」`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '状态更新失败');
    }
  };

  const startEdit = (item: WatchRow) => {
    setEditingId(item.id);
    setEditTarget(item.target_price > 0 ? String(item.target_price) : '');
    setEditDir(item.direction || 'BELOW');
    setEditSchool(item.school || '龟龟框架');
    setEditNote(item.note || '');
  };

  const saveEdit = async (id: number) => {
    const tpNum = editTarget.trim() ? Number(editTarget) : 0;
    if (Number.isNaN(tpNum) || tpNum < 0) {
      onToast('目标价不能为负数');
      return;
    }
    setSavingEdit(true);
    try {
      await api.patchWatchItem(id, {
        target_price: tpNum,
        direction: editDir,
        school: editSchool,
        note: editNote.trim(),
      });
      setEditingId(null);
      await loadList(false);
      onToast('已更新监控设置');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (item: WatchRow) => {
    if (!window.confirm(`确定从自选监控中移除「${item.name} (${item.symbol})」吗？`)) return;
    try {
      await api.deleteWatchItem(item.id);
      await loadList(false);
      onToast(`已移除 ${item.name}`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '移除失败');
    }
  };

  const items = watchlist?.items || [];
  const highlightCount = watchlist?.highlight_count ?? items.filter((x) => x.has_highlight_tip || x.triggered).length;
  const triggeredCount = watchlist?.triggered_count ?? items.filter((x) => x.triggered).length;

  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (filter === 'TIPS') return Boolean(it.has_highlight_tip || it.triggered);
      if (filter === 'TRIGGERED') return it.triggered;
      if (filter === 'HELD') return (it.held_quantity || 0) > 0;
      if (filter === '龟龟框架' || filter === '散修宗' || filter === '通用自选') return it.school === filter;
      return true;
    });
  }, [items, filter]);

  const formatPriceSymbol = (atype: string, symbol: string) => {
    if (atype === 'CRYPTO') return '$';
    if (atype === 'HK_US') {
      const clean = symbol.toUpperCase();
      return clean.endsWith('.HK') || /^\d+$/.test(clean) ? 'HK$' : '$';
    }
    if (atype === 'INDEX') return '';
    return '¥';
  };

  return (
    <div className="space-y-4">
      {/* Header Summary Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-amber-500" />
              <h1 className="text-sm font-bold text-slate-900 dark:text-white">
                自选智能监控中心（实时行情 + 自动 Tips 诊断）
              </h1>
            </div>
            <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
              系统自动跟踪均线、RSI 超买超卖、动态股息率、目标点位与大盘宗主红灯，有信号主动打 Tips 提示
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAdd((v) => !v)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-amber-500 px-3 text-xs font-semibold text-slate-950 shadow-xs transition hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加自选</span>
            </button>
            <button
              type="button"
              onClick={() => loadList(true)}
              disabled={refreshing}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:border-amber-400 disabled:opacity-60 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin text-amber-500' : ''}`} />
              <span>{refreshing ? '扫描中...' : '刷新监控'}</span>
            </button>
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="mt-3.5 grid grid-cols-3 gap-2.5">
          <div className="rounded-xl bg-slate-50 p-2.5 dark:bg-[#0E1320]">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">自选监控总数</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
              {items.length} <span className="text-[11px] font-normal text-slate-400">只</span>
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 p-2.5 dark:bg-amber-500/10">
            <div className="text-[11px] text-amber-700 dark:text-amber-300">重点 Tips 提示</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-amber-700 dark:text-amber-300">
              {highlightCount} <span className="text-[11px] font-normal opacity-80">只</span>
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 p-2.5 dark:bg-emerald-500/10">
            <div className="text-[11px] text-emerald-700 dark:text-emerald-300">已触达目标价</div>
            <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
              {triggeredCount} <span className="text-[11px] font-normal opacity-80">只</span>
            </div>
          </div>
        </div>

        {watchlist?.updated_at && (
          <div className="mt-2 flex flex-wrap items-center justify-between text-[10px] text-slate-400">
            <span>上次扫描：{watchlist.updated_at}</span>
            {typeof watchlist.market_red_count === 'number' && (
              <span>
                联动散修宗大盘红灯：
                <strong className={watchlist.market_red_count >= 2 ? 'ml-0.5 text-rose-500' : 'ml-0.5 text-emerald-500'}>
                  {watchlist.market_red_count} 项
                </strong>
              </span>
            )}
          </div>
        )}
      </section>

      {/* Add Watch Item Form */}
      {showAdd && (
        <form
          onSubmit={handleAdd}
          className="rounded-2xl border border-amber-300/70 bg-white p-4 shadow-sm dark:border-amber-500/30 dark:bg-[#131926] sm:p-5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-bold text-slate-900 dark:text-white">
              新增自选监控标的（目标价可留空，由系统自动给技术面/股息率 Tips）
            </h2>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1B2335]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                标的代码 *
              </label>
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={sym}
                  onChange={(e) => setSym(e.target.value)}
                  placeholder="如 601088 / 588000 / BTC"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                />
                <button
                  type="button"
                  onClick={handleLookup}
                  disabled={lookingUp || !sym.trim()}
                  title="自动识别名称"
                  className="shrink-0 rounded-xl border border-slate-200 bg-slate-100 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-amber-50 disabled:opacity-50 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
                >
                  <Search className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                标的名称（可留空自动识别）
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="自动获取或手动输入"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">类别</label>
                <select
                  value={assetType}
                  onChange={(e) => setAssetType(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 outline-none dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                >
                  <option value="A_STOCK">A股</option>
                  <option value="ETF">场内ETF</option>
                  <option value="INDEX">指数</option>
                  <option value="HK_US">港美股</option>
                  <option value="OTC_FUND">场外基金</option>
                  <option value="CRYPTO">加密货币</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">监控视角</label>
                <select
                  value={school}
                  onChange={(e) => setSchool(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 outline-none dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                >
                  <option value="龟龟框架">龟龟框架</option>
                  <option value="散修宗">散修宗</option>
                  <option value="通用自选">通用自选</option>
                </select>
              </div>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">监控方向</label>
                <select
                  value={direction}
                  onChange={(e) => setDirection(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs text-slate-900 outline-none dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                >
                  <option value="BELOW">跌至 ≤ 买点</option>
                  <option value="ABOVE">涨至 ≥ 止盈</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  目标价（可选）
                </label>
                <input
                  type="number"
                  step="any"
                  min="0"
                  value={targetPrice}
                  onChange={(e) => setTargetPrice(e.target.value)}
                  placeholder="留空不设硬点位"
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">初始计划</label>
              <select
                value={statusTag}
                onChange={(e) => setStatusTag(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 outline-none dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              >
                {STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">监控备注</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如：等股息率过5%或跌破前低分批"
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
            </div>
          </div>

          <div className="mt-3.5 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-xl border border-slate-200 px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:border-[#242E42] dark:text-slate-300"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-amber-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
            >
              {submitting ? '正在添加并诊断...' : '加入自选监控'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Pills */}
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {(
          [
            { id: 'ALL', label: `全部 (${items.length})` },
            { id: 'TIPS', label: `重点 Tips (${highlightCount})` },
            { id: 'TRIGGERED', label: `已到点 (${triggeredCount})` },
            { id: '龟龟框架', label: '龟龟框架' },
            { id: '散修宗', label: '散修宗' },
            { id: '通用自选', label: '通用自选' },
            { id: 'HELD', label: '已持仓' },
          ] as const
        ).map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition ${
              filter === f.id
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Watchlist Cards */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white py-12 text-center text-xs text-slate-500 dark:border-[#242E42] dark:bg-[#131926]">
          正在加载自选标的与监控 Tips...
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 py-12 text-center text-xs text-slate-500 dark:border-[#242E42] dark:text-slate-400">
          当前筛选下暂无自选标的，点击右上角「+ 添加自选」即可加入监控
        </div>
      ) : (
        <div className="space-y-3">
          {filteredItems.map((item) => {
            const symPrefix = formatPriceSymbol(item.asset_type, item.symbol);
            const ind = item.indicators || {};
            const tips = item.smart_tips || [];
            const isEditing = editingId === item.id;

            return (
              <div
                key={item.id}
                className={`rounded-2xl border bg-white p-4 shadow-sm transition dark:bg-[#131926] dark:shadow-none ${
                  item.triggered
                    ? 'border-emerald-400 ring-1 ring-emerald-300/50 dark:border-emerald-500/60'
                    : item.has_highlight_tip
                    ? 'border-amber-300/90 dark:border-amber-500/40'
                    : 'border-slate-200 dark:border-[#242E42]'
                }`}
              >
                {/* Top Row: Info & Price */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">{item.name}</span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-[#1B2335] dark:text-slate-400">
                        {item.symbol}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-[#1B2335] dark:text-slate-400">
                        {ASSET_TYPE_LABELS[item.asset_type] || item.asset_type}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          item.school === '散修宗'
                            ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                            : item.school === '龟龟框架'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : 'bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                        }`}
                      >
                        {item.school}
                      </span>

                      {(item.held_quantity || 0) > 0 && (
                        <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">
                          已持仓 {settings.privacy_mode ? '•••' : item.held_quantity}
                          {item.held_pnl_pct !== null && item.held_pnl_pct !== undefined
                            ? ` (${formatPct(item.held_pnl_pct)})`
                            : ''}
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => cycleStatus(item)}
                        title="点击切换你的操作状态标记"
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                          item.status_tag === '可买一手观察'
                            ? 'bg-sky-100 text-sky-800 hover:bg-sky-200 dark:bg-sky-500/20 dark:text-sky-300'
                            : item.status_tag === '已有底仓·等加仓'
                            ? 'bg-violet-100 text-violet-800 hover:bg-violet-200 dark:bg-violet-500/20 dark:text-violet-300'
                            : 'bg-slate-200/80 text-slate-600 hover:bg-slate-300/70 dark:bg-[#1B2335] dark:text-slate-300'
                        }`}
                      >
                        {item.status_tag || '继续等待'}
                      </button>

                      {item.triggered && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                          <BellRing className="h-2.5 w-2.5" />
                          已到目标价
                        </span>
                      )}
                    </div>

                    {item.note && !isEditing && (
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        备注：{item.note}
                      </div>
                    )}
                  </div>

                  {/* Right Price & Target */}
                  <div className="flex items-start gap-2.5">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {item.current_price !== null && item.current_price !== undefined
                          ? `${symPrefix}${item.current_price}`
                          : '--'}
                        {item.change_pct !== null && item.change_pct !== undefined && (
                          <span
                            className={`ml-1.5 text-xs font-semibold ${pnlColorClass(
                              item.change_pct,
                              settings.color_scheme
                            )}`}
                          >
                            {formatPct(item.change_pct)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {item.target_price > 0 ? (
                          <>
                            目标 {item.direction === 'ABOVE' ? '≥' : '≤'} {symPrefix}
                            {item.target_price}
                            {item.distance_pct !== null && item.distance_pct !== undefined && (
                              <span className="ml-1 text-[10px] text-slate-400">
                                (差 {Math.abs(item.distance_pct).toFixed(1)}%)
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-[10px] text-slate-400">未设硬点位 · 智能跟踪中</span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                        title="修改目标点位与备注"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1B2335] dark:hover:text-slate-200"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item)}
                        title="移出自选"
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                {/* Inline Edit Bar */}
                {isEditing && (
                  <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/40 p-2.5 dark:border-amber-500/30 dark:bg-[#0E1320]">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                      <select
                        value={editSchool}
                        onChange={(e) => setEditSchool(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                      >
                        <option value="龟龟框架">龟龟框架</option>
                        <option value="散修宗">散修宗</option>
                        <option value="通用自选">通用自选</option>
                      </select>
                      <div className="flex gap-1">
                        <select
                          value={editDir}
                          onChange={(e) => setEditDir(e.target.value)}
                          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                        >
                          <option value="BELOW">≤ 买点</option>
                          <option value="ABOVE">≥ 止盈</option>
                        </select>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={editTarget}
                          onChange={(e) => setEditTarget(e.target.value)}
                          placeholder="目标价(留空清除)"
                          className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 font-mono text-xs dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                        />
                      </div>
                      <input
                        type="text"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        placeholder="监控备注"
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg px-2.5 py-1 text-xs text-slate-500 hover:bg-slate-200/60"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => saveEdit(item.id)}
                          className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                        >
                          <Check className="h-3 w-3" />
                          保存
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Technical & Dividend Pills */}
                {(ind.ma20 || ind.ma60 || ind.rsi14 || ind.dd60_pct !== null || ind.dividend_yield_pct) && (
                  <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[10px]">
                    {ind.dividend_yield_pct !== null && ind.dividend_yield_pct !== undefined && (
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                        股息率 {ind.dividend_yield_pct.toFixed(2)}%
                      </span>
                    )}
                    {ind.rsi14 !== null && ind.rsi14 !== undefined && (
                      <span
                        className={`rounded-md px-2 py-0.5 ${
                          ind.rsi14 <= 30
                            ? 'bg-emerald-50 font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                            : ind.rsi14 >= 72
                            ? 'bg-rose-50 font-semibold text-rose-600 dark:bg-rose-500/15 dark:text-rose-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300'
                        }`}
                      >
                        RSI(14) {ind.rsi14}
                      </span>
                    )}
                    {ind.ma20 !== null && ind.ma20 !== undefined && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                        MA20 {ind.ma20}
                      </span>
                    )}
                    {ind.ma60 !== null && ind.ma60 !== undefined && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                        MA60 {ind.ma60}
                      </span>
                    )}
                    {ind.dd60_pct !== null && ind.dd60_pct !== undefined && (
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                        60日高点回撤 {ind.dd60_pct}%
                      </span>
                    )}
                  </div>
                )}

                {/* Smart Tips Box */}
                {tips.length > 0 && (
                  <div className="mt-2.5 space-y-1.5 rounded-xl bg-slate-50/90 p-2.5 dark:bg-[#0E1320]">
                    {tips.map((t, idx) => (
                      <div
                        key={`${item.id}-tip-${idx}`}
                        className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${
                          t.level === 'positive'
                            ? 'font-medium text-emerald-700 dark:text-emerald-300'
                            : t.level === 'danger'
                            ? 'font-medium text-rose-600 dark:text-rose-300'
                            : t.level === 'warning'
                            ? 'font-medium text-amber-700 dark:text-amber-300'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-85" />
                        <span>{t.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

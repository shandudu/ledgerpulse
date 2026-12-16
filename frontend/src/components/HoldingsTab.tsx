import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowUpDown,
  Briefcase,
  Eye,
  EyeOff,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import { AccountItem, DashboardData, PositionItem } from '../types';
import {
  ASSET_CLASS_COLORS,
  TRACKING_MODE_LABELS,
  formatMoney,
  formatPct,
  formatUnitPrice,
  pnlColorClass,
} from '../utils/format';

interface Props {
  data: DashboardData;
  onReconcileClick: (pos: PositionItem) => void;
  onSnapshotClick: () => void;
  onCreateAccount: (payload: Record<string, unknown>) => Promise<void>;
  onToggleArchive: (acc: AccountItem) => Promise<void>;
  onSaveDiscipline: (
    positionId: number,
    payload: {
      stop_loss_price?: number | null;
      take_profit_price?: number | null;
      thesis_note?: string | null;
      annual_dividend?: number | null;
    }
  ) => Promise<void>;
}

export const HoldingsTab: React.FC<Props> = ({
  data,
  onReconcileClick,
  onSnapshotClick,
  onCreateAccount,
  onToggleArchive,
  onSaveDiscipline,
}) => {
  const { positions, accounts, settings } = data;
  const [view, setView] = useState<'positions' | 'accounts'>('positions');
  const [filter, setFilter] = useState<string>('ALL');
  const [showAddAcc, setShowAddAcc] = useState(false);
  const [editingDiscipline, setEditingDiscipline] = useState<PositionItem | null>(null);
  const [slInput, setSlInput] = useState('');
  const [tpInput, setTpInput] = useState('');
  const [thesisInput, setThesisInput] = useState('');
  const [divInput, setDivInput] = useState('');
  const [disciplineErr, setDisciplineErr] = useState<string | null>(null);
  const [savingDiscipline, setSavingDiscipline] = useState(false);

  const openDisciplineModal = (pos: PositionItem) => {
    setEditingDiscipline(pos);
    setDisciplineErr(null);
    setSlInput(pos.stop_loss_price ? String(pos.stop_loss_price) : '');
    setTpInput(pos.take_profit_price ? String(pos.take_profit_price) : '');
    setThesisInput(pos.thesis_note || '');
    setDivInput(
      pos.custom_annual_dividend !== undefined && pos.custom_annual_dividend !== null
        ? String(pos.custom_annual_dividend)
        : ''
    );
  };

  const handleSaveDiscipline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDiscipline) return;
    setDisciplineErr(null);

    const slVal = slInput.trim() ? Number(slInput) : null;
    const tpVal = tpInput.trim() ? Number(tpInput) : null;
    const divVal = divInput.trim() ? Number(divInput) : null;

    if (slVal !== null && (Number.isNaN(slVal) || slVal <= 0)) {
      setDisciplineErr('失效止损价必须大于 0（留空表示不设）');
      return;
    }
    if (tpVal !== null && (Number.isNaN(tpVal) || tpVal <= 0)) {
      setDisciplineErr('高抛止盈价必须大于 0（留空表示不设）');
      return;
    }
    if (slVal !== null && tpVal !== null && slVal >= tpVal) {
      setDisciplineErr('失效止损价必须低于高抛止盈价');
      return;
    }
    if (divVal !== null && (Number.isNaN(divVal) || divVal < 0)) {
      setDisciplineErr('每股年分红不能为负数（填 0 表示停发分红，留空使用系统默认）');
      return;
    }

    setSavingDiscipline(true);
    try {
      await onSaveDiscipline(editingDiscipline.id, {
        stop_loss_price: slVal,
        take_profit_price: tpVal,
        thesis_note: thesisInput.trim() || null,
        annual_dividend: divVal,
      });
      setEditingDiscipline(null);
    } catch (err: unknown) {
      setDisciplineErr(err instanceof Error ? err.message : '保存失败，请检查输入参数');
    } finally {
      setSavingDiscipline(false);
    }
  };
  const [showArchived, setShowArchived] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('lp_show_archived');
      return saved === null ? false : saved === 'true';
    } catch {
      return false;
    }
  });
  const [accountSort, setAccountSort] = useState<string>(() => {
    try {
      return localStorage.getItem('lp_account_sort') || 'value_desc';
    } catch {
      return 'value_desc';
    }
  });
  const [posSort, setPosSort] = useState<string>(() => {
    try {
      return localStorage.getItem('lp_pos_sort') || 'value_desc';
    } catch {
      return 'value_desc';
    }
  });

  const toggleShowArchived = () => {
    setShowArchived((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('lp_show_archived', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleAccountSortChange = (val: string) => {
    setAccountSort(val);
    try {
      localStorage.setItem('lp_account_sort', val);
    } catch {
      // ignore
    }
  };

  const handlePosSortChange = (val: string) => {
    setPosSort(val);
    try {
      localStorage.setItem('lp_pos_sort', val);
    } catch {
      // ignore
    }
  };

  const sortAccountList = (list: AccountItem[]) => {
    const arr = [...list];
    switch (accountSort) {
      case 'value_asc':
        return arr.sort((a, b) => a.total_value_cny - b.total_value_cny);
      case 'pnl_desc':
        return arr.sort((a, b) => b.account_pnl_cny - a.account_pnl_cny);
      case 'pnl_asc':
        return arr.sort((a, b) => a.account_pnl_cny - b.account_pnl_cny);
      case 'return_desc':
        return arr.sort((a, b) => b.account_return_pct - a.account_return_pct);
      case 'name_asc':
        return arr.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
      case 'value_desc':
      default:
        return arr.sort((a, b) => b.total_value_cny - a.total_value_cny);
    }
  };

  const activeAccounts = useMemo(
    () => sortAccountList(accounts.filter((a) => !a.is_archived)),
    [accounts, accountSort]
  );
  const archivedAccounts = useMemo(
    () => sortAccountList(accounts.filter((a) => a.is_archived)),
    [accounts, accountSort]
  );

  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState('A_STOCK');
  const [accCurrency, setAccCurrency] = useState('CNY');
  const [accMode, setAccMode] = useState<'SNAPSHOT' | 'POSITION' | 'LEDGER'>('POSITION');
  const [accInitVal, setAccInitVal] = useState('');

  const filteredPositions = useMemo(() => {
    const list = positions.filter((p) => {
      if (!showArchived && p.account_is_archived) return false;
      if (filter === 'ALL') return true;
      if (filter === 'FUND') return p.asset_class === 'ETF' || p.asset_class === 'OTC_FUND';
      if (filter === 'CRYPTO') return p.asset_class === 'CRYPTO_SPOT' || p.asset_class === 'CRYPTO_FUTURES';
      return p.asset_class === filter;
    });
    const arr = [...list];
    switch (posSort) {
      case 'value_asc':
        return arr.sort((a, b) => a.market_value_cny - b.market_value_cny);
      case 'pnl_desc':
        return arr.sort((a, b) => b.unrealized_pnl_cny - a.unrealized_pnl_cny);
      case 'pnl_asc':
        return arr.sort((a, b) => a.unrealized_pnl_cny - b.unrealized_pnl_cny);
      case 'pnl_pct_desc':
        return arr.sort((a, b) => b.pnl_pct - a.pnl_pct);
      case 'pnl_pct_asc':
        return arr.sort((a, b) => a.pnl_pct - b.pnl_pct);
      case 'today_desc':
        return arr.sort((a, b) => b.price_change_pct - a.price_change_pct);
      case 'value_desc':
      default:
        return arr.sort((a, b) => b.market_value_cny - a.market_value_cny);
    }
  }, [positions, filter, posSort, showArchived]);

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    const numVal = parseFloat(accInitVal) || 0;
    await onCreateAccount({
      name: accName.trim(),
      account_type: accType,
      base_currency: accCurrency,
      tracking_mode: accMode,
      cash_balance: accMode === 'SNAPSHOT' ? 0 : numVal,
      snapshot_value: accMode === 'SNAPSHOT' ? numVal : 0,
    });
    setAccName('');
    setAccInitVal('');
    setShowAddAcc(false);
  };

  return (
    <div className="space-y-4">
      {/* View Switcher */}
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          <button
            onClick={() => setView('positions')}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              view === 'positions'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Briefcase className="h-3.5 w-3.5" />
            持仓标的 ({positions.length})
          </button>
          <button
            onClick={() => setView('accounts')}
            className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              view === 'accounts'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
            }`}
          >
            <Wallet className="h-3.5 w-3.5" />
            资金账户 ({showArchived ? accounts.length : activeAccounts.length})
          </button>
        </div>

        {view === 'accounts' && (
          <button
            onClick={() => setShowAddAcc((v) => !v)}
            className="flex min-h-[36px] items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-50 px-3 text-xs font-semibold text-amber-700 hover:bg-amber-100 dark:bg-amber-500/10 dark:text-amber-400 dark:hover:bg-amber-500/20"
          >
            <Plus className="h-3.5 w-3.5" />
            新建账户
          </button>
        )}
      </div>

      {view === 'positions' ? (
        <>
          {/* Filter Pills & Sort */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {[
                { id: 'ALL', label: '全部' },
                { id: 'A_STOCK', label: 'A股' },
                { id: 'HK_US', label: '港美股' },
                { id: 'FUND', label: '场内/场外基金' },
                { id: 'CRYPTO', label: '加密货币' },
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setFilter(f.id)}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                    filter === f.id
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-950'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300">
              <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={posSort}
                onChange={(e) => handlePosSortChange(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-700 outline-none dark:text-slate-200"
              >
                <option value="value_desc">市值从高到低</option>
                <option value="value_asc">市值从低到高</option>
                <option value="pnl_desc">盈亏从高到低</option>
                <option value="pnl_asc">盈亏从低到高</option>
                <option value="pnl_pct_desc">收益率从高到低</option>
                <option value="pnl_pct_asc">收益率从低到高</option>
                <option value="today_desc">今日涨跌从高到低</option>
              </select>
            </label>
          </div>

          {/* Position Cards */}
          <div className="space-y-2.5">
            {filteredPositions.map((pos) => (
              <div
                key={pos.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/50 transition hover:border-slate-300 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none dark:hover:border-slate-600"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: ASSET_CLASS_COLORS[pos.asset_class] || '#64748B' }}
                      />
                      <span className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {pos.name}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-[#1B2335] dark:text-slate-400">
                        {pos.symbol}
                      </span>
                      {pos.is_estimated && (
                        <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] text-violet-700 dark:bg-violet-500/20 dark:text-violet-300">
                          盘中估值
                        </span>
                      )}
                      {pos.discipline_alert === 'STOP_LOSS' && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
                          <AlertTriangle className="h-2.5 w-2.5" />
                          触发止损
                        </span>
                      )}
                      {pos.discipline_alert === 'TAKE_PROFIT' && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                          🎯 触发止盈
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{pos.account_name}</span>
                      <span>·</span>
                      <span className="font-mono tabular-nums">仓位 {pos.weight_pct.toFixed(1)}%</span>
                      {pos.stop_loss_price && (
                        <span className="rounded bg-rose-50 px-1.5 py-0.2 font-mono text-[10px] text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">
                          止损 {pos.stop_loss_price}
                        </span>
                      )}
                      {pos.take_profit_price && (
                        <span className="rounded bg-emerald-50 px-1.5 py-0.2 font-mono text-[10px] text-emerald-600 dark:bg-emerald-500/10 dark:text-emerald-300">
                          止盈 {pos.take_profit_price}
                        </span>
                      )}
                      {pos.dividend_yield_pct && pos.dividend_yield_pct > 0 && (
                        <span className="rounded bg-amber-50 px-1.5 py-0.2 font-mono text-[10px] text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
                          股息 {pos.dividend_yield_pct.toFixed(2)}%
                        </span>
                      )}
                    </div>
                    {pos.thesis_note && (
                      <div className="mt-1 truncate text-[11px] text-slate-400 dark:text-slate-500">
                        纪律：{pos.thesis_note}
                      </div>
                    )}
                  </div>

                  <div className="text-right">
                    <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                      {formatMoney(pos.market_value_cny, 'CNY', settings.privacy_mode)}
                    </div>
                    <div
                      className={`font-mono text-xs font-medium tabular-nums ${pnlColorClass(
                        pos.unrealized_pnl_cny,
                        settings.color_scheme
                      )}`}
                    >
                      {formatMoney(pos.unrealized_pnl_cny, 'CNY', settings.privacy_mode, true)} (
                      {formatPct(pos.pnl_pct)})
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px] text-slate-500 dark:border-[#242E42]/80 dark:text-slate-400">
                  <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono tabular-nums">
                    <span>数量 {pos.quantity}</span>
                    <span>
                      现价 {pos.last_price} ({formatPct(pos.price_change_pct)})
                    </span>
                    <span>
                      {settings.cost_method === 'DILUTED' ? '摊薄成本' : '均价'} {pos.display_cost}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => openDisciplineModal(pos)}
                      className="flex items-center gap-1 rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
                    >
                      <ShieldAlert className="h-3 w-3" />
                      纪律
                    </button>
                    <button
                      onClick={() => onReconcileClick(pos)}
                      className="flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-amber-50 hover:text-amber-700 dark:bg-[#1B2335] dark:text-slate-200 dark:hover:bg-amber-500/20 dark:hover:text-amber-300"
                    >
                      <SlidersHorizontal className="h-3 w-3" />
                      平账
                    </button>
                  </div>
                </div>
              </div>
            ))}

            {filteredPositions.length === 0 && (
              <div className="rounded-2xl border border-dashed border-slate-300 py-12 text-center text-xs text-slate-500 dark:border-[#242E42] dark:text-slate-400">
                当前分类暂无持仓，点击底部「+」按钮快速录入或导入账单
              </div>
            )}
          </div>
          {editingDiscipline && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
              <form
                onSubmit={handleSaveDiscipline}
                className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-xl dark:border-[#242E42] dark:bg-[#131926]"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      交易纪律与分红设置 · {editingDiscipline.name}
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      币种 {editingDiscipline.currency} · 当前价{' '}
                      {formatUnitPrice(editingDiscipline.last_price, editingDiscipline.currency)} · 成本{' '}
                      {formatUnitPrice(editingDiscipline.display_cost, editingDiscipline.currency)}（留空表示不设）
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingDiscipline(null)}
                    className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1B2335]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {disciplineErr && (
                  <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                    {disciplineErr}
                  </div>
                )}

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <label className="block text-xs">
                    <span className="font-medium text-rose-600 dark:text-rose-400">
                      失效止损价 ({editingDiscipline.currency})
                    </span>
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      value={slInput}
                      onChange={(e) => setSlInput(e.target.value)}
                      placeholder="跌破则提醒止损"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-rose-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                    />
                  </label>
                  <label className="block text-xs">
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">
                      高抛止盈价 ({editingDiscipline.currency})
                    </span>
                    <input
                      type="number"
                      step="any"
                      min="0.0001"
                      value={tpInput}
                      onChange={(e) => setTpInput(e.target.value)}
                      placeholder="突破则提醒高抛"
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-emerald-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                    />
                  </label>
                </div>

                <label className="mt-3 block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    参考每股年分红 ({editingDiscipline.currency}，用于龟龟穿透回报率)
                  </span>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={divInput}
                    onChange={(e) => setDivInput(e.target.value)}
                    placeholder={
                      editingDiscipline.annual_dividend && editingDiscipline.custom_annual_dividend == null
                        ? `当前默认 ${editingDiscipline.annual_dividend}（留空沿用默认，填 0 表示停发）`
                        : '如 2.00，留空使用系统默认，填 0 表示停发分红'
                    }
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                  />
                </label>

                <label className="mt-3 block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">
                    买入核心逻辑 & 失效条件（宗主铁律：先写失效条件）
                  </span>
                  <textarea
                    rows={3}
                    value={thesisInput}
                    onChange={(e) => setThesisInput(e.target.value)}
                    placeholder="例：高股息防御底仓；若年度分红率下调或跌破止损线无条件减仓"
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
                  />
                </label>

                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingDiscipline(null)}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-[#242E42] dark:text-slate-300 dark:hover:bg-[#1B2335]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={savingDiscipline}
                    className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
                  >
                    {savingDiscipline ? '保存中...' : '保存纪律'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-3">
          {/* Account Toolbar: Sort & Archived Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 shadow-sm dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300">
              <ArrowUpDown className="h-3.5 w-3.5 text-slate-400" />
              <select
                value={accountSort}
                onChange={(e) => handleAccountSortChange(e.target.value)}
                className="bg-transparent text-xs font-medium text-slate-700 outline-none dark:text-slate-200"
              >
                <option value="value_desc">资产从高到低</option>
                <option value="value_asc">资产从低到高</option>
                <option value="pnl_desc">累计收益从高到低</option>
                <option value="pnl_asc">累计收益从低到高</option>
                <option value="return_desc">收益率从高到低</option>
                <option value="name_asc">名称排序</option>
              </select>
            </label>

            {archivedAccounts.length > 0 && (
              <button
                type="button"
                onClick={toggleShowArchived}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  showArchived
                    ? 'border-amber-500/40 bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                    : 'border-slate-200 bg-white text-slate-500 hover:text-slate-800 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {showArchived ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                <span>
                  {showArchived
                    ? `已显示归档账户 (${archivedAccounts.length})`
                    : `显示已归档 (${archivedAccounts.length})`}
                </span>
              </button>
            )}
          </div>

          {showAddAcc && (
            <form
              onSubmit={handleAddAccount}
              className="space-y-3 rounded-2xl border border-amber-500/40 bg-white p-4 shadow-sm dark:bg-[#131926]"
            >
              <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">新建投资账户</div>
              <input
                value={accName}
                onChange={(e) => setAccName(e.target.value)}
                placeholder="账户名称（如：东方财富A股 / OKX合约）"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
                required
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={accType}
                  onChange={(e) => setAccType(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-900 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
                >
                  <option value="A_STOCK">A股证券</option>
                  <option value="OTC_FUND">场外基金</option>
                  <option value="HK_US">港美股</option>
                  <option value="CRYPTO_SPOT">加密现货</option>
                  <option value="CRYPTO_FUTURES">加密合约</option>
                  <option value="ONCHAIN">链上钱包</option>
                  <option value="CASH">现金池</option>
                </select>
                <select
                  value={accCurrency}
                  onChange={(e) => setAccCurrency(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-900 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
                >
                  <option value="CNY">CNY</option>
                  <option value="USD">USD</option>
                  <option value="HKD">HKD</option>
                  <option value="USDT">USDT</option>
                </select>
                <select
                  value={accMode}
                  onChange={(e) => setAccMode(e.target.value as AccountItem['tracking_mode'])}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-900 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
                >
                  <option value="POSITION">L2 持仓校准</option>
                  <option value="SNAPSHOT">L1 净值快照</option>
                  <option value="LEDGER">L3 逐笔流水</option>
                </select>
              </div>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={accInitVal}
                onChange={(e) => setAccInitVal(e.target.value)}
                placeholder={accMode === 'SNAPSHOT' ? '当前账户总资产（原币种）' : '初始可用现金余额（可选）'}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddAcc(false)}
                  className="rounded-xl bg-slate-100 px-4 py-2 text-xs text-slate-600 dark:bg-[#1B2335] dark:text-slate-300"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950"
                >
                  创建账户
                </button>
              </div>
            </form>
          )}

          {activeAccounts.map((acc) => (
            <div
              key={acc.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/50 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {acc.name}
                    </span>
                    <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-[#1B2335] dark:text-amber-400">
                      {TRACKING_MODE_LABELS[acc.tracking_mode]}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    本位币 {acc.base_currency} ·{' '}
                    {acc.tracking_mode === 'SNAPSHOT'
                      ? `快照余额 ${formatMoney(acc.snapshot_value, acc.base_currency, settings.privacy_mode)}`
                      : `${acc.position_count} 个标的 · 可用现金 ${formatMoney(
                          acc.cash_balance,
                          acc.base_currency,
                          settings.privacy_mode
                        )}`}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-mono text-sm font-semibold text-slate-900 tabular-nums dark:text-white">
                    {formatMoney(acc.total_value_cny, 'CNY', settings.privacy_mode)}
                  </div>
                  <div className="mt-1 flex items-center justify-end gap-1.5">
                    {acc.tracking_mode === 'SNAPSHOT' && (
                      <button
                        onClick={onSnapshotClick}
                        className="rounded-lg bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-100 dark:bg-amber-500/15 dark:text-amber-400 dark:hover:bg-amber-500/25"
                      >
                        更新快照
                      </button>
                    )}
                    <button
                      onClick={() => onToggleArchive(acc)}
                      className="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500 hover:text-slate-800 dark:bg-[#1B2335] dark:text-slate-400 dark:hover:text-slate-200"
                      title="归档该渠道"
                    >
                      <Archive className="h-3 w-3" />
                      归档
                    </button>
                  </div>
                </div>
              </div>
              {acc.total_deposit_cny > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-100 pt-2 font-mono text-[11px] text-slate-500 tabular-nums dark:border-[#242E42]/80 dark:text-slate-400">
                  <span>投入 {formatMoney(acc.total_deposit_cny, 'CNY', settings.privacy_mode)}</span>
                  <span>转出 {formatMoney(acc.total_withdraw_cny, 'CNY', settings.privacy_mode)}</span>
                  <span className={pnlColorClass(acc.account_pnl_cny, settings.color_scheme)}>
                    收益 {formatMoney(acc.account_pnl_cny, 'CNY', settings.privacy_mode, true)} (
                    {formatPct(acc.account_return_pct)})
                  </span>
                </div>
              )}
              {acc.note && <div className="mt-2 text-[11px] text-slate-500">{acc.note}</div>}
            </div>
          ))}

          {archivedAccounts.length > 0 && showArchived && (
            <div className="pt-2">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                <Archive className="h-3.5 w-3.5" />
                <span>已归档渠道（{archivedAccounts.length}）</span>
              </div>

              <div className="space-y-2.5">
                {archivedAccounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="rounded-2xl border border-slate-200/80 bg-slate-50/90 p-4 dark:border-[#242E42]/80 dark:bg-[#131926]/60"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                              {acc.name}
                            </span>
                            <span className="rounded-md bg-slate-200/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-[#1B2335] dark:text-slate-400">
                              已归档
                            </span>
                          </div>
                          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                            <span>投入 {formatMoney(acc.total_deposit_cny, 'CNY', settings.privacy_mode)}</span>
                            <span>转出 {formatMoney(acc.total_withdraw_cny, 'CNY', settings.privacy_mode)}</span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div
                            className={`font-mono text-sm font-semibold tabular-nums ${pnlColorClass(
                              acc.account_pnl_cny,
                              settings.color_scheme
                            )}`}
                          >
                            {formatMoney(acc.account_pnl_cny, 'CNY', settings.privacy_mode, true)}
                          </div>
                          <div
                            className={`font-mono text-[11px] tabular-nums ${pnlColorClass(
                              acc.account_return_pct,
                              settings.color_scheme
                            )}`}
                          >
                            结清 {formatPct(acc.account_return_pct)}
                          </div>
                          <button
                            onClick={() => onToggleArchive(acc)}
                            className="mt-1 inline-flex items-center gap-1 rounded-lg bg-white px-2 py-0.5 text-[10px] text-slate-500 shadow-sm hover:text-slate-800 dark:bg-[#1B2335] dark:text-slate-400"
                          >
                            <ArchiveRestore className="h-3 w-3" />
                            恢复活跃
                          </button>
                        </div>
                      </div>
                    {acc.note && <div className="mt-2 text-[11px] text-slate-400">{acc.note}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

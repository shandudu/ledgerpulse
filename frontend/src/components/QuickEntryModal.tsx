import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { api } from '../api';
import { AccountItem, PositionItem } from '../types';

interface Props {
  open: boolean;
  initialTab: 'tx' | 'reconcile' | 'snapshot';
  accounts: AccountItem[];
  prefillPosition: PositionItem | null;
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

export const QuickEntryModal: React.FC<Props> = ({
  open,
  initialTab,
  accounts,
  prefillPosition,
  onClose,
  onSuccess,
}) => {
  const activeAccounts = accounts.filter((a) => !a.is_archived);
  const selectableAccounts = activeAccounts.length > 0 ? activeAccounts : accounts;

  const [tab, setTab] = useState<'tx' | 'reconcile' | 'snapshot'>(initialTab);
  const [accountId, setAccountId] = useState<number>(selectableAccounts[0]?.id || 0);
  const [txType, setTxType] = useState('BUY');
  const [assetClass, setAssetClass] = useState('A_STOCK');
  const [market, setMarket] = useState('CN');
  const [currency, setCurrency] = useState('CNY');
  const [symbol, setSymbol] = useState('');
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [price, setPrice] = useState('');
  const [fee, setFee] = useState('0');
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState('');

  const [snapMap, setSnapMap] = useState<Record<number, string>>({});
  const [flowType, setFlowType] = useState('DEPOSIT');
  const [flowAmount, setFlowAmount] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setError('');
    if (prefillPosition) {
      setAccountId(prefillPosition.account_id);
      setSymbol(prefillPosition.symbol);
      setName(prefillPosition.name);
      setAssetClass(prefillPosition.asset_class);
      setMarket(prefillPosition.market);
      setCurrency(prefillPosition.currency);
      setQuantity(String(prefillPosition.quantity));
      setPrice(String(prefillPosition.avg_cost));
      setNote('');
    } else {
      setSymbol('');
      setName('');
      setQuantity('');
      setPrice('');
      setFee('0');
      setNote('');
      if (selectableAccounts.length > 0 && !selectableAccounts.some((a) => a.id === accountId)) {
        setAccountId(selectableAccounts[0].id);
      }
    }
    const initSnaps: Record<number, string> = {};
    accounts.forEach((a) => {
      initSnaps[a.id] = String(a.tracking_mode === 'SNAPSHOT' ? a.snapshot_value : a.cash_balance);
    });
    setSnapMap(initSnaps);
  }, [open, initialTab, prefillPosition, accounts]);

  if (!open) return null;

  const inputCls =
    'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white';

  const handleLookup = async () => {
    if (!symbol.trim()) return;
    setLookingUp(true);
    setError('');
    try {
      const res = await api.lookupQuote(symbol.trim(), market, assetClass);
      setName(res.name);
      setPrice(String(res.price));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : '查行情失败');
    } finally {
      setLookingUp(false);
    }
  };

  const handleSubmitTx = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const qty = parseFloat(quantity) || 0;
      const prc = parseFloat(price) || 0;
      if (tab === 'reconcile') {
        await api.reconcilePosition({
          account_id: accountId,
          symbol: symbol.trim().toUpperCase(),
          name: name.trim() || symbol.trim().toUpperCase(),
          asset_class: assetClass,
          market,
          currency,
          quantity: qty,
          avg_cost: prc,
          note: note.trim() || undefined,
        });
        onSuccess('持仓已校准并更新平账记录');
      } else {
        const isFutures = txType === 'FUTURES_PNL';
        await api.createTransaction({
          account_id: accountId,
          symbol: isFutures ? null : symbol.trim().toUpperCase() || null,
          name: isFutures ? null : name.trim() || symbol.trim().toUpperCase() || null,
          asset_class: assetClass,
          market,
          currency,
          tx_type: txType,
          quantity: isFutures ? 1 : qty,
          price: prc,
          amount: isFutures ? prc : qty * prc,
          fee: parseFloat(fee) || 0,
          note: note.trim() || undefined,
        });
        onSuccess('已记入交易流水');
      }
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : '提交失败');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveSnapshots = async () => {
    setLoading(true);
    setError('');
    try {
      const items = accounts
        .filter((a) => a.tracking_mode === 'SNAPSHOT')
        .map((a) => ({
          account_id: a.id,
          total_value_native: parseFloat(snapMap[a.id]) || 0,
        }));
      if (items.length > 0) {
        await api.checkinSnapshots(items);
      }
      if (parseFloat(flowAmount) > 0) {
        await api.createCashflow({
          account_id: accountId,
          flow_type: flowType,
          amount: parseFloat(flowAmount),
          note: note.trim() || '快捷出入金记录',
        });
        setFlowAmount('');
      }
      onSuccess('账户快照与出入金已更新');
      onClose();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : '更新失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-sm sm:items-center">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-t-3xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-[#242E42] dark:bg-[#131926] sm:rounded-3xl">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">快捷记账中心</h3>
          <button
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-500 hover:text-slate-900 dark:bg-[#1B2335] dark:text-slate-300 dark:hover:text-white"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3-Mode Tabs */}
        <div className="mt-4 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-[#0B0F19]">
          {[
            { id: 'tx', label: 'L3 记流水' },
            { id: 'reconcile', label: 'L2 平账校准' },
            { id: 'snapshot', label: 'L1 快照/出入金' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as 'tx' | 'reconcile' | 'snapshot')}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                tab === t.id
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-600 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300">
            {error}
          </div>
        )}

        {tab === 'snapshot' ? (
          <div className="mt-4 space-y-4">
            <div>
              <div className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                L1 快照账户余额打卡
              </div>
              <div className="space-y-2">
                {selectableAccounts
                  .filter((a) => a.tracking_mode === 'SNAPSHOT')
                  .map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-[#242E42] dark:bg-[#0B0F19]"
                    >
                      <div className="text-xs">
                        <div className="font-medium text-slate-900 dark:text-white">{a.name}</div>
                        <div className="text-[11px] text-slate-500">原币种: {a.base_currency}</div>
                      </div>
                      <input
                        type="number"
                        inputMode="decimal"
                        step="any"
                        value={snapMap[a.id] ?? ''}
                        onChange={(e) => setSnapMap((prev) => ({ ...prev, [a.id]: e.target.value }))}
                        className="w-32 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-right font-mono text-sm text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                      />
                    </div>
                  ))}
                {selectableAccounts.filter((a) => a.tracking_mode === 'SNAPSHOT').length === 0 && (
                  <div className="text-xs text-slate-500">暂无活跃 L1 快照模式账户，可在持仓页新建</div>
                )}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4 dark:border-[#242E42]">
              <div className="mb-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                记录出入金（不影响 TWR 真实收益率）
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(Number(e.target.value))}
                  className={inputCls}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                <select value={flowType} onChange={(e) => setFlowType(e.target.value)} className={inputCls}>
                  <option value="DEPOSIT">入金 / 转入本金</option>
                  <option value="WITHDRAW">出金 / 提现</option>
                </select>
              </div>
              <input
                type="number"
                inputMode="decimal"
                step="any"
                value={flowAmount}
                onChange={(e) => setFlowAmount(e.target.value)}
                placeholder="出入金金额（可选，留空则只保存快照）"
                className={`mt-2 font-mono text-sm ${inputCls}`}
              />
            </div>

            <button
              onClick={handleSaveSnapshots}
              disabled={loading}
              className="w-full min-h-[44px] rounded-xl bg-amber-500 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {loading ? '保存中...' : '保存打卡'}
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmitTx} className="mt-4 space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">所属账户</label>
                <select
                  value={accountId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setAccountId(id);
                    const acc = accounts.find((a) => a.id === id);
                    if (acc) setCurrency(acc.base_currency);
                  }}
                  className={inputCls}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>

              {tab === 'tx' ? (
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">交易类型</label>
                  <select value={txType} onChange={(e) => setTxType(e.target.value)} className={inputCls}>
                    <option value="BUY">买入 / 申购 / 定投</option>
                    <option value="SELL">卖出 / 赎回</option>
                    <option value="DIVIDEND">分红派息</option>
                    <option value="STAKING">质押 / 理财生息</option>
                    <option value="AIRDROP">空投（零成本）</option>
                    <option value="FUTURES_PNL">合约已实现盈亏</option>
                  </select>
                </div>
              ) : (
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">资产大类</label>
                  <select
                    value={assetClass}
                    onChange={(e) => {
                      const v = e.target.value;
                      setAssetClass(v);
                      if (v === 'CRYPTO_SPOT') {
                        setMarket('CRYPTO');
                        setCurrency('USDT');
                      } else if (v === 'HK_US') {
                        setMarket('US');
                        setCurrency('USD');
                      } else {
                        setMarket('CN');
                        setCurrency('CNY');
                      }
                    }}
                    className={inputCls}
                  >
                    <option value="A_STOCK">A股</option>
                    <option value="ETF">场内基金 (ETF/LOF)</option>
                    <option value="OTC_FUND">场外基金</option>
                    <option value="HK_US">港美股</option>
                    <option value="CRYPTO_SPOT">加密现货</option>
                  </select>
                </div>
              )}
            </div>

            {txType !== 'FUTURES_PNL' && (
              <>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">标的代码</label>
                    <div className="flex gap-1.5">
                      <input
                        value={symbol}
                        onChange={(e) => setSymbol(e.target.value)}
                        placeholder="如 600519 / 005827 / NVDA / BTC"
                        className={`font-mono ${inputCls}`}
                        required
                      />
                      <button
                        type="button"
                        onClick={handleLookup}
                        disabled={lookingUp}
                        className="flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs text-amber-700 hover:border-amber-500/50 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-amber-400"
                      >
                        <Search className="h-3.5 w-3.5" />
                        {lookingUp ? '...' : '查价'}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">市场</label>
                    <select value={market} onChange={(e) => setMarket(e.target.value)} className={inputCls}>
                      <option value="CN">A股/基金</option>
                      <option value="US">美股</option>
                      <option value="HK">港股</option>
                      <option value="CRYPTO">加密</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">标的名称</label>
                  <input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="点击「查价」可自动填入"
                    className={inputCls}
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2">
              {txType !== 'FUTURES_PNL' && (
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    {tab === 'reconcile' ? '当前实际持有数量' : '成交数量 / 份额'}
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className={`font-mono text-sm ${inputCls}`}
                    required
                  />
                </div>
              )}
              <div className={txType === 'FUTURES_PNL' ? 'col-span-2' : ''}>
                <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                  {txType === 'FUTURES_PNL'
                    ? `盈亏金额 (${currency}，亏损填负数)`
                    : tab === 'reconcile'
                    ? `当前持仓成本价 (${currency})`
                    : `成交单价 (${currency})`}
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className={`font-mono text-sm ${inputCls}`}
                  required
                />
              </div>
            </div>

            {tab === 'tx' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">
                    手续费 / 资金费
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="any"
                    value={fee}
                    onChange={(e) => setFee(e.target.value)}
                    className={`font-mono ${inputCls}`}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">币种</label>
                  <select value={currency} onChange={(e) => setCurrency(e.target.value)} className={inputCls}>
                    <option value="CNY">CNY</option>
                    <option value="USD">USD</option>
                    <option value="HKD">HKD</option>
                    <option value="USDT">USDT</option>
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] text-slate-500 dark:text-slate-400">复盘备注（可选）</label>
              <input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="如：按计划定投 / 回调加仓 / 校准碎股误差"
                className={inputCls}
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[44px] rounded-xl bg-amber-500 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {loading ? '提交中...' : tab === 'reconcile' ? '确认一键平账' : '确认入账'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};

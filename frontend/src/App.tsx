import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Briefcase,
  LayoutDashboard,
  Moon,
  Plus,
  Radar,
  Settings,
  Sun,
} from 'lucide-react';
import { api } from './api';
import { AppSettings, DashboardData, PositionItem, TransactionItem } from './types';
import { OverviewTab } from './components/OverviewTab';
import { HoldingsTab } from './components/HoldingsTab';
import { WatchlistTab } from './components/WatchlistTab';
import { AnalyticsTab } from './components/AnalyticsTab';
import { ResearchTab } from './components/ResearchTab';
import { SettingsTab } from './components/SettingsTab';
import { QuickEntryModal } from './components/QuickEntryModal';

type TabKey = 'overview' | 'holdings' | 'watchlist' | 'analytics' | 'research' | 'settings';

export function App() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [data, setData] = useState<DashboardData | null>(null);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [watchBadge, setWatchBadge] = useState<{ highlight: number; triggered: number }>({
    highlight: 0,
    triggered: 0,
  });

  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'tx' | 'reconcile' | 'snapshot'>('tx');
  const [prefillPos, setPrefillPos] = useState<PositionItem | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2800);
  };

  const loadAll = useCallback(async () => {
    try {
      const [dash, txs] = await Promise.all([api.getDashboard(), api.getTransactions()]);
      setData(dash);
      setTransactions(txs);
      api
        .getWatchlist(false)
        .then((wl) =>
          setWatchBadge({
            highlight: wl.highlight_count ?? wl.triggered_count,
            triggered: wl.triggered_count,
          })
        )
        .catch(() => {});
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const theme = data?.settings.theme ?? 'light';

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'dark' ? '#0B0F19' : '#F4F6FA');
    }
  }, [theme]);

  const handleRefreshQuotes = async () => {
    setRefreshing(true);
    try {
      const res = await api.refreshQuotes();
      await loadAll();
      showToast(`行情已更新（成功 ${res.updated} 个标的）`);
    } catch {
      showToast('行情更新失败，请检查网络');
    } finally {
      setRefreshing(false);
    }
  };

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    await api.updateSettings(patch);
    await loadAll();
  };

  const toggleTheme = () => {
    handleUpdateSettings({ theme: theme === 'dark' ? 'light' : 'dark' });
  };

  const openQuickEntry = (initial: 'tx' | 'reconcile' | 'snapshot', pos: PositionItem | null = null) => {
    setPrefillPos(pos);
    setModalTab(initial);
    setModalOpen(true);
  };

  if (loading || !data) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F4F6FA] text-slate-600 dark:bg-[#0B0F19] dark:text-slate-300">
        <div className="flex items-center gap-2 text-sm">
          <Activity className="h-5 w-5 animate-pulse text-amber-500" />
          正在加载 LedgerPulse 资产数据...
        </div>
      </div>
    );
  }

  const navItems: { id: TabKey; label: string; icon: React.ReactNode; badge?: number; badgeTriggered?: boolean }[] = [
    { id: 'overview', label: '总览', icon: <LayoutDashboard className="h-5 w-5" /> },
    { id: 'holdings', label: '持仓', icon: <Briefcase className="h-5 w-5" /> },
    {
      id: 'watchlist',
      label: '自选',
      icon: <Radar className="h-5 w-5" />,
      badge: watchBadge.highlight,
      badgeTriggered: watchBadge.triggered > 0,
    },
    { id: 'analytics', label: '复盘', icon: <BarChart3 className="h-5 w-5" /> },
    { id: 'research', label: '投研', icon: <BookOpen className="h-5 w-5" /> },
    { id: 'settings', label: '我的', icon: <Settings className="h-5 w-5" /> },
  ];

  return (
    <div className="min-h-screen bg-[#F4F6FA] text-slate-900 transition-colors dark:bg-[#0B0F19] dark:text-slate-50 md:flex">
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden md:sticky md:top-0 md:flex md:h-screen md:w-60 md:shrink-0 md:flex-col md:border-r md:border-slate-200 md:bg-white md:p-4 dark:md:border-[#242E42] dark:md:bg-[#0E1320]">
        <div className="flex items-center justify-between px-2 py-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500 text-slate-950 shadow-sm shadow-amber-500/20">
              <Activity className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white">
                LedgerPulse
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">多资产投资记账</div>
            </div>
          </div>
        </div>

        <button
          onClick={() => openQuickEntry('tx')}
          className="mt-5 flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-amber-500 text-xs font-semibold text-slate-950 shadow-sm shadow-amber-500/20 transition hover:bg-amber-400"
        >
          <Plus className="h-4 w-4" />
          快捷记账 / 平账
        </button>

        <nav className="mt-6 flex-1 space-y-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                tab === item.id
                  ? 'bg-amber-50 text-amber-700 dark:bg-[#1B2335] dark:text-amber-400'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-[#131926] dark:hover:text-slate-100'
              }`}
            >
              <span className="flex items-center gap-3">
                {item.icon}
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                    item.badgeTriggered
                      ? 'bg-emerald-500 text-white'
                      : 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        {/* Bottom Theme Switcher in Sidebar */}
        <button
          onClick={toggleTheme}
          className="mt-auto flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300 dark:hover:bg-[#1B2335]"
        >
          <span className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" />
            ) : (
              <Moon className="h-4 w-4 text-slate-500" />
            )}
            {theme === 'dark' ? '切换白天模式' : '切换暗黑模式'}
          </span>
          <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-slate-500 shadow-sm dark:bg-[#0B0F19] dark:text-slate-400">
            {theme === 'dark' ? '暗黑' : '白天'}
          </span>
        </button>
      </aside>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pb-24 pt-4 md:px-8 md:pb-10 md:pt-6">
        {/* Mobile Top Bar */}
        <header className="mb-4 flex items-center justify-between md:hidden">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500 text-slate-950">
              <Activity className="h-4 w-4" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900 dark:text-white">
              LedgerPulse
            </span>
          </div>
          <button
            onClick={toggleTheme}
            className="flex h-8 items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 text-[11px] font-medium text-slate-600 shadow-sm dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-300"
            aria-label="切换明暗主题"
          >
            {theme === 'dark' ? <Sun className="h-3.5 w-3.5 text-amber-400" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{theme === 'dark' ? '白天' : '暗黑'}</span>
          </button>
        </header>

        {tab === 'overview' && (
          <OverviewTab
            data={data}
            refreshing={refreshing}
            onRefreshQuotes={handleRefreshQuotes}
            onUpdateSettings={handleUpdateSettings}
            onOpenQuickEntry={(t) => openQuickEntry(t)}
          />
        )}
        {tab === 'holdings' && (
          <HoldingsTab
            data={data}
            onReconcileClick={(pos) => openQuickEntry('reconcile', pos)}
            onSnapshotClick={() => openQuickEntry('snapshot')}
            onCreateAccount={async (payload) => {
              await api.createAccount(payload);
              await loadAll();
              showToast('已新建投资账户');
            }}
            onToggleArchive={async (acc) => {
              if (!acc.is_archived && (acc.position_count > 0 || Math.abs(acc.total_value_cny) > 1)) {
                const ok = window.confirm(
                  `账户「${acc.name}」当前仍有持仓或余额（约 ¥${acc.total_value_cny.toLocaleString('zh-CN')}）。归档后将从总资产与活跃持仓列表中隐藏，确认继续归档吗？`
                );
                if (!ok) return;
              }
              await api.updateAccount(acc.id, { is_archived: !acc.is_archived });
              await loadAll();
              showToast(acc.is_archived ? `已恢复「${acc.name}」为活跃渠道` : `已归档「${acc.name}」`);
            }}
            onSaveDiscipline={async (posId, payload) => {
              await api.updatePositionDiscipline(posId, payload);
              await loadAll();
              showToast('已保存持仓纪律与分红参数');
            }}
          />
        )}
        {tab === 'watchlist' && (
          <WatchlistTab
            data={data}
            onToast={showToast}
            onBadgeChange={(highlight, triggered) => setWatchBadge({ highlight, triggered })}
          />
        )}
        {tab === 'analytics' && (
          <AnalyticsTab data={data} transactions={transactions} onRefreshDashboard={loadAll} />
        )}
        {tab === 'research' && <ResearchTab data={data} onToast={showToast} />}
        {tab === 'settings' && (
          <SettingsTab
            data={data}
            onUpdateSettings={handleUpdateSettings}
            onReload={async (msg) => {
              await loadAll();
              showToast(msg);
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation (6 Tabs + 1 Center CTA = 7 cols) */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md dark:border-[#242E42] dark:bg-[#0E1320]/95 md:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-7 items-center px-1 py-2">
          {navItems.slice(0, 3).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`relative flex flex-col items-center gap-1 py-1 text-[10px] font-medium ${
                tab === item.id ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge > 0 && (
                <span
                  className={`absolute right-1.5 top-0.5 h-2 w-2 rounded-full ${
                    item.badgeTriggered ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                />
              )}
            </button>
          ))}

          <div className="flex justify-center">
            <button
              onClick={() => openQuickEntry('tx')}
              className="-mt-6 flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/30 transition active:scale-95"
              aria-label="快捷记账"
            >
              <Plus className="h-5 w-5 stroke-[2.5]" />
            </button>
          </div>

          {navItems.slice(3).map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className={`flex flex-col items-center gap-1 py-1 text-[10px] font-medium ${
                tab === item.id ? 'text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </nav>

      {/* Quick Entry Bottom Sheet */}
      <QuickEntryModal
        open={modalOpen}
        initialTab={modalTab}
        accounts={data.accounts}
        prefillPosition={prefillPos}
        onClose={() => setModalOpen(false)}
        onSuccess={async (msg) => {
          await loadAll();
          showToast(msg);
        }}
      />

      {/* Toast */}
      {toast && (
        <div className="fixed left-1/2 top-5 z-50 -translate-x-1/2 rounded-xl border border-amber-500/40 bg-white px-4 py-2.5 text-xs font-medium text-amber-700 shadow-lg dark:bg-[#131926] dark:text-amber-300">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;

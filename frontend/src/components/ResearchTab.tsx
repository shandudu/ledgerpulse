import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  BookOpen,
  FileText,
  FolderSync,
  PlusCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  CheckCircle2,
  X,
} from 'lucide-react';
import { api } from '../api';
import { DashboardData } from '../types';
import { formatPct, pnlColorClass } from '../utils/format';

interface Props {
  data: DashboardData;
  onToast: (msg: string) => void;
}

type SchoolKey = 'sanxiuzong' | 'turtle';
type SubTab = 'search' | 'stock' | 'watch' | 'add' | 'reports';

export const ResearchTab: React.FC<Props> = ({ data, onToast }) => {
  const [school, setSchool] = useState<SchoolKey>('sanxiuzong');
  const [subTab, setSubTab] = useState<SubTab>('watch');
  const [overview, setOverview] = useState<Awaited<ReturnType<typeof api.getResearchOverview>> | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);

  // Search state
  const [query, setQuery] = useState('');
  const [libraryId, setLibraryId] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<Awaited<ReturnType<typeof api.searchResearch>>['items']>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [recentDocs, setRecentDocs] = useState<Awaited<ReturnType<typeof api.getResearchDocuments>>['items']>([]);
  const [docGroups, setDocGroups] = useState<
    Awaited<ReturnType<typeof api.getResearchLibraryTree>>['groups']
  >([]);
  const [openGroupKeys, setOpenGroupKeys] = useState<Record<string, boolean>>({
    sanxiuzong: true,
    turtle: true,
    project: false,
  });
  const [showAllDocGroups, setShowAllDocGroups] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<{
    file_name: string;
    rel_path: string;
    ext: string;
    content: string;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  // Add note state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteTags, setNoteTags] = useState('');
  const [noteDate, setNoteDate] = useState(new Date().toISOString().slice(0, 10));
  const [noteLibraryId, setNoteLibraryId] = useState<number>(1);
  const [noteContent, setNoteContent] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [scanning, setScanning] = useState(false);

  // Reports state
  const [reports, setReports] = useState<Awaited<ReturnType<typeof api.getResearchReports>>['items']>([]);
  const [activeReport, setActiveReport] = useState<Awaited<ReturnType<typeof api.getResearchReportDetail>> | null>(
    null
  );
  const [loadingReport, setLoadingReport] = useState(false);

  // THS Stock Profile state
  const [stockQuery, setStockQuery] = useState('');
  const [loadingStock, setLoadingStock] = useState(false);
  const [stockProfile, setStockProfile] = useState<Awaited<ReturnType<typeof api.getStockProfile>> | null>(null);

  // Watchlist & Alert Monitor state
  const [watchlist, setWatchlist] = useState<Awaited<ReturnType<typeof api.getWatchlist>> | null>(null);
  const [loadingWatch, setLoadingWatch] = useState(false);
  const [showAddWatch, setShowAddWatch] = useState(false);
  const [wSymbol, setWSymbol] = useState('');
  const [wName, setWName] = useState('');
  const [wType, setWType] = useState('A_STOCK');
  const [wDir, setWDir] = useState('BELOW');
  const [wTarget, setWTarget] = useState('');
  const [wStatus, setWStatus] = useState('继续等待');
  const [wNote, setWNote] = useState('');

  const STATUS_OPTIONS = ['可买一手观察', '继续等待', '已有底仓·等加仓', '持有观望'] as const;

  const cycleWatchStatus = async (item: { id: number; status_tag?: string }) => {
    const cur = item.status_tag || '继续等待';
    const idx = STATUS_OPTIONS.indexOf(cur as (typeof STATUS_OPTIONS)[number]);
    const next = STATUS_OPTIONS[(idx + 1) % STATUS_OPTIONS.length];
    try {
      await api.patchWatchItem(item.id, { status_tag: next });
      await loadWatchlist(false);
      onToast(`状态已切换为「${next}」`);
    } catch {
      onToast('更新状态失败');
    }
  };

  const schoolName = school === 'sanxiuzong' ? '散修宗' : '龟龟框架';
  const sanxiuzongLibId = useMemo(() => {
    const lib = overview?.libraries.find((l) => l.name === '散修宗');
    return lib ? lib.id : 1;
  }, [overview]);
  const turtleLibId = useMemo(() => {
    const lib = overview?.libraries.find((l) => l.name.includes('史诗级韭菜'));
    return lib ? lib.id : 4;
  }, [overview]);
  const activeLibId = school === 'sanxiuzong' ? sanxiuzongLibId : turtleLibId;

  const loadWatchlist = useCallback(
    async (refresh = false) => {
      setLoadingWatch(true);
      try {
        const res = await api.getWatchlist(refresh, schoolName);
        setWatchlist(res);
      } catch {
        // ignore
      } finally {
        setLoadingWatch(false);
      }
    },
    [schoolName]
  );

  useEffect(() => {
    loadWatchlist(false);
  }, [loadWatchlist]);

  const handleAddWatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = parseFloat(wTarget);
    if (!wSymbol.trim() || !wName.trim() || isNaN(target) || target <= 0) {
      onToast('请填写完整的代码、名称和有效目标价');
      return;
    }
    try {
      await api.createWatchItem({
        symbol: wSymbol.trim(),
        name: wName.trim(),
        asset_type: wType,
        school: school === 'sanxiuzong' ? '散修宗' : '龟龟框架',
        direction: wDir,
        target_price: target,
        status_tag: wStatus,
        note: wNote.trim() || undefined,
      });
      setWSymbol('');
      setWName('');
      setWTarget('');
      setWNote('');
      setShowAddWatch(false);
      await loadWatchlist(true);
      onToast('已添加目标点位监控');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '添加失败');
    }
  };

  const handleDeleteWatch = async (id: number) => {
    try {
      await api.deleteWatchItem(id);
      await loadWatchlist(false);
      onToast('已删除该条监控');
    } catch {
      onToast('删除失败');
    }
  };

  const aShareHoldings = useMemo(() => {
    const seen = new Set<string>();
    const list: { symbol: string; name: string }[] = [];
    for (const p of data.positions) {
      if (p.asset_class === 'A_STOCK' && !seen.has(p.symbol)) {
        seen.add(p.symbol);
        list.push({ symbol: p.symbol, name: p.name });
      }
    }
    return list;
  }, [data.positions]);

  const fetchStockProfile = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoadingStock(true);
    try {
      const res = await api.getStockProfile(trimmed);
      setStockProfile(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '查询失败');
    } finally {
      setLoadingStock(false);
    }
  };

  const loadOverviewAndDocs = useCallback(async () => {
    try {
      const [ov, tree] = await Promise.all([
        api.getResearchOverview(),
        api.getResearchLibraryTree(),
      ]);
      setOverview(ov);
      setDocGroups(tree.groups);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  const openDocPreview = async (relPath: string) => {
    setLoadingPreview(true);
    try {
      const res = await api.getResearchDocContent(relPath);
      setPreviewDoc(res);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '文档读取失败');
    } finally {
      setLoadingPreview(false);
    }
  };

  useEffect(() => {
    loadOverviewAndDocs();
  }, [loadOverviewAndDocs]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [docs, reps] = await Promise.all([
          api.getResearchDocuments(activeLibId, 12),
          api.getResearchReports(school),
        ]);
        if (!cancelled) {
          setRecentDocs(docs.items);
          setReports(reps.items);
          setActiveReport(null);
        }
      } catch (e) {
        console.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeLibId, school]);

  const holdingChips = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const p of data.positions) {
      const label = p.name.replace(/\(.*\)/g, '').trim() || p.symbol;
      if (!seen.has(label) && list.length < 10) {
        seen.add(label);
        list.push(label);
      }
    }
    return list;
  }, [data.positions]);

  const runSearch = async (q: string, libId: number | null = libraryId ?? activeLibId) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setSearching(true);
    setHasSearched(true);
    try {
      const res = await api.searchResearch(trimmed, libId, 24);
      setResults(res.items);
    } catch (e) {
      onToast(e instanceof Error ? e.message : '检索失败');
    } finally {
      setSearching(false);
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) {
      onToast('请填写标题和文字稿正文');
      return;
    }
    setSavingNote(true);
    try {
      await api.createResearchNote({
        title: noteTitle.trim(),
        content: noteContent.trim(),
        library_id: noteLibraryId,
        source_date: noteDate,
        tags: noteTags.trim() || undefined,
      });
      setNoteTitle('');
      setNoteTags('');
      setNoteContent('');
      await loadOverviewAndDocs();
      onToast('文字稿已沉淀并建入全文索引');
      setSubTab('search');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingNote(false);
    }
  };

  const handleScanNotes = async () => {
    setScanning(true);
    try {
      await api.scanResearchDir({ library_id: 1 });
      await loadOverviewAndDocs();
      onToast('已重新扫描并同步知识库索引');
    } catch (err) {
      onToast(err instanceof Error ? err.message : '扫描失败');
    } finally {
      setScanning(false);
    }
  };

  const openReport = async (id: number) => {
    setLoadingReport(true);
    try {
      const detail = await api.getResearchReportDetail(id);
      setActiveReport(detail);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '加载报告失败');
    } finally {
      setLoadingReport(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top School Switcher + Overview Strip */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">投研中心 · 独立流派</h2>
          </div>
          <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs dark:bg-[#0E1320]">
            <button
              type="button"
              onClick={() => {
                setSchool('sanxiuzong');
                setLibraryId(sanxiuzongLibId);
                setHasSearched(false);
                if (subTab !== 'stock' && subTab !== 'watch') setSubTab('watch');
              }}
              className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                school === 'sanxiuzong'
                  ? 'bg-amber-500 text-slate-950 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              散修宗体系
            </button>
            <button
              type="button"
              onClick={() => {
                setSchool('turtle');
                setLibraryId(turtleLibId);
                setHasSearched(false);
                if (subTab !== 'stock' && subTab !== 'watch') setSubTab('watch');
              }}
              className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                school === 'turtle'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              龟龟框架
            </button>
          </div>
        </div>

        {school === 'sanxiuzong' ? (
          <>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              独立流派 A：以 74 篇历史文字稿提炼的宏观周期、A 股量能线、筹码位置、财报五步法与止损纪律为核心。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">已索引文字稿</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingOverview ? '--' : overview?.document_count ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">全文检索切片</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingOverview ? '--' : (overview?.chunk_count ?? 0).toLocaleString()}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">沉淀研报档案</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingOverview ? '--' : overview?.report_count ?? 0}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-[#0E1320]">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">已归档公告</div>
                <div className="mt-1 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                  {loadingOverview ? '--' : overview?.filing_count ?? 0}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                {
                  id: 'watch' as SubTab,
                  label: `点位监控 (${watchlist?.items.length ?? 0})`,
                  icon: <Bell className="h-3.5 w-3.5" />,
                },
                { id: 'search' as SubTab, label: '散修宗文字稿检索', icon: <Search className="h-3.5 w-3.5" /> },
                { id: 'stock' as SubTab, label: '散修宗个股速诊', icon: <Activity className="h-3.5 w-3.5" /> },
                { id: 'add' as SubTab, label: '沉淀新文字稿', icon: <PlusCircle className="h-3.5 w-3.5" /> },
                { id: 'reports' as SubTab, label: `研报档案 (${reports.length})`, icon: <FileText className="h-3.5 w-3.5" /> },
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => setSubTab(item.id)}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    subTab === item.id
                      ? 'bg-amber-500 text-slate-950 shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-[#1B2335] dark:text-slate-300 dark:hover:bg-[#242E42]'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              独立流派 B（Turtle v2.0）：严格按「6 维商业定性（Greenwald 护城河）+ 穿透回报率 + 多方法估值（DCF/DDM/PE Band）+ 安全边际」评估，与散修宗完全独立。
            </p>
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl bg-emerald-50/70 p-3 dark:bg-emerald-500/10">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">定性框架</div>
                <div className="mt-1 text-xs font-bold text-emerald-900 dark:text-emerald-100">D1–D6 护城河</div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 p-3 dark:bg-emerald-500/10">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">定量核心</div>
                <div className="mt-1 text-xs font-bold text-emerald-900 dark:text-emerald-100">11 步穿透回报率</div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 p-3 dark:bg-emerald-500/10">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">估值引擎</div>
                <div className="mt-1 text-xs font-bold text-emerald-900 dark:text-emerald-100">DCF / DDM / 烟蒂</div>
              </div>
              <div className="rounded-xl bg-emerald-50/70 p-3 dark:bg-emerald-500/10">
                <div className="text-[11px] text-emerald-700 dark:text-emerald-300">工具箱状态</div>
                <div className="mt-1 inline-flex items-center gap-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {overview?.turtle_kit_ready ? '已就绪' : '检查中'}
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                {
                  id: 'watch' as SubTab,
                  label: `价位监控 (${watchlist?.items.length ?? 0})`,
                  icon: <Bell className="h-3.5 w-3.5" />,
                },
                { id: 'stock' as SubTab, label: '龟龟个股初筛', icon: <Activity className="h-3.5 w-3.5" /> },
                { id: 'search' as SubTab, label: '史诗级韭菜原稿检索', icon: <Search className="h-3.5 w-3.5" /> },
                { id: 'reports' as SubTab, label: `龟龟 SOP 与研报 (${reports.length})`, icon: <FileText className="h-3.5 w-3.5" /> },
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => setSubTab(item.id)}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                    subTab === item.id
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-[#1B2335] dark:text-slate-300 dark:hover:bg-[#242E42]'
                  }`}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* SubTab 1: Search */}
      {subTab === 'search' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              runSearch(query);
            }}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜观点、标的或关键词，如：招商银行、分红、黄金、比特币..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
            </div>
            <select
              value={libraryId ?? ''}
              onChange={(e) => {
                const next = e.target.value ? Number(e.target.value) : null;
                setLibraryId(next);
                if (query.trim()) runSearch(query, next);
              }}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-slate-200"
            >
              <option value="">全部资料库</option>
              {overview?.libraries.map((lib) => (
                <option key={lib.id} value={lib.id}>
                  {lib.name}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={searching}
              className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {searching ? '检索中...' : '检索'}
            </button>
          </form>

          {/* Holding quick chips */}
          {holdingChips.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                <Sparkles className="h-3 w-3 text-amber-500" />
                联动我的持仓：
              </span>
              {holdingChips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => {
                    setQuery(chip);
                    runSearch(chip);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 transition hover:border-amber-400 hover:text-amber-700 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300 dark:hover:text-amber-300"
                >
                  {chip}
                </button>
              ))}
            </div>
          )}

          {/* Results or recent documents */}
          {hasSearched ? (
            <div className="space-y-2.5 pt-2">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                共命中 <span className="font-mono font-semibold text-slate-900 dark:text-white">{results.length}</span> 条原文切片
              </div>
              {results.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400 dark:border-[#242E42]">
                  未找到包含「{query}」的文字稿片段，可以换个关键词试试
                </div>
              ) : (
                results.map((item) => (
                  <div
                    key={item.chunk_id}
                    className="rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-[#242E42] dark:bg-[#0E1320]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-900 dark:text-white">{item.title || item.file_name}</span>
                      <span className="font-mono text-slate-400">
                        {item.source_date || '未知日期'} · {item.locator}
                      </span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                      {item.content.length > 420 ? `${item.content.slice(0, 420)}...` : item.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="space-y-4 pt-2">
              {docGroups.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {showAllDocGroups
                        ? '全部体系与项目文档（点击可在线阅读）'
                        : `${school === 'sanxiuzong' ? '散修宗' : '史诗级韭菜 · 龟龟'}体系文档（点击可在线阅读）`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAllDocGroups((v) => !v)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 transition hover:border-amber-400 hover:text-amber-600 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-400"
                    >
                      {showAllDocGroups ? '仅看当前体系' : '查看项目/全部文档'}
                    </button>
                  </div>
                  {docGroups
                    .filter((grp) => {
                      if (showAllDocGroups) return true;
                      const targetKey = school === 'sanxiuzong' ? 'sanxiuzong' : 'turtle';
                      return grp.key === targetKey;
                    })
                    .sort((a, b) => {
                      const targetKey = school === 'sanxiuzong' ? 'sanxiuzong' : 'turtle';
                      if (a.key === targetKey) return -1;
                      if (b.key === targetKey) return 1;
                      return 0;
                    })
                    .map((grp) => {
                      const isOpen = !!openGroupKeys[grp.key];
                      const isActiveSchool =
                        (school === 'sanxiuzong' && grp.key === 'sanxiuzong') ||
                        (school === 'turtle' && grp.key === 'turtle');
                      return (
                        <div
                          key={grp.key}
                          className={`rounded-xl border transition ${
                            isActiveSchool
                              ? 'border-amber-300/80 bg-amber-50/30 dark:border-amber-500/30 dark:bg-amber-500/5'
                              : 'border-slate-200/80 bg-slate-50/50 dark:border-[#242E42] dark:bg-[#0E1320]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setOpenGroupKeys((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                            }
                            className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                                  {grp.title}
                                </span>
                                {isActiveSchool && (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                                    当前流派
                                  </span>
                                )}
                                <span className="rounded-full bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                                  {grp.items.length}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                                {grp.subtitle}
                              </div>
                            </div>
                            <span className="shrink-0 text-[11px] text-slate-400">
                              {isOpen ? '收起 ▲' : '展开 ▼'}
                            </span>
                          </button>

                          {isOpen && (
                            <div className="divide-y divide-slate-100 border-t border-slate-200/60 px-3 dark:divide-[#1E273B] dark:border-[#242E42]">
                              {grp.items.map((doc) => (
                                <button
                                  key={doc.rel_path}
                                  type="button"
                                  disabled={loadingPreview}
                                  onClick={() => openDocPreview(doc.rel_path)}
                                  className="flex w-full items-center justify-between gap-3 py-2 text-left text-xs transition hover:text-amber-600 dark:hover:text-amber-400"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <span
                                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                                        doc.ext === 'md'
                                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                          : doc.ext === 'pdf'
                                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                          : 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300'
                                      }`}
                                    >
                                      {doc.ext}
                                    </span>
                                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                      {doc.name}
                                    </span>
                                    {!doc.in_git && (
                                      <span className="shrink-0 rounded bg-slate-200 px-1 py-0.5 text-[9px] text-slate-500 dark:bg-[#1B2335] dark:text-slate-400">
                                        仅本地
                                      </span>
                                    )}
                                  </div>
                                  <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                    {doc.size_bytes >= 1024
                                      ? `${(doc.size_bytes / 1024).toFixed(1)} KB`
                                      : `${doc.size_bytes} B`}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  已入库切片索引（{schoolName}）
                </div>
                <div className="divide-y divide-slate-100 dark:divide-[#242E42]">
                  {recentDocs.map((doc) => (
                    <div key={doc.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {doc.title || doc.file_name}
                        </div>
                        <div className="truncate text-[11px] text-slate-400">{doc.file_name}</div>
                      </div>
                      <div className="shrink-0 text-right font-mono text-[11px] text-slate-400">
                        <div>{doc.source_date || '--'}</div>
                        <div>{doc.chunk_count} 段</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {previewDoc && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
              <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-[#242E42] dark:bg-[#131926]">
                <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5 dark:border-[#242E42]">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {previewDoc.file_name}
                    </div>
                    <div className="truncate font-mono text-[11px] text-slate-400">{previewDoc.rel_path}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPreviewDoc(null)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1B2335]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-4">
                  <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-700 dark:text-slate-200">
                    {previewDoc.content}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </section>
      )}

      {/* SubTab: THS Stock Quick Diagnosis */}
      {subTab === 'stock' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              fetchStockProfile(stockQuery);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={stockQuery}
              onChange={(e) => setStockQuery(e.target.value)}
              placeholder="输入 A 股代码或名称，如：600036、安井食品、贵州茅台..."
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
            />
            <button
              type="submit"
              disabled={loadingStock}
              className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {loadingStock ? '拉取中...' : '实时体检'}
            </button>
          </form>

          {aShareHoldings.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">一键体检我的 A 股持仓：</span>
              {aShareHoldings.map((h) => (
                <button
                  key={h.symbol}
                  type="button"
                  onClick={() => {
                    setStockQuery(h.symbol);
                    fetchStockProfile(h.symbol);
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700 hover:border-amber-400 hover:text-amber-700 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
                >
                  {h.name}
                </button>
              ))}
            </div>
          )}

          {stockProfile && (
            <div className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 dark:border-[#242E42] dark:bg-[#0E1320]">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-base font-bold text-slate-900 dark:text-white">{stockProfile.name}</span>
                  <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                    {stockProfile.thscode}
                  </span>
                </div>
                <div className="flex items-baseline gap-2 font-mono tabular-nums">
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    ¥{stockProfile.quote.last_price ?? '--'}
                  </span>
                  <span
                    className={`text-xs font-semibold ${pnlColorClass(
                      stockProfile.quote.change_pct ?? 0,
                      data.settings.color_scheme
                    )}`}
                  >
                    {formatPct(stockProfile.quote.change_pct ?? 0)}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    成交 {stockProfile.quote.turnover_yi ?? '--'} 亿
                  </span>
                </div>
              </div>

              {/* Valuation Strip */}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { label: 'PE (TTM)', val: stockProfile.valuation.pe_ttm ?? '--' },
                  { label: 'PB (MRQ)', val: stockProfile.valuation.pb_mrq ?? '--' },
                  { label: 'PS (TTM)', val: stockProfile.valuation.ps_ttm ?? '--' },
                  { label: 'PCF (TTM)', val: stockProfile.valuation.pcf_ttm ?? '--' },
                ].map((v) => (
                  <div key={v.label} className="rounded-lg bg-white p-2 dark:bg-[#131926]">
                    <div className="text-[10px] text-slate-400">{v.label}</div>
                    <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                      {v.val}
                    </div>
                  </div>
                ))}
              </div>

              {/* Financial Highlights */}
              {stockProfile.financial_highlights.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    核心财务指标（报告期：{stockProfile.report_period || '最新'}）
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {stockProfile.financial_highlights.slice(0, 8).map((ind) => (
                      <div key={ind.key} className="rounded-lg bg-white p-2 dark:bg-[#131926]">
                        <div className="truncate text-[10px] text-slate-400">{ind.label}</div>
                        <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-white">
                          {ind.value}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* School-Specific Independent Flags */}
              {school === 'sanxiuzong' && stockProfile.sanxiuzong_flags.length > 0 && (
                <div className="space-y-1 rounded-lg bg-amber-50/80 p-2.5 text-[11px] text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
                  <div className="font-semibold">【散修宗体系 · 独立提示】</div>
                  {stockProfile.sanxiuzong_flags.map((f, i) => (
                    <div key={i}>{f}</div>
                  ))}
                </div>
              )}
              {school === 'turtle' && (stockProfile.turtle_flags || []).length > 0 && (
                <div className="space-y-1 rounded-lg bg-emerald-50/80 p-2.5 text-[11px] text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
                  <div className="font-semibold">【龟龟框架 · 独立基本面与安全边际初筛】</div>
                  {(stockProfile.turtle_flags || []).map((f, i) => (
                    <div key={i}>{f}</div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* SubTab: Watchlist & Price Alert Monitor */}
      {subTab === 'watch' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-amber-500" />
              <span className="text-xs font-semibold text-slate-900 dark:text-white">
                目标点位 / 买点监控哨兵
              </span>
              {(watchlist?.triggered_count ?? 0) > 0 && (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                  已触发 {watchlist?.triggered_count} 条
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => loadWatchlist(true)}
                disabled={loadingWatch}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 hover:border-amber-400 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
              >
                <RefreshCw className={`h-3 w-3 ${loadingWatch ? 'animate-spin text-amber-500' : ''}`} />
                刷新实时价
              </button>
              <button
                type="button"
                onClick={() => setShowAddWatch((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-400"
              >
                <PlusCircle className="h-3 w-3" />
                新增监控
              </button>
            </div>
          </div>

          {showAddWatch && (
            <form
              onSubmit={handleAddWatch}
              className="space-y-2.5 rounded-xl border border-amber-500/40 bg-slate-50 p-3 dark:bg-[#0E1320]"
            >
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <input
                  value={wSymbol}
                  onChange={(e) => setWSymbol(e.target.value)}
                  placeholder="代码如 588000 / BTC"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                  required
                />
                <input
                  value={wName}
                  onChange={(e) => setWName(e.target.value)}
                  placeholder="名称如 科创50ETF"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                  required
                />
                <select
                  value={wType}
                  onChange={(e) => setWType(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-200"
                >
                  <option value="A_STOCK">A股</option>
                  <option value="INDEX">指数</option>
                  <option value="ETF">ETF</option>
                  <option value="CRYPTO">币圈</option>
                </select>
                <select
                  value={wDir}
                  onChange={(e) => setWDir(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-200"
                >
                  <option value="BELOW">跌破/≤ 目标买入</option>
                  <option value="ABOVE">涨破/≥ 目标止盈</option>
                </select>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <input
                  type="number"
                  step="any"
                  value={wTarget}
                  onChange={(e) => setWTarget(e.target.value)}
                  placeholder="目标点位/价格"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                  required
                />
                <select
                  value={wStatus}
                  onChange={(e) => setWStatus(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 dark:border-[#242E42] dark:bg-[#131926] dark:text-slate-200"
                >
                  {STATUS_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
                <input
                  value={wNote}
                  onChange={(e) => setWNote(e.target.value)}
                  placeholder="触发理由/操作纪律（可选）"
                  className="sm:col-span-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#131926] dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddWatch(false)}
                  className="rounded-lg bg-slate-200 px-3 py-1 text-xs text-slate-700 dark:bg-[#1B2335] dark:text-slate-300"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-slate-950"
                >
                  保存监控
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {(watchlist?.items || []).map((item) => (
              <div
                key={item.id}
                className={`rounded-xl border p-3 transition ${
                  item.triggered
                    ? 'border-emerald-500/60 bg-emerald-50/70 dark:border-emerald-500/40 dark:bg-emerald-500/10'
                    : 'border-slate-100 bg-slate-50/70 dark:border-[#242E42] dark:bg-[#0E1320]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{item.name}</span>
                      <span className="rounded bg-slate-200/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-[#1B2335] dark:text-slate-300">
                        {item.symbol}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          item.school === '散修宗'
                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                        }`}
                      >
                        {item.school}
                      </span>
                      <button
                        type="button"
                        onClick={() => cycleWatchStatus(item)}
                        title="点击切换当前操作状态"
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold transition ${
                          item.status_tag === '可买一手观察'
                            ? 'bg-sky-100 text-sky-800 hover:bg-sky-200 dark:bg-sky-500/20 dark:text-sky-300'
                            : item.status_tag === '已有底仓·等加仓'
                            ? 'bg-violet-100 text-violet-800 hover:bg-violet-200 dark:bg-violet-500/20 dark:text-violet-300'
                            : 'bg-slate-200/90 text-slate-600 hover:bg-slate-300/80 dark:bg-[#1B2335] dark:text-slate-300'
                        }`}
                      >
                        {item.status_tag || '继续等待'}
                      </button>
                      {item.triggered && (
                        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                          已触发目标
                        </span>
                      )}
                    </div>
                    {item.note && (
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">{item.note}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">
                        现价 {item.current_price ?? '--'}
                        {item.change_pct !== null && (
                          <span
                            className={`ml-1.5 text-[10px] font-medium ${pnlColorClass(
                              item.change_pct,
                              data.settings.color_scheme
                            )}`}
                          >
                            {formatPct(item.change_pct)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        目标 {item.direction === 'BELOW' ? '≤' : '≥'} {item.target_price}
                        {item.distance_pct !== null && (
                          <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                            ({item.distance_pct > 0 ? '+' : ''}
                            {item.distance_pct}%)
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteWatch(item.id)}
                      className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-500/15"
                      title="删除监控"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* SubTab 2: Add Note */}
      {subTab === 'add' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-900 dark:text-white">粘贴文字稿 / 纪要并自动建索引</div>
            <button
              type="button"
              onClick={handleScanNotes}
              disabled={scanning}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-600 hover:border-amber-400 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-300"
            >
              <FolderSync className="h-3.5 w-3.5" />
              {scanning ? '扫描中...' : '扫描笔记目录'}
            </button>
          </div>
          <form onSubmit={handleSaveNote} className="space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="文字稿标题（必填）"
                className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
              <input
                type="date"
                value={noteDate}
                onChange={(e) => setNoteDate(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={noteLibraryId}
                onChange={(e) => setNoteLibraryId(Number(e.target.value))}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-slate-200"
              >
                {(overview?.libraries || []).map((lib) => (
                  <option key={lib.id} value={lib.id}>
                    归属资料库：{lib.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={noteTags}
                onChange={(e) => setNoteTags(e.target.value)}
                placeholder="标签（可选，如：银行, 宏观, 比特币）"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
              />
            </div>
            <textarea
              rows={8}
              value={noteContent}
              onChange={(e) => setNoteContent(e.target.value)}
              placeholder="把文字稿、播客纪要、观点原文粘贴到这里，保存后会自动写入 knowledge/notes/ 并建入全文搜索..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-900 outline-none focus:border-amber-500 dark:border-[#242E42] dark:bg-[#0E1320] dark:text-white"
            />
            <button
              type="submit"
              disabled={savingNote}
              className="w-full rounded-xl bg-amber-500 py-2.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
            >
              {savingNote ? '正在沉淀并建索引...' : '保存并建入知识库'}
            </button>
          </form>
        </section>
      )}

      {/* SubTab 3: Reports */}
      {subTab === 'reports' && (
        <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-[#242E42] dark:bg-[#131926]">
          {activeReport ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-[#242E42]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                      {activeReport.symbol}
                    </span>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{activeReport.title}</h3>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">
                    {activeReport.created_at} · 来源：{activeReport.provider}
                  </div>
                </div>
                <button
                  onClick={() => setActiveReport(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-[#1B2335]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <pre className="max-h-[540px] overflow-y-auto whitespace-pre-wrap rounded-xl bg-slate-50 p-3.5 font-sans text-xs leading-relaxed text-slate-800 dark:bg-[#0E1320] dark:text-slate-200">
                {activeReport.markdown || '暂无正文内容'}
              </pre>
            </div>
          ) : (
            <div className="space-y-2">
              {loadingReport && <div className="text-xs text-slate-400">加载报告详情...</div>}
              {reports.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">暂无研报档案</div>
              ) : (
                reports.map((rep) => (
                  <button
                    key={rep.id}
                    onClick={() => openReport(rep.id)}
                    className="w-full rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-left transition hover:border-amber-400 dark:border-[#242E42] dark:bg-[#0E1320]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-300">
                          {rep.symbol}
                        </span>
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">{rep.title}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">{rep.created_at}</span>
                    </div>
                    {rep.preview && (
                      <p className="mt-1.5 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                        {rep.preview}
                      </p>
                    )}
                  </button>
                ))
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

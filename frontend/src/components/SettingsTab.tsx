import React, { useState } from 'react';
import { Database, Download, Moon, RotateCcw, Smartphone, Sun, Trash2, Upload } from 'lucide-react';
import { api } from '../api';
import { AppSettings, DashboardData } from '../types';

interface Props {
  data: DashboardData;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onReload: (msg: string) => void;
}

export const SettingsTab: React.FC<Props> = ({ data, onUpdateSettings, onReload }) => {
  const { settings, accounts } = data;
  const activeAccounts = accounts.filter((a) => !a.is_archived);
  const selectableAccounts = activeAccounts.length > 0 ? activeAccounts : accounts;
  const [importAccId, setImportAccId] = useState<number>(selectableAccounts[0]?.id || 0);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<string>('');
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupError, setBackupError] = useState<string>('');

  const handleExportBackup = async () => {
    setExportingBackup(true);
    setBackupError('');
    try {
      const res = await fetch(api.backupExportUrl);
      if (!res.ok) {
        let detail = `备份导出失败 (HTTP ${res.status})`;
        try {
          const errJson = await res.json();
          if (errJson?.detail) detail = String(errJson.detail);
        } catch {
          // ignore non-json body
        }
        throw new Error(detail);
      }
      const blob = await res.blob();
      const cd = res.headers.get('content-disposition') || '';
      const match = cd.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || `ledgerpulse-backup-${new Date().toISOString().slice(0, 10)}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err: unknown) {
      setBackupError(err instanceof Error ? err.message : '备份导出失败');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !importAccId) return;
    setImporting(true);
    setImportResult('');
    try {
      const res = await api.importCsv(importAccId, file);
      setImportResult(`导入完成：新增 ${res.imported} 条，自动去重跳过 ${res.skipped} 条`);
      onReload(`CSV 导入成功（新增 ${res.imported} 条）`);
    } catch (err: unknown) {
      setImportResult(err instanceof Error ? err.message : '导入失败');
    } finally {
      setImporting(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* CSV Import */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center gap-2">
          <Upload className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            CSV 交割单 / 账单批量导入
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
          支持中英文表头（日期、代码、名称、方向、数量、价格、手续费、备注），内置指纹防重，重复上传不会记重。
        </p>

        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <select
            value={importAccId}
            onChange={(e) => setImportAccId(Number(e.target.value))}
            className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-900 dark:border-[#242E42] dark:bg-[#0B0F19] dark:text-white"
          >
            {selectableAccounts.map((a) => (
              <option key={a.id} value={a.id}>
                导入到：{a.name}
              </option>
            ))}
          </select>
          <label className="flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-500 px-4 text-xs font-semibold text-slate-950 shadow-sm shadow-amber-500/20 transition hover:bg-amber-400">
            <Upload className="h-3.5 w-3.5" />
            <span>{importing ? '解析中...' : '选择 CSV 文件'}</span>
            <input type="file" accept=".csv,text/csv" onChange={handleFileChange} className="hidden" />
          </label>
        </div>

        {importResult && (
          <div className="mt-2.5 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-[#1B2335] dark:text-amber-300">
            {importResult}
          </div>
        )}
      </section>

      {/* Display & Accounting Preferences */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">外观与核算偏好</h2>
        <div className="mt-4 space-y-4 text-xs">
          {/* Theme Mode */}
          <div className="flex items-center justify-between">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-100">界面主题</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">白天清爽模式 或 暗黑护眼模式</div>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-[#0B0F19]">
              <button
                onClick={() => onUpdateSettings({ theme: 'light' })}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
                  settings.theme !== 'dark'
                    ? 'bg-white text-amber-700 shadow-sm'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Sun className="h-3.5 w-3.5" />
                白天
              </button>
              <button
                onClick={() => onUpdateSettings({ theme: 'dark' })}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 font-medium ${
                  settings.theme === 'dark'
                    ? 'bg-[#1B2335] text-amber-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                暗黑
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-[#242E42]">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-100">涨跌配色习惯</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">A股红涨绿跌 或 国际绿涨红跌</div>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-[#0B0F19]">
              <button
                onClick={() => onUpdateSettings({ color_scheme: 'CN_RED_UP' })}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  settings.color_scheme === 'CN_RED_UP'
                    ? 'bg-white text-rose-600 shadow-sm dark:bg-rose-500/20 dark:text-rose-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                红涨绿跌
              </button>
              <button
                onClick={() => onUpdateSettings({ color_scheme: 'INTL_GREEN_UP' })}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  settings.color_scheme === 'INTL_GREEN_UP'
                    ? 'bg-white text-emerald-600 shadow-sm dark:bg-emerald-500/20 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                绿涨红跌
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-[#242E42]">
            <div>
              <div className="font-medium text-slate-800 dark:text-slate-100">持仓成本算法</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">做 T / 分红是否摊薄剩余持仓成本</div>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-1 dark:bg-[#0B0F19]">
              <button
                onClick={() => onUpdateSettings({ cost_method: 'DILUTED' })}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  settings.cost_method === 'DILUTED'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                摊薄成本
              </button>
              <button
                onClick={() => onUpdateSettings({ cost_method: 'MOVING_AVG' })}
                className={`rounded-lg px-3 py-1.5 font-medium ${
                  settings.cost_method === 'MOVING_AVG'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                移动均价
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile PWA Guide */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            安装到手机桌面（PWA App）
          </h2>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
          手机与电脑连同一 Wi-Fi（或部署到云服务器后），在手机浏览器访问本页地址：iPhone Safari 点击底部分享按钮 →「添加到主屏幕」；安卓 Chrome 点击右上角菜单 →「安装应用」，即可获得全屏原生 App 体验。
        </p>
      </section>

      {/* Data Management */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm shadow-slate-200/60 dark:border-[#242E42] dark:bg-[#131926] dark:shadow-none sm:p-5">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            账本数据管理（本地 SQLite）
          </h2>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleExportBackup}
            disabled={exportingBackup}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
          >
            <Download className="h-3.5 w-3.5" />
            {exportingBackup ? '正在打包备份...' : '一键导出全部账本备份 (.zip)'}
          </button>
          <button
            onClick={async () => {
              await api.resetDemo();
              onReload('已恢复多资产演示账本');
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 text-xs font-medium text-slate-700 hover:border-amber-500/40 dark:border-[#242E42] dark:bg-[#1B2335] dark:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            恢复演示数据
          </button>
          <button
            onClick={async () => {
              if (!window.confirm('确定清空当前所有账户、持仓与流水数据吗？')) return;
              await api.clearDemo();
              onReload('已清空账本，可以开始你的真实记账');
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-xs font-medium text-rose-600 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清空数据开始实盘
          </button>
        </div>
        {backupError && (
          <div className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            {backupError}
          </div>
        )}
      </section>
    </div>
  );
};

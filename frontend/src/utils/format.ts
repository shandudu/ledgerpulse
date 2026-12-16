import { AppSettings } from '../types';

export const ASSET_CLASS_COLORS: Record<string, string> = {
  A_STOCK: '#F59E0B',
  HK_US: '#3B82F6',
  ETF: '#06B6D4',
  OTC_FUND: '#8B5CF6',
  CRYPTO_SPOT: '#10B981',
  CRYPTO_FUTURES: '#EC4899',
  CASH: '#64748B',
  RECEIVABLE: '#6366F1',
};

export const TRACKING_MODE_LABELS: Record<string, string> = {
  SNAPSHOT: 'L1 净值快照',
  POSITION: 'L2 持仓校准',
  LEDGER: 'L3 逐笔流水',
};

const CURRENCY_SYMBOL_MAP: Record<string, string> = {
  CNY: '¥',
  USD: '$',
  HKD: 'HK$',
  USDT: '₮',
  USDC: '$',
  BTC: '₿',
};

export function currencySymbol(currency: string = 'CNY'): string {
  return CURRENCY_SYMBOL_MAP[currency] ?? `${currency} `;
}

export function formatUnitPrice(
  val: number,
  currency: string = 'CNY',
  minDecimals: number = 2
): string {
  const sym = currencySymbol(currency);
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  const maxDecimals = abs > 0 && abs < 2 ? Math.max(minDecimals, 4) : Math.max(minDecimals, 3);
  return `${sign}${sym}${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  })}`;
}

export function formatMoney(
  val: number,
  currency: string = 'CNY',
  privacy: boolean = false,
  signed: boolean = false
): string {
  if (privacy) return '••••••';
  const sign = signed ? (val > 0 ? '+' : val < 0 ? '-' : '') : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  const sym = CURRENCY_SYMBOL_MAP[currency] ?? '';
  if (currency === 'BTC') {
    return `${sign}${sym}${abs.toFixed(4)}`;
  }
  return `${sign}${sym}${abs.toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPct(val: number, signed: boolean = true): string {
  const sign = signed && val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export function pnlColorClass(val: number, scheme: AppSettings['color_scheme']): string {
  if (Math.abs(val) < 1e-6) return 'text-slate-500 dark:text-slate-400';
  const isUp = val > 0;
  if (scheme === 'CN_RED_UP') {
    return isUp ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400';
  }
  return isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
}

export function pnlBgClass(val: number, scheme: AppSettings['color_scheme']): string {
  if (Math.abs(val) < 1e-6) return 'bg-slate-100 text-slate-600 dark:bg-slate-800/70 dark:text-slate-300';
  const isUp = val > 0;
  if (scheme === 'CN_RED_UP') {
    return isUp
      ? 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400'
      : 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400';
  }
  return isUp
    ? 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400'
    : 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400';
}

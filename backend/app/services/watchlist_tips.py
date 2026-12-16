from __future__ import annotations

import asyncio
from typing import Any, Optional
import httpx

from .portfolio import DEFAULT_ANNUAL_DIVIDENDS, _clean_symbol_digits
from .sanxiuzong_signals import _fetch_tencent_kline, _sma

TIMEOUT = 7.0


def _to_tencent_kline_code(symbol: str, asset_type: str) -> Optional[str]:
    s = (symbol or "").strip().upper()
    if not s or asset_type in ("CRYPTO", "OTC_FUND"):
        return None
    if s.endswith(".SH"):
        return f"sh{s[:-3]}"
    if s.endswith(".SZ"):
        return f"sz{s[:-3]}"
    if s.endswith(".BJ"):
        return f"bj{s[:-3]}"
    if s.endswith(".HK"):
        return f"hk{s[:-3].zfill(5)}"
    if s.endswith(".US"):
        return f"us{s[:-3]}"
    if s in ("HSTECH", "HSI"):
        return f"hk{s}"
    if asset_type == "HK_US":
        if s.isdigit():
            return f"hk{s.zfill(5)}"
        return f"us{s}"
    if s.isdigit() and len(s) == 6:
        if asset_type == "INDEX":
            return f"sz{s}" if s.startswith("399") else f"sh{s}"
        if s.startswith(("6", "5")):
            return f"sh{s}"
        if s.startswith(("8", "4", "9")):
            return f"bj{s}"
        return f"sz{s}"
    return None


async def _fetch_crypto_daily_closes(client: httpx.AsyncClient, symbol: str) -> list[float]:
    sym = (symbol or "").strip().upper().replace("/USDT", "").replace("-USDT", "")
    if sym.endswith("USDT") and len(sym) > 4:
        sym = sym[:-4]
    inst = f"{sym}-USDT"
    try:
        resp = await client.get(
            f"https://www.okx.com/api/v5/market/candles?instId={inst}&bar=1D&limit=70",
            timeout=TIMEOUT,
        )
        if resp.status_code != 200:
            return []
        rows = resp.json().get("data") or []
        # OKX returns newest first: [ts, o, h, l, c, ...]
        closes = [float(r[4]) for r in reversed(rows) if isinstance(r, list) and len(r) > 4]
        return closes
    except Exception:
        return []


def _calc_rsi(closes: list[float], period: int = 14) -> Optional[float]:
    if len(closes) < period + 1:
        return None
    gains: list[float] = []
    losses: list[float] = []
    for i in range(1, len(closes)):
        diff = closes[i] - closes[i - 1]
        gains.append(max(diff, 0.0))
        losses.append(max(-diff, 0.0))
    avg_gain = sum(gains[:period]) / period
    avg_loss = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
    if avg_loss <= 1e-9:
        return 100.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 1)


async def fetch_watchlist_tech_map(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Concurrently fetch MA20, MA60, RSI14, and 60-day drawdown for watchlist items."""
    async with httpx.AsyncClient() as client:
        async def _one(r: dict[str, Any]) -> tuple[str, dict[str, Any]]:
            sym = r["symbol"]
            atype = r.get("asset_type") or "A_STOCK"
            closes: list[float] = []
            highs: list[float] = []
            if atype == "CRYPTO":
                closes = await _fetch_crypto_daily_closes(client, sym)
                highs = closes
            else:
                kcode = _to_tencent_kline_code(sym, atype)
                if kcode:
                    bars = await _fetch_tencent_kline(client, kcode, "day", 75)
                    closes = [b["close"] for b in bars if b.get("close", 0) > 0]
                    highs = [b["high"] for b in bars if b.get("high", 0) > 0]

            if len(closes) < 15:
                return sym, {}

            last_c = closes[-1]
            ma20 = _sma(closes, 20)
            ma60 = _sma(closes, 60)
            rsi14 = _calc_rsi(closes, 14)
            high60 = max(highs[-60:]) if highs else max(closes[-60:])
            dd60_pct = ((last_c - high60) / high60 * 100.0) if high60 > 0 else None

            return sym, {
                "ma20": round(ma20, 3) if ma20 is not None else None,
                "ma60": round(ma60, 3) if ma60 is not None else None,
                "rsi14": rsi14,
                "dd60_pct": round(dd60_pct, 1) if dd60_pct is not None else None,
            }

        results = await asyncio.gather(*[_one(r) for r in rows], return_exceptions=True)

    out: dict[str, dict[str, Any]] = {}
    for res in results:
        if isinstance(res, tuple) and len(res) == 2:
            out[res[0]] = res[1]
    return out


def build_smart_watch_tips(
    row: dict[str, Any],
    tech: dict[str, Any],
    market_red_count: int = 0,
    custom_annual_div: Optional[float] = None,
) -> tuple[list[dict[str, str]], dict[str, Any], bool]:
    """Generate actionable smart monitoring tips, enriched indicator dict, and highlight flag."""
    tips: list[dict[str, str]] = []
    highlight = False

    lp = float(row.get("last_price") or 0.0)
    chg = row.get("last_change_pct")
    chg_val = float(chg) if chg is not None else None
    target = float(row.get("target_price") or 0.0)
    direction = (row.get("direction") or "BELOW").upper()
    school = row.get("school") or ""
    status_tag = row.get("status_tag") or ""
    clean_s = _clean_symbol_digits(row.get("symbol") or "")

    eff_div = (
        custom_annual_div
        if custom_annual_div is not None
        else DEFAULT_ANNUAL_DIVIDENDS.get(clean_s)
    )
    div_yield_pct = round((eff_div / lp) * 100.0, 2) if (eff_div and eff_div > 0 and lp > 0) else None

    # 1. Target price & proximity tip
    if target > 0 and lp > 0:
        if direction == "BELOW":
            if lp <= target:
                highlight = True
                tips.append({
                    "level": "positive",
                    "text": f"已触达目标观察价（现价 {lp} ≤ 目标 {target}），先核对失效止损条件再按计划分批执行。",
                })
            else:
                gap_pct = (lp - target) / target * 100.0
                if gap_pct <= 3.5:
                    highlight = True
                    tips.append({
                        "level": "warning",
                        "text": f"临近目标买点！距 {target} 仅差 {gap_pct:.1f}%，可提前准备好分批计划。",
                    })
                else:
                    tips.append({
                        "level": "info",
                        "text": f"距目标买点 {target} 还需回落 {gap_pct:.1f}%，好价格是耐心等出来的。",
                    })
        elif direction == "ABOVE":
            if lp >= target:
                highlight = True
                tips.append({
                    "level": "warning",
                    "text": f"已突破目标止盈/压力位（现价 {lp} ≥ 目标 {target}），可按纪律分批兑现溢价。",
                })
            else:
                gap_pct = (target - lp) / lp * 100.0
                if gap_pct <= 3.5:
                    highlight = True
                    tips.append({
                        "level": "warning",
                        "text": f"逼近目标止盈/突破位 {target}（仅差 {gap_pct:.1f}%），留意上方量能承接。",
                    })

    # 2. Dividend penetration yield tip (Turtle style)
    if div_yield_pct is not None:
        if div_yield_pct >= 5.0:
            highlight = True
            tips.append({
                "level": "positive",
                "text": f"龟龟视角：动态股息率 {div_yield_pct:.2f}% 已进入理想建仓区（≥5%），现金流安全垫扎实。",
            })
        elif div_yield_pct >= 3.0:
            tips.append({
                "level": "info",
                "text": f"龟龟视角：动态股息率 {div_yield_pct:.2f}% 已过 3% 底线，处于底仓观察区。",
            })
        elif school == "龟龟框架":
            tips.append({
                "level": "warning",
                "text": f"龟龟视角：当前股息率 {div_yield_pct:.2f}% 低于 3% 底线，性价比偏低暂不追高。",
            })

    # 3. Intraday move & daily technical indicators (MA20 / MA60 / RSI14 / Drawdown)
    ma20 = tech.get("ma20")
    ma60 = tech.get("ma60")
    rsi14 = tech.get("rsi14")
    dd60_pct = tech.get("dd60_pct")

    if chg_val is not None and chg_val <= -3.0:
        highlight = True
        tips.append({
            "level": "warning",
            "text": f"异动提醒：今日急跌 {chg_val:.2f}%，切忌盘中情绪化接飞刀，观察收盘能否缩量企稳。",
        })
    elif chg_val is not None and chg_val >= 3.0:
        highlight = True
        tips.append({
            "level": "warning",
            "text": f"异动提醒：今日拉升 +{chg_val:.2f}%，散修宗铁律“后手不追高”，无先手勿追涨。",
        })

    if rsi14 is not None and rsi14 <= 30.0:
        highlight = True
        dd_txt = f"（近60日回撤 {dd60_pct:.1f}%）" if dd60_pct is not None else ""
        tips.append({
            "level": "positive",
            "text": f"技术冰点：日线 RSI({rsi14}) 进入超卖区{dd_txt}，恐慌释放较充分，留意止跌信号。",
        })
    elif rsi14 is not None and rsi14 >= 72.0:
        highlight = True
        tips.append({
            "level": "danger",
            "text": f"过热预警：日线 RSI({rsi14}) 短线超买，谨防“高位利好落地即利空”冲高回落。",
        })
    elif lp > 0 and ma20 and ma60:
        if lp >= ma20 >= ma60:
            tips.append({
                "level": "positive",
                "text": f"趋势诊断：现价站稳 20/60 日均线多头排列（MA20={ma20}），右侧趋势保持完好。",
            })
        elif lp < ma60 and dd60_pct is not None and dd60_pct <= -12.0:
            tips.append({
                "level": "info",
                "text": f"趋势诊断：位于 60 日均线（{ma60}）下方寻底（近60日回撤 {dd60_pct:.1f}%），未放量站回前宜控仓等待。",
            })

    # 4. Macro red-light guard from Sanxiuzong radar
    if market_red_count >= 2 and (highlight or "可买" in status_tag):
        tips.append({
            "level": "danger",
            "text": f"大盘风控联动：散修宗雷达当前触发 {market_red_count} 项红灯，即便个股出现机会也须严控单次试错仓位。",
        })

    if not tips:
        tips.append({
            "level": "info",
            "text": "当前走势平稳、未触发极端超买超卖或目标阈值，继续按计划静候击球区。",
        })

    indicators = {
        "ma20": ma20,
        "ma60": ma60,
        "rsi14": rsi14,
        "dd60_pct": dd60_pct,
        "dividend_yield_pct": div_yield_pct,
    }
    return tips[:4], indicators, highlight

from __future__ import annotations

import asyncio
import os
import re
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import httpx

BASE_URL = "https://fuyao.aicubes.cn"
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"

# Simple in-memory TTL cache: key -> (expire_ts, value)
_CACHE: dict[str, tuple[float, Any]] = {}


def get_ths_api_key() -> str:
    key = os.getenv("HITHINK_FINANCE_API_KEY", "").strip()
    if key:
        return key
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
            s = line.strip()
            if s.startswith("HITHINK_FINANCE_API_KEY="):
                return s.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _cache_get(key: str) -> Optional[Any]:
    item = _CACHE.get(key)
    if not item:
        return None
    exp, val = item
    if time.time() > exp:
        _CACHE.pop(key, None)
        return None
    return val


def _cache_set(key: str, val: Any, ttl_sec: int) -> None:
    _CACHE[key] = (time.time() + ttl_sec, val)


async def ths_get(path: str, params: Optional[dict[str, Any]] = None, timeout: float = 12.0) -> dict[str, Any]:
    api_key = get_ths_api_key()
    if not api_key:
        raise RuntimeError("未配置 HITHINK_FINANCE_API_KEY")
    headers = {"X-api-key": api_key}
    async with httpx.AsyncClient(timeout=timeout) as client:
        resp = await client.get(f"{BASE_URL}{path}", params=params or {}, headers=headers)
        resp.raise_for_status()
        body = resp.json()
        if body.get("code") != 0:
            raise RuntimeError(f"THS API error {body.get('code')}: {body.get('message')}")
        return body.get("data")


def _normalize_thscode(raw: str) -> Optional[str]:
    s = raw.strip().upper()
    if re.fullmatch(r"\d{6}\.(SH|SZ|BJ)", s):
        return s
    if re.fullmatch(r"\d{6}", s):
        if s.startswith(("6", "5")):
            return f"{s}.SH"
        if s.startswith(("0", "3", "1")):
            return f"{s}.SZ"
        if s.startswith(("8", "4", "9")):
            return f"{s}.BJ"
    return None


async def resolve_thscode(query: str) -> tuple[str, str]:
    """Resolve user query (code or Chinese name) to (thscode, name)."""
    direct = _normalize_thscode(query)
    if direct:
        return direct, ""
    data = await ths_get("/api/meta/tickers/search", {"q": query.strip(), "limit": 5})
    items = (data or {}).get("item") or (data or {}).get("items") or []
    for it in items:
        code = it.get("thscode") or ""
        if code.endswith((".SH", ".SZ", ".BJ")):
            return code, it.get("name") or ""
    raise RuntimeError(f"未找到匹配的 A 股标的：{query}")


INDEX_NAMES = {
    "000001.SH": "上证指数",
    "399001.SZ": "深证成指",
    "399006.SZ": "创业板指",
    "000300.SH": "沪深300",
    "000688.SH": "科创50",
}


async def _fetch_global_markets() -> dict[str, Any]:
    """Fetch HK/US indices (Tencent), US 10Y yield (Eastmoney), Crypto tickers (OKX), and Fear & Greed Index."""
    hk_indices: list[dict[str, Any]] = []
    us_indices: list[dict[str, Any]] = []
    crypto_tickers: list[dict[str, Any]] = []
    crypto_fng: dict[str, Any] = {}
    us10y: dict[str, Any] = {}

    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        # 1. HK & US indices from Tencent
        async def fetch_hk_us():
            r = await client.get("https://qt.gtimg.cn/q=r_hkHSTECH,r_hkHSI,us.IXIC,us.INX,us.DJI")
            text_body = r.content.decode("gbk", errors="replace")
            for line in text_body.strip().splitlines():
                parts = line.split("~")
                if len(parts) <= 33:
                    continue
                raw_key = parts[0]
                name = parts[1]
                try:
                    price = round(float(parts[3]), 2)
                    chg = round(float(parts[32]), 2)
                except Exception:
                    continue
                if "hkHSTECH" in raw_key:
                    hk_indices.append({"code": "HSTECH", "name": "恒生科技", "last_price": price, "change_pct": chg})
                elif "hkHSI" in raw_key:
                    hk_indices.append({"code": "HSI", "name": "恒生指数", "last_price": price, "change_pct": chg})
                elif "us.IXIC" in raw_key:
                    us_indices.append({"code": "IXIC", "name": "纳斯达克", "last_price": price, "change_pct": chg})
                elif "us.INX" in raw_key:
                    us_indices.append({"code": "SPX", "name": "标普500", "last_price": price, "change_pct": chg})
                elif "us.DJI" in raw_key:
                    us_indices.append({"code": "DJI", "name": "道琼斯", "last_price": price, "change_pct": chg})

        # 2. OKX Crypto tickers
        async def fetch_crypto_one(inst: str, sym: str):
            r = await client.get(f"https://www.okx.com/api/v5/market/ticker?instId={inst}")
            rows = r.json().get("data") or []
            if not rows:
                return
            d = rows[0]
            last = float(d["last"])
            open24 = float(d.get("open24h") or 0.0)
            chg = round((last - open24) / open24 * 100.0, 2) if open24 else 0.0
            crypto_tickers.append({"symbol": sym, "last_price": round(last, 2), "change_pct": chg})

        # 3. Crypto Fear & Greed Index
        async def fetch_fng():
            r = await client.get("https://api.alternative.me/fng/?limit=1")
            rows = r.json().get("data") or []
            if rows:
                val = int(rows[0].get("value", 0))
                cls_en = rows[0].get("value_classification", "")
                cls_zh = {
                    "Extreme Fear": "极度恐慌",
                    "Fear": "恐慌",
                    "Neutral": "中性",
                    "Greed": "贪婪",
                    "Extreme Greed": "极度贪婪",
                }.get(cls_en, cls_en)
                crypto_fng.update({"value": val, "label": cls_zh, "label_en": cls_en})

        # 4. US 10Y Treasury Yield
        async def fetch_us10y():
            r = await client.get("https://push2.eastmoney.com/api/qt/stock/get?secid=171.US10Y&fields=f43,f58,f170")
            d = r.json().get("data") or {}
            if d.get("f43") is not None:
                yld = round(float(d["f43"]) / 10000.0, 3)
                us10y.update({
                    "yield_pct": yld,
                    "warning": yld >= 4.8,
                })

        await asyncio.gather(
            fetch_hk_us(),
            fetch_crypto_one("BTC-USDT", "BTC"),
            fetch_crypto_one("ETH-USDT", "ETH"),
            fetch_crypto_one("SOL-USDT", "SOL"),
            fetch_fng(),
            fetch_us10y(),
            return_exceptions=True,
        )

    order = {"BTC": 0, "ETH": 1, "SOL": 2}
    crypto_tickers.sort(key=lambda x: order.get(x["symbol"], 9))
    return {
        "hk_indices": hk_indices,
        "us_indices": us_indices,
        "us10y": us10y,
        "crypto_tickers": crypto_tickers,
        "crypto_fng": crypto_fng,
    }


async def get_market_temperature(force_refresh: bool = False) -> dict[str, Any]:
    """Shared global market thermometer for Analytics (复盘) and Research (投研)."""
    cache_key = "market_temp"
    if not force_refresh:
        cached = _cache_get(cache_key)
        if cached is not None:
            return cached

    idx_codes = ",".join(INDEX_NAMES.keys())
    has_ths = bool(get_ths_api_key())
    idx_task = ths_get("/api/a-share-index/prices/snapshot", {"thscodes": idx_codes}) if has_ths else asyncio.sleep(0)
    limit_task = ths_get("/api/a-share/special-data/limit-up-statistics", {}) if has_ths else asyncio.sleep(0)
    hot_task = ths_get("/api/a-share/special-data/hot-stock-list", {"limit": 8}) if has_ths else asyncio.sleep(0)
    global_task = _fetch_global_markets()

    idx_res, limit_res, hot_res, global_res = await asyncio.gather(
        idx_task, limit_task, hot_task, global_task, return_exceptions=True
    )

    indices = []
    sh_turnover = 0.0
    sz_turnover = 0.0
    if isinstance(idx_res, dict):
        for it in idx_res.get("item") or []:
            code = it.get("thscode", "")
            turnover = float(it.get("turnover") or 0.0)
            if code == "000001.SH":
                sh_turnover = turnover
            elif code == "399001.SZ":
                sz_turnover = turnover
            indices.append({
                "thscode": code,
                "name": INDEX_NAMES.get(code, code),
                "last_price": round(float(it.get("last_price") or 0.0), 2),
                "change_pct": round(float(it.get("price_change_ratio_pct") or 0.0), 2),
                "turnover_yi": round(turnover / 1e8, 1),
            })

    ths_ok = isinstance(idx_res, dict) and bool(indices)
    total_turnover_trillion = round((sh_turnover + sz_turnover) / 1e12, 3) if ths_ok else None

    # Sanxiuzong volume regime classification (with intraday full-day projection)
    regime = None
    if ths_ok and total_turnover_trillion is not None:
        from .sanxiuzong_signals import get_a_share_intraday_scale

        t_scale, t_phase = get_a_share_intraday_scale()
        if t_phase == "PRE_OPEN" and total_turnover_trillion < 0.2:
            regime = {
                "level": "CHOPPY",
                "label": "盘前集合竞价（待09:30开盘折算）",
                "tone": "warning",
                "tip": "当前处于早盘集合竞价阶段，待连续竞价开盘后按交易时长实时折算全天量能。",
            }
        else:
            eff_tr = total_turnover_trillion * t_scale if t_phase == "INTRADAY" else total_turnover_trillion
            proj_tag = f" · 盘中预计{eff_tr:.2f}万亿" if t_phase == "INTRADAY" else ""
            if eff_tr >= 2.0:
                regime = {
                    "level": "ACTIVE",
                    "label": f"主线活跃区（≥2.0万亿{proj_tag}）",
                    "tone": "positive",
                    "tip": "散修宗量能线：成交额站稳2万亿以上，具备主线容错与趋势承载力。",
                }
            elif eff_tr >= 1.5:
                regime = {
                    "level": "CHOPPY",
                    "label": f"存量博弈区（1.5~2.0万亿{proj_tag}）",
                    "tone": "warning",
                    "tip": "散修宗量能线：跌破2万亿进入存量电风扇轮动，适合高抛低吸（渣男战法），不宜追高。",
                }
            else:
                regime = {
                    "level": "DANGER",
                    "label": f"地量防御区（<1.5万亿{proj_tag}）",
                    "tone": "danger",
                    "tip": "散修宗量能线：成交额低于1.5万亿极度危险/冷清区，严控仓位或空仓等待右侧放量。",
                }

    limit_stats = {}
    if isinstance(limit_res, dict):
        raw_seal = limit_res.get("seal_rate")
        lu_c = limit_res.get("limit_up_stock_count")
        op_c = limit_res.get("open_stock_count")
        tc_c = limit_res.get("touched_limit_up_stock_count")
        has_limit_activity = any(isinstance(v, (int, float)) and v > 0 for v in (lu_c, op_c, tc_c))
        seal_pct_val = (
            round(float(raw_seal) * 100.0, 1)
            if (raw_seal is not None and (float(raw_seal) > 0 or has_limit_activity))
            else None
        )
        limit_stats = {
            "trade_date": limit_res.get("trade_date"),
            "limit_up_count": lu_c,
            "open_count": op_c,
            "touched_count": tc_c,
            "seal_rate_pct": seal_pct_val,
            "boards": limit_res.get("page_boards") or [],
        }

    hot_stocks = []
    if isinstance(hot_res, dict):
        for it in (hot_res.get("item") or [])[:8]:
            hot_stocks.append({
                "rank": it.get("rank"),
                "thscode": it.get("thscode"),
                "ticker": it.get("ticker"),
                "name": it.get("name"),
                "heat": it.get("heat"),
                "rank_change": it.get("rank_change"),
            })

    gm = global_res if isinstance(global_res, dict) else {}

    sanxiuzong_signals = None
    try:
        from .sanxiuzong_signals import compute_sanxiuzong_signals
        sanxiuzong_signals = await compute_sanxiuzong_signals(
            total_turnover_trillion=total_turnover_trillion,
            limit_stats=limit_stats,
            us10y=gm.get("us10y", {}),
            crypto_tickers=gm.get("crypto_tickers", []),
            crypto_fng=gm.get("crypto_fng", {}),
        )
    except Exception:
        sanxiuzong_signals = None

    result = {
        "configured": True,
        "ths_configured": has_ths,
        "ths_ok": ths_ok,
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "total_turnover_trillion": total_turnover_trillion,
        "regime": regime,
        "indices": indices,
        "hk_indices": gm.get("hk_indices", []),
        "us_indices": gm.get("us_indices", []),
        "us10y": gm.get("us10y", {}),
        "crypto_tickers": gm.get("crypto_tickers", []),
        "crypto_fng": gm.get("crypto_fng", {}),
        "limit_stats": limit_stats,
        "hot_stocks": hot_stocks,
        "sanxiuzong_signals": sanxiuzong_signals,
    }
    # Only cache for full 5 min if THS succeeded (or not configured); avoid caching THS outages
    ttl = 300 if (not has_ths or ths_ok) else 15
    _cache_set(cache_key, result, ttl_sec=ttl)
    return result


KEY_INDICATORS = {
    "calculate_operating_income_yoy_growth_ratio": ("营收同比", "%"),
    "calculate_parent_holder_net_profit_yoy_growth_ratio": ("归母净利同比", "%"),
    "calculate_operating_profit_yoy_growth_ratio": ("营业利润同比", "%"),
    "index_deduct_weighted_avg_roe": ("扣非加权ROE", "%"),
    "sale_gross_margin": ("销售毛利率", "%"),
    "sale_net_interest_ratio": ("销售净利率", "%"),
    "total_assets_growth_ratio": ("总资产增长率", "%"),
    "debt_to_assets_ratio": ("资产负债率", "%"),
    "operating_cash_flow_to_net_profit": ("经营现金流/净利", "倍"),
}


async def _fetch_latest_indicators(thscode: str) -> tuple[str, dict[str, Any]]:
    now = datetime.now()
    y, m = now.year, now.month
    candidates: list[str] = []
    if m >= 10:
        candidates.append(f"{y}-3")
    if m >= 8:
        candidates.append(f"{y}-2")
    if m >= 4:
        candidates.append(f"{y}-1")
        candidates.append(f"{y-1}-4")
    candidates.extend([f"{y-1}-3", f"{y-1}-2"])
    for rep in candidates:
        try:
            data = await ths_get("/api/a-share/financials/indicators", {"thscode": thscode, "report": rep})
            abilities = (data or {}).get("abilities") or []
            flat: dict[str, Any] = {}
            for ab in abilities:
                for ind in ab.get("indicators") or []:
                    idx_id = ind.get("index_id")
                    val = ind.get("value")
                    if idx_id and val is not None:
                        flat[idx_id] = val
            if flat:
                return rep, flat
        except Exception:
            continue
    return "", {}


async def get_stock_profile(query: str) -> dict[str, Any]:
    """Fetch unified A-share quote + valuation + latest financial indicators via THS API."""
    if not get_ths_api_key():
        raise RuntimeError("未配置 HITHINK_FINANCE_API_KEY")

    thscode, resolved_name = await resolve_thscode(query)
    cache_key = f"stock_profile:{thscode}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    snap_task = ths_get("/api/a-share/prices/snapshot", {"thscodes": thscode})
    val_task = ths_get("/api/a-share/valuations/snapshot", {"thscodes": thscode})
    fin_task = _fetch_latest_indicators(thscode)

    snap_res, val_res, fin_res = await asyncio.gather(
        snap_task, val_task, fin_task, return_exceptions=True
    )

    if isinstance(snap_res, Exception) and isinstance(val_res, Exception):
        raise RuntimeError(f"同花顺行情与估值拉取失败（{thscode}）：{snap_res}")

    quote = {}
    if isinstance(snap_res, dict) and (snap_res.get("item") or []):
        it = snap_res["item"][0]
        quote = {
            "last_price": it.get("last_price"),
            "price_change": it.get("price_change"),
            "change_pct": round(float(it.get("price_change_ratio_pct") or 0.0), 2),
            "open_price": it.get("open_price"),
            "high_price": it.get("high_price"),
            "low_price": it.get("low_price"),
            "turnover_yi": round(float(it.get("turnover") or 0.0) / 1e8, 2),
        }

    valuation = {}
    name = resolved_name
    if isinstance(val_res, dict) and (val_res.get("item") or []):
        it = val_res["item"][0]
        name = it.get("name") or name or thscode
        valuation = {
            "pe_ttm": round(float(it["pe_ttm"]), 2) if it.get("pe_ttm") is not None else None,
            "pe_mrq": round(float(it["pe_mrq"]), 2) if it.get("pe_mrq") is not None else None,
            "pb_mrq": round(float(it["pb_mrq"]), 2) if it.get("pb_mrq") is not None else None,
            "ps_ttm": round(float(it["ps_ttm"]), 2) if it.get("ps_ttm") is not None else None,
            "pcf_ttm": round(float(it["pcf_ttm"]), 2) if it.get("pcf_ttm") is not None else None,
        }

    report_period = ""
    raw_ind: dict[str, Any] = {}
    if isinstance(fin_res, tuple):
        report_period, raw_ind = fin_res

    highlights = []
    for k, (label, unit) in KEY_INDICATORS.items():
        if k in raw_ind:
            try:
                num = round(float(raw_ind[k]), 2)
                highlights.append({"key": k, "label": label, "value": f"{num}{unit}", "raw": num})
            except Exception:
                highlights.append({"key": k, "label": label, "value": str(raw_ind[k]), "raw": None})

    # If exact keys differed slightly, include up to 8 non-null indicators as fallback
    if len(highlights) < 4 and raw_ind:
        for k, v in list(raw_ind.items())[:8]:
            if not any(h["key"] == k for h in highlights):
                try:
                    num = round(float(v), 2)
                    highlights.append({"key": k, "label": k, "value": str(num), "raw": num})
                except Exception:
                    highlights.append({"key": k, "label": k, "value": str(v), "raw": None})

    # Quick Sanxiuzong valuation/quality flags (independent lens 1)
    flags = []
    pe = valuation.get("pe_ttm")
    pb = valuation.get("pb_mrq")
    if pe is not None:
        if pe < 0:
            flags.append("⚠️ 亏损标的（PE为负）：散修宗红线提示警惕纯题材无业绩风险")
        elif pe < 12:
            flags.append("🔎 低PE区间（<12倍）：注意区分「真高股息防御」与「周期股高景气PE陷阱」")
        elif pe <= 60:
            flags.append("📌 常规估值区间（PE 12~60倍）：重点看扣非增速二阶导、经营现金流/净利及板块量能位置")
        else:
            flags.append("⚠️ 高估值区间（>60倍）：好公司≠好价格，需严格检验扣非增速二阶导是否放缓")
    if pb is not None and pb < 1.0:
        flags.append("📌 破净状态（PB<1）：重点核查资产质量、坏账/减值与真金白银分红率")

    # Quick Turtle Framework flags (independent lens 2: fundamentals + margin of safety)
    turtle_flags = []
    roe_val = None
    gm_val = None
    np_yoy = None
    for h in highlights:
        if h["key"] == "index_deduct_weighted_avg_roe" and h["raw"] is not None:
            roe_val = h["raw"]
        elif h["key"] == "sale_gross_margin" and h["raw"] is not None:
            gm_val = h["raw"]
        elif h["key"] == "calculate_parent_holder_net_profit_yoy_growth_ratio" and h["raw"] is not None:
            np_yoy = h["raw"]
    if pe is not None:
        if pe < 0:
            turtle_flags.append("🚫 龟龟规避红线：盈利为负，不具备稳定穿透回报率底座")
        elif pe <= 15:
            turtle_flags.append("✅ 估值安全边际初筛通过（PE≤15倍）：适合进一步测算穿透回报率与股息率")
        elif pe <= 25:
            turtle_flags.append("🟡 合理估值观察区（PE 15~25倍）：需结合 Greenwald 护城河与未来增速验证安全边际")
        else:
            turtle_flags.append("⚠️ 估值偏高（PE>25倍）：对安全边际要求极高，谨防透支未来多年自由现金流")
    if roe_val is not None:
        if roe_val >= 10:
            turtle_flags.append(f"✅ 盈利能力达标：报告期扣非加权ROE {roe_val}%，具备复利底座特征")
        else:
            turtle_flags.append(f"🔎 盈利能力偏弱：报告期扣非加权ROE {roe_val}%（注：非年报期需年化核验）")
    if gm_val is not None and gm_val >= 30:
        turtle_flags.append(f"🛡️ 高毛利护城河线索：毛利率 {gm_val}%，重点核验定价权与竞争格局")
    if np_yoy is not None and np_yoy < 0:
        turtle_flags.append(f"⚠️ 利润负增长（归母净利同比 {np_yoy}%）：需判断是行业周期波动还是护城河受损")

    result = {
        "thscode": thscode,
        "name": name or thscode,
        "quote": quote,
        "valuation": valuation,
        "report_period": report_period,
        "financial_highlights": highlights,
        "sanxiuzong_flags": flags,
        "turtle_flags": turtle_flags,
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }
    _cache_set(cache_key, result, ttl_sec=600)
    return result

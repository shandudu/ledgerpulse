from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
import httpx

TIMEOUT = 8.0
_CN_TZ = timezone(timedelta(hours=8))


def get_a_share_intraday_scale(
    now_dt: Optional[datetime] = None, bar_date: Optional[str] = None
) -> tuple[float, str]:
    """Return (full_day_projection_scale, phase) for A-share intraday volume/turnover.

    phase in {'CLOSED', 'PRE_OPEN', 'INTRADAY'}.
    """
    now_cn = now_dt.astimezone(_CN_TZ) if (now_dt and now_dt.tzinfo) else (now_dt or datetime.now(_CN_TZ))
    today_str = now_cn.strftime("%Y-%m-%d")
    if bar_date and bar_date != today_str:
        return 1.0, "CLOSED"
    if now_cn.weekday() >= 5:
        return 1.0, "CLOSED"
    mins = now_cn.hour * 60 + now_cn.minute
    if 9 * 60 + 15 <= mins < 9 * 60 + 30:
        return 1.0, "PRE_OPEN"
    if mins < 9 * 60 + 30 or mins >= 15 * 60:
        return 1.0, "CLOSED"
    if mins <= 11 * 60 + 30:
        elapsed = float(mins - (9 * 60 + 30))
    elif mins < 13 * 60:
        elapsed = 120.0
    else:
        elapsed = 120.0 + float(mins - 13 * 60)
    safe_elapsed = max(15.0, min(240.0, elapsed))
    return 240.0 / safe_elapsed, "INTRADAY"


async def _fetch_tencent_kline(
    client: httpx.AsyncClient, code: str, period: str = "day", count: int = 80
) -> list[dict[str, Any]]:
    """Fetch Tencent Finance K-line bars: [{date, open, close, high, low, volume}]."""
    url = f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param={code},{period},,,{count},qfq"
    try:
        resp = await client.get(url, timeout=TIMEOUT)
        if resp.status_code != 200:
            return []
        body = resp.json()
        node = (body.get("data") or {}).get(code) or {}
        raw = node.get(f"qfq{period}") or node.get(period) or []
        bars: list[dict[str, Any]] = []
        for row in raw:
            if not isinstance(row, list) or len(row) < 6:
                continue
            try:
                bars.append(
                    {
                        "date": str(row[0]),
                        "open": float(row[1]),
                        "close": float(row[2]),
                        "high": float(row[3]),
                        "low": float(row[4]),
                        "volume": float(row[5]),
                    }
                )
            except (TypeError, ValueError):
                continue
        return bars
    except Exception:
        return []


def _ema_series(values: list[float], period: int) -> list[float]:
    if not values:
        return []
    k = 2.0 / (period + 1)
    out = [values[0]]
    for v in values[1:]:
        out.append(v * k + out[-1] * (1.0 - k))
    return out


def _calc_macd(closes: list[float]) -> Optional[dict[str, Any]]:
    if len(closes) < 26:
        return None
    ema12 = _ema_series(closes, 12)
    ema26 = _ema_series(closes, 26)
    dif = [a - b for a, b in zip(ema12, ema26)]
    dea = _ema_series(dif, 9)
    hist = [2.0 * (a - b) for a, b in zip(dif, dea)]
    cur_dif, cur_dea, cur_hist = dif[-1], dea[-1], hist[-1]
    prev_hist = hist[-2] if len(hist) >= 2 else cur_hist

    if cur_dif >= cur_dea:
        state = "多头" if cur_hist >= prev_hist else "多头收敛"
        tone = "positive" if cur_dif > 0 or cur_hist >= prev_hist else "warning"
    else:
        if cur_hist < prev_hist:
            state = "死叉走熊"
            tone = "danger"
        else:
            state = "死叉收敛"
            tone = "warning"
    return {
        "dif": round(cur_dif, 2),
        "dea": round(cur_dea, 2),
        "hist": round(cur_hist, 2),
        "state": state,
        "tone": tone,
    }


def _sma(values: list[float], n: int) -> Optional[float]:
    if len(values) < n or n <= 0:
        return None
    return sum(values[-n:]) / n


def _scan_price_volume_patterns(name: str, bars: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Detect Sanxiuzong top/continuation warning patterns on recent daily bars."""
    alerts: list[dict[str, str]] = []
    if len(bars) < 6:
        return alerts

    b0 = bars[-1]
    b1 = bars[-2]
    b2 = bars[-3]
    avg_vol5 = sum(b["volume"] for b in bars[-6:-1]) / 5.0
    vol_scale, vol_phase = get_a_share_intraday_scale(bar_date=b0.get("date"))
    eff_b0_vol = b0["volume"] * vol_scale if vol_phase == "INTRADAY" else b0["volume"]
    scale_tag = "（盘中折算）" if vol_phase == "INTRADAY" else ""
    prev_close = b1["close"] if b1["close"] > 0 else b0["open"]
    day_chg = ((b0["close"] - prev_close) / prev_close * 100.0) if prev_close > 0 else 0.0
    open_gap = ((b0["open"] - prev_close) / prev_close * 100.0) if prev_close > 0 else 0.0

    # 1. 阳包阴次日阴包阳（最高级别逃命信号）
    b1_bull_engulf = (
        b2["close"] < b2["open"]
        and b1["close"] > b1["open"]
        and b1["close"] >= b2["open"]
        and b1["open"] <= b2["close"]
    )
    b0_bear_engulf = (
        b0["close"] < b0["open"]
        and b0["open"] >= b1["close"] * 0.998
        and b0["close"] <= b1["open"] * 1.002
    )
    if b1_bull_engulf and b0_bear_engulf:
        alerts.append(
            {
                "level": "danger",
                "label": f"{name} · 阳包阴次日阴包阳",
                "desc": "最高级别逃命信号，警惕主升结束或假突破诱多",
            }
        )

    # 2. 放量大跌（跌幅 <= -1.2% 且折算量能 > 5日均量 1.2倍）
    if day_chg <= -1.2 and avg_vol5 > 0 and eff_b0_vol > avg_vol5 * 1.2:
        alerts.append(
            {
                "level": "danger",
                "label": f"{name} · 放量大跌 ({day_chg:.2f}%)",
                "desc": f"量能较5日均量放大 {(eff_b0_vol/avg_vol5 - 1)*100:.0f}%{scale_tag}，防下跌中继",
            }
        )
    # 3. 缩量上涨（涨幅 >= +0.5% 但折算量能 < 5日均量 0.85倍）
    elif day_chg >= 0.5 and avg_vol5 > 0 and eff_b0_vol < avg_vol5 * 0.85:
        alerts.append(
            {
                "level": "warning",
                "label": f"{name} · 缩量反弹 (+{day_chg:.2f}%)",
                "desc": f"缩量上涨{scale_tag}缺乏增量承接，谨防B浪反抽后再度回落",
            }
        )

    # 4. 高开低走（高开 >= +0.6% 但收阴且跌幅或回落显著）
    if open_gap >= 0.6 and b0["close"] < b0["open"] * 0.996:
        alerts.append(
            {
                "level": "warning",
                "label": f"{name} · 高开低走 (高开+{open_gap:.2f}%)",
                "desc": "印证“高开就要跑路”祖训，日内承接不足",
            }
        )

    return alerts


async def compute_sanxiuzong_signals(
    total_turnover_trillion: Optional[float],
    limit_stats: dict[str, Any],
    us10y: dict[str, Any],
    crypto_tickers: list[dict[str, Any]],
    crypto_fng: dict[str, Any],
) -> dict[str, Any]:
    """Compute Sanxiuzong's 6 core technical & macro market signals."""
    core_indices = [
        ("sh000001", "上证指数"),
        ("sh000300", "沪深300"),
        ("sh000688", "科创50"),
        ("sz399006", "创业板指"),
    ]

    async with httpx.AsyncClient() as client:
        month_tasks = [_fetch_tencent_kline(client, code, "month", 60) for code, _ in core_indices]
        day_tasks = [_fetch_tencent_kline(client, code, "day", 260) for code, _ in core_indices]
        extra_tasks = [
            _fetch_tencent_kline(client, "sh512800", "day", 6),   # 银行ETF（护盘剪刀差代理）
            _fetch_tencent_kline(client, "sh000852", "day", 6),   # 中证1000（中小盘代理）
            _fetch_tencent_kline(client, "us.IXIC", "day", 70),   # 纳斯达克综合（美股均线）
            _fetch_tencent_kline(client, "sh518880", "day", 6),   # 黄金ETF（黄金流动性代理）
        ]
        all_res = await asyncio.gather(*month_tasks, *day_tasks, *extra_tasks, return_exceptions=True)

    month_bars = [r if isinstance(r, list) else [] for r in all_res[:4]]
    day_bars = [r if isinstance(r, list) else [] for r in all_res[4:8]]
    bank_bars = all_res[8] if isinstance(all_res[8], list) else []
    csi1000_bars = all_res[9] if isinstance(all_res[9], list) else []
    nasdaq_bars = all_res[10] if isinstance(all_res[10], list) else []
    gold_bars = all_res[11] if isinstance(all_res[11], list) else []

    signals: list[dict[str, Any]] = []

    # ---- 1. 成交额生命线 ----
    sh_day = day_bars[0]
    vol_ratio_txt = ""
    t_scale, t_phase = get_a_share_intraday_scale()
    if len(sh_day) >= 6:
        avg5_v = sum(b["volume"] for b in sh_day[-6:-1]) / 5.0
        if avg5_v > 0:
            sh_scale, sh_phase = get_a_share_intraday_scale(bar_date=sh_day[-1].get("date"))
            eff_sh_vol = sh_day[-1]["volume"] * sh_scale if sh_phase == "INTRADAY" else sh_day[-1]["volume"]
            diff_pct = (eff_sh_vol / avg5_v - 1.0) * 100.0
            vol_ratio_txt = f"较5日均量 {diff_pct:+.1f}%" + (" (盘中折算)" if sh_phase == "INTRADAY" else "")
    if total_turnover_trillion is None:
        s1_tone, s1_badge, s1_val = "warning", "待刷新", "-- 万亿"
        s1_sum = "未获取到两市成交额，请点击实时刷新"
    elif t_phase == "PRE_OPEN" and total_turnover_trillion < 0.2:
        s1_tone, s1_badge, s1_val = "warning", "盘前竞价", f"{total_turnover_trillion:.3f} 万亿"
        s1_sum = "当前处于早盘集合竞价阶段，待 09:30 连续竞价开盘后折算全天量能"
    else:
        eff_turnover = total_turnover_trillion * t_scale if t_phase == "INTRADAY" else total_turnover_trillion
        s1_val = (
            f"{total_turnover_trillion:.2f} 万亿 (预计{eff_turnover:.2f})"
            if t_phase == "INTRADAY"
            else f"{total_turnover_trillion:.3f} 万亿"
        )
        proj_prefix = f"盘中折算全天约 {eff_turnover:.2f} 万亿，" if t_phase == "INTRADAY" else ""
        if eff_turnover >= 2.0:
            s1_tone, s1_badge = "positive", "主线牛市"
            s1_sum = f"{proj_prefix}站稳 2 万亿生命线（{vol_ratio_txt or '量能充沛'}），主线趋势可积极参与"
        elif eff_turnover >= 1.5:
            s1_tone, s1_badge = "warning", "存量电风扇"
            s1_sum = f"{proj_prefix}处于 1.5~2 万亿存量博弈区（{vol_ratio_txt or '轮动为主'}），高抛低吸绝不追高"
        else:
            s1_tone, s1_badge = "danger", "极度危险"
            s1_sum = f"{proj_prefix}跌破 1.5 万亿生命线（{vol_ratio_txt or '流动性枯竭'}），严控仓位或空仓等右侧放量"

    signals.append(
        {
            "id": "turnover",
            "title": "1. 成交额生命线",
            "tone": s1_tone,
            "badge": s1_badge,
            "metric": s1_val,
            "summary": s1_sum,
            "rule": "宗主铁律：>2万亿主线可做；1.5~2万亿存量电风扇；<1.5万亿极度危险，宁可空仓等右侧。",
            "details": [
                {"label": "沪深两市成交额", "value": s1_val, "tone": s1_tone},
                {"label": "上证近5日量能变化", "value": vol_ratio_txt or "--", "tone": "neutral"},
            ],
        }
    )

    # ---- 2. 月线 MACD 定调 ----
    macd_details: list[dict[str, Any]] = []
    bear_cnt = 0
    bull_cnt = 0
    for (_, name), mbars in zip(core_indices, month_bars):
        closes = [b["close"] for b in mbars]
        m = _calc_macd(closes)
        if not m:
            continue
        if m["tone"] == "danger":
            bear_cnt += 1
        elif m["tone"] == "positive":
            bull_cnt += 1
        macd_details.append(
            {
                "label": name,
                "value": f"{m['state']} (DIF {m['dif']:+.1f} / DEA {m['dea']:+.1f})",
                "tone": m["tone"],
            }
        )

    if not macd_details:
        s2_tone, s2_badge = "warning", "数据待刷新"
        s2_sum = "核心指数月线 K 线暂未获取到，请稍后点击实时刷新"
    elif bear_cnt >= 2:
        s2_tone, s2_badge = "danger", f"{bear_cnt}/4 死叉走熊"
        s2_sum = "多指数月线 MACD 死叉且绿柱放大，属最高级别走熊警报，无法放量修复坚决防御"
    elif bear_cnt == 1:
        s2_tone, s2_badge = "warning", "分化预警"
        s2_sum = "部分核心指数月线走弱，回避弱势板块，聚焦月线多头方向"
    elif bull_cnt >= 3:
        s2_tone, s2_badge = "positive", f"{bull_cnt}/4 月线多头"
        s2_sum = "核心指数月线 MACD 维持多头格局，大周期趋势健康"
    else:
        s2_tone, s2_badge = "warning", "震荡收敛"
        s2_sum = "月线 MACD 处于收敛过渡区，等待放量选方向"

    signals.append(
        {
            "id": "monthly_macd",
            "title": "2. 月线 MACD 定调",
            "tone": s2_tone,
            "badge": s2_badge,
            "metric": f"{bull_cnt} 多 / {bear_cnt} 死叉" if macd_details else "待刷新",
            "summary": s2_sum,
            "rule": "宗主铁律：月线 MACD 死叉在 A 股历史上走熊概率极高，逃顶优先级高于一切。",
            "details": macd_details or [{"label": "核心指数月线", "value": "行情源连接超时，待刷新", "tone": "warning"}],
        }
    )

    # ---- 3. 量价结构与逃顶形态 ----
    pv_data_ok = len(day_bars[0]) >= 6 or len(day_bars[2]) >= 6
    pv_alerts: list[dict[str, str]] = []
    pv_alerts.extend(_scan_price_volume_patterns("上证指数", day_bars[0]))
    pv_alerts.extend(_scan_price_volume_patterns("科创50", day_bars[2]))

    # 银行护盘掩护出货剪刀差检测
    if len(bank_bars) >= 2 and len(csi1000_bars) >= 2:
        bk_chg = (bank_bars[-1]["close"] - bank_bars[-2]["close"]) / bank_bars[-2]["close"] * 100.0
        c1k_chg = (csi1000_bars[-1]["close"] - csi1000_bars[-2]["close"]) / csi1000_bars[-2]["close"] * 100.0
        if bk_chg >= 0.5 and c1k_chg <= -1.0:
            pv_alerts.append(
                {
                    "level": "danger",
                    "label": f"银行护盘剪刀差 (银行{bk_chg:+.2f}% vs 中证1000 {c1k_chg:+.2f}%)",
                    "desc": "拉权重银行护指数、中小盘失血，警惕掩护主线出货",
                }
            )

    danger_pv = [a for a in pv_alerts if a["level"] == "danger"]
    if not pv_data_ok:
        s3_tone, s3_badge = "warning", "数据待刷新"
        s3_sum = "日 K 线行情暂未获取到，无法校验量价逃顶形态，请稍后刷新"
    elif danger_pv:
        s3_tone, s3_badge = "danger", f"触发 {len(danger_pv)} 项高危"
        s3_sum = danger_pv[0]["label"] + "：" + danger_pv[0]["desc"]
    elif pv_alerts:
        s3_tone, s3_badge = "warning", f"提示 {len(pv_alerts)} 项"
        s3_sum = pv_alerts[0]["label"] + "：" + pv_alerts[0]["desc"]
    else:
        s3_tone, s3_badge = "positive", "无异常逃顶信号"
        s3_sum = "近期未触发阳包阴转阴包阳、放量大跌或银行护盘剪刀差"

    signals.append(
        {
            "id": "price_volume",
            "title": "3. 量价与逃顶形态",
            "tone": s3_tone,
            "badge": s3_badge,
            "metric": f"{len(pv_alerts)} 条信号" if pv_data_ok else "待刷新",
            "summary": s3_sum,
            "rule": "宗主铁律：放量大跌+缩量上涨=下跌中继；阳包阴次日阴包阳=逃命信号；拉银行护盘防掩护出货。",
            "details": [
                {"label": a["label"], "value": a["desc"], "tone": a["level"]}
                for a in pv_alerts
            ]
            or [
                {
                    "label": "形态扫描（上证/科创50/银行剪刀差）",
                    "value": "当前结构正常" if pv_data_ok else "日线数据暂未获取，待刷新",
                    "tone": "positive" if pv_data_ok else "warning",
                }
            ],
        }
    )

    # ---- 4. 宏观危机硬锚 ----
    macro_details: list[dict[str, Any]] = []
    macro_danger = False
    macro_warn = False

    y10 = us10y.get("yield_pct") if isinstance(us10y, dict) else None
    if y10 is not None:
        if y10 >= 5.0:
            macro_danger = True
            t_y10, y10_desc = "danger", f"{y10:.2f}% (破5%追命红线)"
        elif y10 >= 4.5:
            macro_warn = True
            t_y10, y10_desc = "warning", f"{y10:.2f}% (逼近5%警戒)"
        else:
            t_y10, y10_desc = "positive", f"{y10:.2f}% (安全区间)"
        macro_details.append({"label": "10Y 美债收益率", "value": y10_desc, "tone": t_y10})

    if len(nasdaq_bars) >= 60:
        ndq_closes = [b["close"] for b in nasdaq_bars]
        ndq_last = ndq_closes[-1]
        ma60 = _sma(ndq_closes, 60) or ndq_last
        diff60 = (ndq_last / ma60 - 1.0) * 100.0
        if diff60 < -2.0:
            macro_warn = True
            t_ndq = "danger"
        elif diff60 < 0:
            macro_warn = True
            t_ndq = "warning"
        else:
            t_ndq = "positive"
        macro_details.append(
            {"label": "纳斯达克 vs 60日线", "value": f"{ndq_last:.0f} ({diff60:+.2f}%)", "tone": t_ndq}
        )

    # 黄金 & BTC 同步失血检查
    btc_item = next((c for c in (crypto_tickers or []) if c.get("symbol") == "BTC"), None)
    btc_chg = float(btc_item["change_pct"]) if btc_item and btc_item.get("change_pct") is not None else None
    gold_chg = None
    if len(gold_bars) >= 2 and gold_bars[-2]["close"] > 0:
        gold_chg = (gold_bars[-1]["close"] - gold_bars[-2]["close"]) / gold_bars[-2]["close"] * 100.0
    if btc_chg is not None and gold_chg is not None:
        if btc_chg <= -3.0 and gold_chg <= -1.0:
            macro_danger = True
            macro_details.append(
                {
                    "label": "黄金 + BTC 流动性监测",
                    "value": f"同步失血 (金{gold_chg:+.2f}% / BTC{btc_chg:+.2f}%)",
                    "tone": "danger",
                }
            )
        else:
            macro_details.append(
                {
                    "label": "黄金 + BTC 流动性监测",
                    "value": f"正常 (金{gold_chg:+.2f}% / BTC{btc_chg:+.2f}%)",
                    "tone": "positive",
                }
            )

    has_macro_core = (y10 is not None) or (len(nasdaq_bars) >= 60)
    if not has_macro_core and not macro_details:
        s4_tone, s4_badge = "warning", "数据待刷新"
        s4_sum = "外围美债与美股均线数据暂未获取，请点击刷新核验流动性状态"
    elif macro_danger:
        s4_tone, s4_badge = "danger", "流动性警报"
        s4_sum = "触发宏观红线（美债破5%或黄金BTC同步失血），全球风险资产严防抽水"
    elif macro_warn or not has_macro_core:
        s4_tone, s4_badge = "warning", "高位承压" if has_macro_core else "部分待刷新"
        s4_sum = (
            "美债偏高或美股跌破60日生命线，注意外围波动传导"
            if has_macro_core
            else "部分外围行情获取超时，请结合美债与纳指60日线审慎观察"
        )
    else:
        s4_tone, s4_badge = "positive", "外围平稳"
        s4_sum = "美债低于警戒线、美股趋势健康，暂未出现美元流动性危机信号"

    signals.append(
        {
            "id": "macro_anchor",
            "title": "4. 宏观危机硬锚",
            "tone": s4_tone,
            "badge": s4_badge,
            "metric": f"10Y {y10:.2f}%" if y10 is not None else ("正常" if has_macro_core else "待刷新"),
            "summary": s4_sum,
            "rule": "宗主铁律：10Y美债站稳5%是全球高估值追命红线；流动性危机前夜黄金与BTC会同步先跌。",
            "details": macro_details or [{"label": "外围宏观数据源", "value": "连接超时，待刷新", "tone": "warning"}],
        }
    )

    # ---- 5. 情绪与封板生态 ----
    seal_rate = limit_stats.get("seal_rate_pct") if isinstance(limit_stats, dict) else None
    lu_cnt = limit_stats.get("limit_up_count") if isinstance(limit_stats, dict) else None
    open_cnt = limit_stats.get("open_count") if isinstance(limit_stats, dict) else None
    fng_val = crypto_fng.get("value") if isinstance(crypto_fng, dict) else None
    fng_lbl = crypto_fng.get("label") if isinstance(crypto_fng, dict) else ""

    if seal_rate is not None and seal_rate < 60:
        s5_tone, s5_badge = "danger", f"封板 {seal_rate}% 冰点"
        s5_sum = "炸板率高、接力生态极差，游资退潮期切忌盲目打板或追高"
    elif seal_rate is not None and seal_rate < 70:
        s5_tone, s5_badge = "warning", f"封板 {seal_rate}% 偏弱"
        s5_sum = "赚钱效应一般，只做核心辨识度或低吸，不追后排杂毛"
    elif seal_rate is not None:
        s5_tone, s5_badge = "positive", f"封板 {seal_rate}% 活跃"
        s5_sum = "短线封板承接良好，市场情绪具备一定赚钱效应"
    else:
        s5_tone, s5_badge = "warning", "数据待更新"
        s5_sum = "暂未拉到当日涨跌停统计"

    s5_details = [
        {
            "label": "A股涨停 / 炸板",
            "value": f"{lu_cnt if lu_cnt is not None else '--'} 家 / {open_cnt if open_cnt is not None else '--'} 家",
            "tone": s5_tone,
        },
        {
            "label": "封板成功率",
            "value": f"{seal_rate}%" if seal_rate is not None else "--",
            "tone": s5_tone,
        },
    ]
    if fng_val is not None:
        fng_tone = "danger" if fng_val <= 25 else ("warning" if fng_val >= 75 else "neutral")
        s5_details.append(
            {"label": "币圈恐慌贪婪指数", "value": f"{fng_val} · {fng_lbl}", "tone": fng_tone}
        )

    signals.append(
        {
            "id": "sentiment",
            "title": "5. 情绪与封板生态",
            "tone": s5_tone,
            "badge": s5_badge,
            "metric": f"涨停 {lu_cnt}" if lu_cnt is not None else "--",
            "summary": s5_sum,
            "rule": "宗主铁律：高位狂欢时利好即利空；真底是万物寂灭、无人讨论的冰点。",
            "details": s5_details,
        }
    )

    # ---- 6. 位置与均线标尺 ----
    pos_details: list[dict[str, Any]] = []
    high_crowded = 0
    low_cleared = 0
    kc50_summary = ""
    for (code, name), dbars in zip(core_indices, day_bars):
        if len(dbars) < 60:
            continue
        closes = [b["close"] for b in dbars]
        highs = [b["high"] for b in dbars]
        last_c = closes[-1]
        yr_high = max(highs)
        dd_pct = ((last_c - yr_high) / yr_high * 100.0) if yr_high > 0 else 0.0
        ma60 = _sma(closes, 60) or last_c
        ma250 = _sma(closes, 250) or ma60
        dev60 = (last_c / ma60 - 1.0) * 100.0
        dev250 = (last_c / ma250 - 1.0) * 100.0

        if dd_pct > -4.0 and dev60 > 6.0:
            zone, z_tone = "高位拥挤", "warning"
            high_crowded += 1
        elif dev60 < -3.0:
            zone, z_tone = "弱势半山腰", "danger"
        elif dd_pct <= -15.0 or dev250 < -5.0:
            zone, z_tone = "低位出清区", "positive"
            low_cleared += 1
        else:
            zone, z_tone = "中枢震荡", "neutral"

        if code == "sh000688":
            kc50_summary = f"科创50 {last_c:.0f} (距年高{dd_pct:.1f}%)"

        pos_details.append(
            {
                "label": f"{name} · {zone}",
                "value": f"距年高{dd_pct:.1f}% | 60日{dev60:+.1f}% | 年线{dev250:+.1f}%",
                "tone": z_tone,
            }
        )

    if not pos_details:
        s6_tone, s6_badge = "warning", "数据待刷新"
        s6_sum = "核心指数日线位置数据暂未获取，请点击刷新"
    elif high_crowded >= 2:
        s6_tone, s6_badge = "warning", "高位拥挤"
        s6_sum = "多指数逼近年度高点且偏离60日线较远，防范“利好落地即利空”"
    elif low_cleared >= 2:
        s6_tone, s6_badge = "positive", "低位价值区"
        s6_sum = "多指数回撤充分且企稳于60日均线附近，可按10份闲钱分批观察"
    else:
        s6_tone, s6_badge = "warning", "中枢/半山腰"
        s6_sum = f"多数指数处于震荡中枢或破位半山腰（{kc50_summary or '结构分化'}），不急于满仓接飞刀"

    signals.append(
        {
            "id": "position_ruler",
            "title": "6. 位置与均线标尺",
            "tone": s6_tone,
            "badge": s6_badge,
            "metric": kc50_summary or "位置监测",
            "summary": s6_sum,
            "rule": "宗主铁律：位置决定消息的性质——高位利好即利空，低位充分出清后利空出尽即利好。",
            "details": pos_details,
        }
    )

    # ---- 综合行动指令（逃顶/风控一票否决原则） ----
    red_items = [s for s in signals if s["tone"] == "danger"]
    yellow_items = [s for s in signals if s["tone"] == "warning"]
    green_items = [s for s in signals if s["tone"] == "positive"]

    if red_items:
        red_names = "、".join(s["title"].split(". ", 1)[-1] for s in red_items)
        overall_tone = "danger"
        headline = f"风控警报：{len(red_items)} 项红灯触发（{red_names}）"
        action_tip = "遵循散修宗「逃顶优先级高于一切」：严控总仓位、绝不在下跌中继接飞刀，保留充足现金等待右侧放量确认。"
    elif len(yellow_items) >= 3:
        overall_tone = "warning"
        headline = f"震荡博弈：{len(yellow_items)} 项黄灯提示，无强趋势主线"
        action_tip = "按「先手吃波段、后手不追高」执行：高抛低吸为主，遇急拉 15%~20% 分批兑现，严守止损与失效条件。"
    else:
        overall_tone = "positive"
        headline = f"趋势偏多：{len(green_items)} 项绿灯共振，无高危逃顶信号"
        action_tip = "大周期与量能配合健康：正面战场拿稳宽基/核心主线，游击仓位顺势而为，仍须提前写死失效止损线。"

    return {
        "overall": {
            "tone": overall_tone,
            "headline": headline,
            "action_tip": action_tip,
            "red_count": len(red_items),
            "yellow_count": len(yellow_items),
            "green_count": len(green_items),
        },
        "signals": signals,
    }

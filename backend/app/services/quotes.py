import json
import re
from datetime import datetime, timedelta, timezone
from typing import Optional
import httpx
from sqlalchemy.orm import Session

from ..models import Asset, FxRate

DEFAULT_FX_RATES = {
    "CNY": 1.0,
    "USD": 7.24,
    "HKD": 0.93,
    "USDT": 7.25,
    "USDC": 7.25,
}

TIMEOUT = 6.0
CN_TZ = timezone(timedelta(hours=8))


def ensure_default_fx(db: Session) -> dict[str, float]:
    rates: dict[str, float] = {}
    existing = {row.currency: row.rate_to_cny for row in db.query(FxRate).all()}
    for cur, default_val in DEFAULT_FX_RATES.items():
        if cur not in existing:
            db.add(FxRate(currency=cur, rate_to_cny=default_val, updated_at=datetime.utcnow()))
            rates[cur] = default_val
        else:
            rates[cur] = existing[cur]
    db.commit()
    return rates


def get_fx_map(db: Session) -> dict[str, float]:
    rates = ensure_default_fx(db)
    # Also attach BTC/CNY if BTC asset exists
    btc = db.query(Asset).filter(Asset.symbol == "BTC", Asset.market == "CRYPTO").first()
    if btc and btc.last_price > 0:
        rates["BTC"] = btc.last_price * rates.get("USDT", 7.25)
    else:
        rates["BTC"] = 680000.0
    return rates


def _format_tencent_code(symbol: str, market: str) -> str:
    sym = symbol.strip().upper()
    if market == "CN":
        clean = sym.replace(".SH", "").replace(".SZ", "").replace(".BJ", "")
        if sym.startswith(("SH", "SZ", "BJ")):
            return sym.lower()
        if clean.startswith(("6", "5", "9")):
            return f"sh{clean}"
        if clean.startswith(("0", "3", "1", "2")):
            return f"sz{clean}"
        if clean.startswith(("4", "8")):
            return f"bj{clean}"
        return f"sh{clean}"
    if market == "HK":
        clean = sym.replace(".HK", "").zfill(5)
        return f"r_hk{clean}"
    if market == "US":
        clean = sym.replace(".US", "")
        return f"us{clean}"
    return sym


async def fetch_tencent_quote(client: httpx.AsyncClient, symbol: str, market: str) -> Optional[dict]:
    code = _format_tencent_code(symbol, market)
    try:
        resp = await client.get(f"https://qt.gtimg.cn/q={code}", timeout=TIMEOUT)
        if resp.status_code != 200 or "~" not in resp.text:
            return None
        raw = resp.text.split('="', 1)[1].rsplit('"', 1)[0]
        parts = raw.split("~")
        if len(parts) < 35:
            return None
        name = parts[1].strip()
        price = float(parts[3]) if parts[3] else 0.0
        prev_close = float(parts[4]) if parts[4] else price
        if price <= 0 and prev_close > 0:
            price = prev_close
        if price <= 0:
            return None
        pct = ((price - prev_close) / prev_close * 100.0) if prev_close > 0 else 0.0
        return {
            "name": name,
            "price": round(price, 4),
            "prev_close": round(prev_close, 4),
            "change_pct": round(pct, 2),
            "is_estimated": False,
        }
    except Exception:
        return None


async def _fetch_tiantian_fundgz(client: httpx.AsyncClient, code: str) -> Optional[dict]:
    for url in (
        f"https://fundgz.1234567.com.cn/js/{code}.js",
        f"http://fundgz.1234567.com.cn/js/{code}.js",
    ):
        try:
            resp = await client.get(
                url,
                headers={"Referer": "https://fund.eastmoney.com/"},
                timeout=TIMEOUT,
            )
            if resp.status_code != 200:
                continue
            match = re.search(r"jsonpgz\((\{.*\})\)", resp.text)
            if not match:
                continue
            return json.loads(match.group(1))
        except Exception:
            continue
    return None


async def _fetch_fund_chinese_name(client: httpx.AsyncClient, code: str) -> str:
    gz = await _fetch_tiantian_fundgz(client, code)
    if gz and gz.get("name"):
        return str(gz["name"]).strip()
    try:
        resp = await client.get(
            f"https://fund.eastmoney.com/pingzhongdata/{code}.js",
            headers={"Referer": "https://fund.eastmoney.com/"},
            timeout=TIMEOUT,
        )
        if resp.status_code == 200:
            m = re.search(r'fS_name\s*=\s*"([^"]+)"', resp.text)
            if m and m.group(1).strip():
                return m.group(1).strip()
    except Exception:
        pass
    return code


async def fetch_otc_fund_quote(
    client: httpx.AsyncClient, symbol: str, resolve_name: bool = False
) -> Optional[dict]:
    code = re.sub(r"\D", "", symbol)
    if not code:
        return None

    today_str = datetime.now(CN_TZ).date().isoformat()
    latest_fsrq = ""
    latest_dwjz = 0.0
    prev_dwjz = 0.0
    latest_pct = 0.0

    # 1. Check Eastmoney official historical/latest confirmed NAV API
    try:
        resp = await client.get(
            f"https://api.fund.eastmoney.com/f10/lsjz?fundCode={code}&pageIndex=1&pageSize=2",
            headers={"Referer": "https://fundf10.eastmoney.com/"},
            timeout=TIMEOUT,
        )
        if resp.status_code == 200:
            items = resp.json().get("Data", {}).get("LSJZList") or []
            if items:
                latest = items[0]
                latest_fsrq = str(latest.get("FSRQ") or "").strip()
                latest_dwjz = float(latest.get("DWJZ") or 0)
                prev_dwjz = float(items[1].get("DWJZ") or latest_dwjz) if len(items) > 1 else latest_dwjz
                latest_pct = float(latest.get("JZZZL") or 0)
    except Exception:
        pass

    # Case A: Today's official confirmed NAV is already published
    if latest_fsrq == today_str and latest_dwjz > 0:
        fund_name = await _fetch_fund_chinese_name(client, code) if resolve_name else code
        return {
            "name": fund_name,
            "price": round(latest_dwjz, 4),
            "prev_close": round(prev_dwjz if prev_dwjz > 0 else latest_dwjz, 4),
            "change_pct": round(latest_pct, 2),
            "is_estimated": False,
        }

    # Case B: Today's official NAV is not published yet -> check Tiantian intraday estimate for today
    gz = await _fetch_tiantian_fundgz(client, code)
    if gz:
        gz_name = str(gz.get("name") or code).strip()
        gz_dwjz = float(gz.get("dwjz") or 0)
        gz_gsz = float(gz.get("gsz") or 0)
        gz_gszzl = float(gz.get("gszzl") or 0)
        gz_date = str(gz.get("gztime") or "")[:10]
        if gz_date == today_str and gz_gsz > 0:
            base_prev = latest_dwjz if latest_dwjz > 0 else (gz_dwjz if gz_dwjz > 0 else gz_gsz)
            return {
                "name": gz_name,
                "price": round(gz_gsz, 4),
                "prev_close": round(base_prev, 4),
                "change_pct": round(gz_gszzl, 2),
                "is_estimated": True,
            }
        # Non-trading day or no today's estimate: hold latest confirmed NAV with 0% today change
        base_nav = latest_dwjz if latest_dwjz > 0 else gz_dwjz
        if base_nav > 0:
            return {
                "name": gz_name,
                "price": round(base_nav, 4),
                "prev_close": round(base_nav, 4),
                "change_pct": 0.0,
                "is_estimated": False,
            }

    # Case C: Fallback if fundgz has no entry (e.g. pure bond / money fund / QDII)
    if latest_dwjz > 0:
        fund_name = await _fetch_fund_chinese_name(client, code) if resolve_name else code
        return {
            "name": fund_name,
            "price": round(latest_dwjz, 4),
            "prev_close": round(latest_dwjz, 4),
            "change_pct": 0.0,
            "is_estimated": False,
        }
    return None


async def fetch_otc_fund_nav_by_date(
    client: httpx.AsyncClient, symbol: str, target_date: str
) -> Optional[dict]:
    """Fetch official confirmed NAV for a specific YYYY-MM-DD date with redundant fallback."""
    code = re.sub(r"\D", "", symbol)
    if not code:
        return None

    # Primary: Eastmoney official historical NAV API (FSRQ == target_date, ~3 months window)
    try:
        resp = await client.get(
            f"https://api.fund.eastmoney.com/f10/lsjz?fundCode={code}&pageIndex=1&pageSize=60",
            headers={"Referer": "https://fundf10.eastmoney.com/"},
            timeout=TIMEOUT,
        )
        if resp.status_code == 200:
            items = resp.json().get("Data", {}).get("LSJZList") or []
            for item in items:
                fsrq = str(item.get("FSRQ") or "").strip()
                dwjz = float(item.get("DWJZ") or 0)
                if fsrq == target_date and dwjz > 0:
                    return {
                        "date": fsrq,
                        "nav": round(dwjz, 4),
                        "source": "eastmoney_lsjz",
                    }
    except Exception:
        pass

    # Fallback: Tiantian pingzhongdata JS trend array (redundant source, explicit +08:00 timezone)
    try:
        resp = await client.get(
            f"https://fund.eastmoney.com/pingzhongdata/{code}.js",
            headers={"Referer": "https://fund.eastmoney.com/"},
            timeout=TIMEOUT,
        )
        if resp.status_code == 200:
            match = re.search(r"Data_netWorthTrend\s*=\s*(\[.*?\]);", resp.text)
            if match:
                trend = json.loads(match.group(1))
                for point in reversed(trend[-90:]):
                    ts_ms = point.get("x")
                    nav_val = float(point.get("y") or 0)
                    if ts_ms and nav_val > 0:
                        dt_str = datetime.fromtimestamp(ts_ms / 1000.0, tz=CN_TZ).date().isoformat()
                        if dt_str == target_date:
                            return {
                                "date": dt_str,
                                "nav": round(nav_val, 4),
                                "source": "tiantian_pingzhongdata",
                            }
    except Exception:
        pass

    return None


async def fetch_crypto_quote(client: httpx.AsyncClient, symbol: str) -> Optional[dict]:
    sym = symbol.strip().upper().replace("/USDT", "").replace("-USDT", "").replace("USDT", "")
    if sym in ("USDT", "USDC", "FDUSD", "DAI"):
        return {
            "name": sym,
            "price": 1.0,
            "prev_close": 1.0,
            "change_pct": 0.0,
            "is_estimated": False,
        }
    pair = f"{sym}USDT"
    # Try Binance first
    try:
        resp = await client.get(f"https://api.binance.com/api/v3/ticker/24hr?symbol={pair}", timeout=TIMEOUT)
        if resp.status_code == 200:
            data = resp.json()
            price = float(data["lastPrice"])
            prev = float(data.get("prevClosePrice") or price)
            pct = float(data.get("priceChangePercent") or 0.0)
            return {
                "name": sym,
                "price": price,
                "prev_close": prev,
                "change_pct": round(pct, 2),
                "is_estimated": False,
            }
    except Exception:
        pass

    # Fallback: OKX public ticker
    try:
        resp = await client.get(f"https://www.okx.com/api/v5/market/ticker?instId={sym}-USDT", timeout=TIMEOUT)
        if resp.status_code == 200:
            payload = resp.json()
            if payload.get("data"):
                item = payload["data"][0]
                price = float(item["last"])
                open24 = float(item.get("open24h") or price)
                pct = ((price - open24) / open24 * 100.0) if open24 > 0 else 0.0
                return {
                    "name": sym,
                    "price": price,
                    "prev_close": open24,
                    "change_pct": round(pct, 2),
                    "is_estimated": False,
                }
    except Exception:
        pass
    return None


async def refresh_fx_rates(db: Session) -> dict[str, float]:
    rates = ensure_default_fx(db)
    try:
        async with httpx.AsyncClient() as client:
            resp = await client.get("https://open.er-api.com/v6/latest/USD", timeout=TIMEOUT)
            if resp.status_code == 200:
                data = resp.json()
                cny_per_usd = float(data["rates"]["CNY"])
                hkd_per_usd = float(data["rates"]["HKD"])
                updates = {
                    "USD": round(cny_per_usd, 4),
                    "USDT": round(cny_per_usd, 4),
                    "USDC": round(cny_per_usd, 4),
                    "HKD": round(cny_per_usd / hkd_per_usd, 4),
                }
                for cur, val in updates.items():
                    row = db.query(FxRate).filter(FxRate.currency == cur).first()
                    if row:
                        row.rate_to_cny = val
                        row.updated_at = datetime.utcnow()
                    else:
                        db.add(FxRate(currency=cur, rate_to_cny=val, updated_at=datetime.utcnow()))
                    rates[cur] = val
                db.commit()
    except Exception:
        pass
    return rates


async def lookup_quote(symbol: str, market: str, asset_class: str) -> Optional[dict]:
    async with httpx.AsyncClient() as client:
        if asset_class == "OTC_FUND":
            return await fetch_otc_fund_quote(client, symbol, resolve_name=True)
        if market == "CRYPTO" or asset_class in ("CRYPTO_SPOT", "CRYPTO_FUTURES"):
            return await fetch_crypto_quote(client, symbol)
        return await fetch_tencent_quote(client, symbol, market)


async def refresh_all_asset_quotes(db: Session) -> dict:
    await refresh_fx_rates(db)
    assets = db.query(Asset).all()
    updated = 0
    failed = 0
    async with httpx.AsyncClient() as client:
        for asset in assets:
            if asset.asset_class == "CASH":
                continue
            quote = None
            if asset.asset_class == "OTC_FUND":
                quote = await fetch_otc_fund_quote(client, asset.symbol)
            elif asset.market == "CRYPTO" or asset.asset_class in ("CRYPTO_SPOT", "CRYPTO_FUTURES"):
                quote = await fetch_crypto_quote(client, asset.symbol)
            else:
                quote = await fetch_tencent_quote(client, asset.symbol, asset.market)

            if quote and quote["price"] > 0:
                asset.last_price = quote["price"]
                asset.prev_close = quote["prev_close"]
                asset.price_change_pct = quote["change_pct"]
                asset.is_estimated = quote["is_estimated"]
                asset.price_updated_at = datetime.utcnow()
                updated += 1
            else:
                failed += 1
    db.commit()
    return {"updated": updated, "failed": failed, "timestamp": datetime.utcnow().isoformat()}

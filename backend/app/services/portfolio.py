import csv
import hashlib
import io
import json
import re
from datetime import date, datetime
from pathlib import Path
import sqlite3
from typing import Optional
from sqlalchemy.orm import Session, joinedload

from ..models import (
    Account,
    AppSetting,
    Asset,
    CashFlow,
    PortfolioSnapshot,
    Position,
    Transaction,
)
from .quotes import get_fx_map

# Reference per-share annual cash dividends (CNY) used ONLY when Asset.annual_dividend is unset
DEFAULT_ANNUAL_DIVIDENDS: dict[str, float] = {
    "600036": 2.00,   # 招商银行
    "600900": 0.943,  # 长江电力
    "603345": 2.70,   # 安井食品
    "000333": 3.50,   # 美的集团
    "600941": 4.70,   # 中国移动
    "601088": 2.26,   # 中国神华
    "601398": 0.308,  # 工商银行
    "601939": 0.40,   # 建设银行
    "600519": 51.40,  # 贵州茅台
    "600377": 0.49,   # 宁沪高速
    "601899": 0.92,   # 紫金矿业（含中期派息参考）
}


def _clean_symbol_digits(sym: str) -> str:
    base = (sym or "").strip().upper().split(".")[0]
    return re.sub(r"^(SH|SZ|BJ)(?=\d{6}$)", "", base)


def _classify_turtle_zone(yield_pct: float) -> tuple[str, str]:
    if yield_pct >= 5.0:
        return "建仓区 (≥5%)", "positive"
    if yield_pct >= 3.0:
        return "观察区 (3%~5%)", "warning"
    return "偏贵/减仓区 (<3%)", "danger"


ASSET_CLASS_LABELS = {
    "A_STOCK": "A股",
    "HK_US": "港美股",
    "ETF": "场内基金",
    "OTC_FUND": "场外基金",
    "CRYPTO_SPOT": "加密现货",
    "CRYPTO_FUTURES": "合约/链上",
    "CASH": "现金活钱",
    "RECEIVABLE": "应收借款",
}

NON_INVEST_TYPES = ("CASH", "RECEIVABLE")

DEFAULT_SETTINGS = {
    "display_currency": "CNY",
    "color_scheme": "CN_RED_UP",
    "cost_method": "DILUTED",
    "privacy_mode": "false",
    "theme": "light",
}


def get_settings_dict(db: Session) -> dict:
    rows = {r.key: r.value for r in db.query(AppSetting).all()}
    result = dict(DEFAULT_SETTINGS)
    result.update(rows)
    return {
        "display_currency": result["display_currency"],
        "color_scheme": result["color_scheme"],
        "cost_method": result["cost_method"],
        "privacy_mode": result["privacy_mode"].lower() == "true",
        "theme": result["theme"],
    }


def update_settings(db: Session, payload: dict) -> dict:
    for key, val in payload.items():
        if val is None or key not in DEFAULT_SETTINGS:
            continue
        str_val = "true" if val is True else ("false" if val is False else str(val))
        row = db.query(AppSetting).filter(AppSetting.key == key).first()
        if row:
            row.value = str_val
        else:
            db.add(AppSetting(key=key, value=str_val))
    db.commit()
    return get_settings_dict(db)


def get_or_create_asset(
    db: Session,
    symbol: str,
    name: Optional[str],
    asset_class: str,
    market: str,
    currency: str,
    last_price: Optional[float] = None,
    tags: Optional[str] = None,
) -> Asset:
    sym = symbol.strip().upper()
    asset = db.query(Asset).filter(Asset.symbol == sym, Asset.market == market).first()
    if asset:
        if name and not asset.name:
            asset.name = name
        if last_price and last_price > 0 and asset.last_price <= 0:
            asset.last_price = last_price
            asset.prev_close = last_price
        if tags is not None:
            asset.tags = tags
        return asset

    price_val = last_price if (last_price and last_price > 0) else 0.0
    asset = Asset(
        symbol=sym,
        name=name or sym,
        asset_class=asset_class,
        market=market,
        currency=currency,
        last_price=price_val,
        prev_close=price_val,
        price_change_pct=0.0,
        tags=tags,
    )
    db.add(asset)
    db.flush()
    return asset


def upsert_position_reconcile(
    db: Session,
    account_id: int,
    symbol: str,
    name: Optional[str],
    asset_class: str,
    market: str,
    currency: str,
    quantity: float,
    avg_cost: float,
    last_price: Optional[float] = None,
    tags: Optional[str] = None,
    note: Optional[str] = None,
) -> Position:
    asset = get_or_create_asset(
        db, symbol=symbol, name=name, asset_class=asset_class,
        market=market, currency=currency, last_price=last_price or avg_cost, tags=tags,
    )
    pos = db.query(Position).filter(
        Position.account_id == account_id, Position.asset_id == asset.id
    ).first()

    fx = get_fx_map(db).get(currency, 1.0)
    if pos:
        diff_qty = quantity - pos.quantity
        pos.quantity = quantity
        pos.avg_cost = avg_cost
        pos.diluted_cost = avg_cost
        pos.updated_at = datetime.utcnow()
        if abs(diff_qty) > 1e-9 or note:
            db.add(Transaction(
                account_id=account_id,
                asset_id=asset.id,
                tx_type="ADJUSTMENT",
                quantity=diff_qty,
                price=avg_cost,
                amount=abs(diff_qty) * avg_cost,
                fee=0.0,
                currency=currency,
                fx_rate_to_cny=fx,
                tx_time=datetime.utcnow(),
                note=note or "一键平账校准持仓",
            ))
    else:
        pos = Position(
            account_id=account_id,
            asset_id=asset.id,
            quantity=quantity,
            avg_cost=avg_cost,
            diluted_cost=avg_cost,
            realized_pnl=0.0,
        )
        db.add(pos)
        db.add(Transaction(
            account_id=account_id,
            asset_id=asset.id,
            tx_type="ADJUSTMENT",
            quantity=quantity,
            price=avg_cost,
            amount=quantity * avg_cost,
            fee=0.0,
            currency=currency,
            fx_rate_to_cny=fx,
            tx_time=datetime.utcnow(),
            note=note or "初始化持仓快照",
        ))
    db.commit()
    db.refresh(pos)
    record_today_snapshot(db)
    return pos


def record_transaction(
    db: Session,
    account_id: int,
    tx_type: str,
    symbol: Optional[str],
    name: Optional[str],
    asset_class: str,
    market: str,
    currency: str,
    quantity: float,
    price: float,
    amount: Optional[float],
    fee: float,
    tx_time: Optional[datetime],
    note: Optional[str],
    update_cash: bool = False,
    fingerprint: Optional[str] = None,
) -> Transaction:
    account = db.query(Account).filter(Account.id == account_id).first()
    if not account:
        raise ValueError("Account not found")

    fx = get_fx_map(db).get(currency, 1.0)
    calc_amount = amount if amount is not None else (quantity * price)
    tx_dt = tx_time or datetime.utcnow()

    asset = None
    if symbol:
        asset = get_or_create_asset(
            db, symbol=symbol, name=name, asset_class=asset_class,
            market=market, currency=currency, last_price=price if price > 0 else None,
        )

    tx = Transaction(
        account_id=account_id,
        asset_id=asset.id if asset else None,
        tx_type=tx_type.upper(),
        quantity=quantity,
        price=price,
        amount=calc_amount,
        fee=fee,
        currency=currency,
        fx_rate_to_cny=fx,
        tx_time=tx_dt,
        note=note,
        fingerprint=fingerprint,
    )
    db.add(tx)

    # Update Position based on tx_type
    if asset and tx.tx_type in ("BUY", "SELL", "DIVIDEND", "AIRDROP", "STAKING"):
        pos = db.query(Position).filter(
            Position.account_id == account_id, Position.asset_id == asset.id
        ).first()
        if not pos:
            pos = Position(account_id=account_id, asset_id=asset.id, quantity=0.0, avg_cost=0.0, diluted_cost=0.0, realized_pnl=0.0)
            db.add(pos)
            db.flush()

        if tx.tx_type == "BUY":
            old_total_cost = pos.quantity * pos.avg_cost
            old_diluted_total = pos.quantity * pos.diluted_cost
            new_qty = pos.quantity + quantity
            buy_cost = calc_amount + fee
            if new_qty > 0:
                pos.avg_cost = (old_total_cost + buy_cost) / new_qty
                pos.diluted_cost = (old_diluted_total + buy_cost) / new_qty
            pos.quantity = new_qty
            if update_cash:
                account.cash_balance -= buy_cost

        elif tx.tx_type == "SELL":
            sell_proceeds = calc_amount - fee
            old_diluted_total = pos.quantity * pos.diluted_cost
            realized = (price - pos.avg_cost) * quantity - fee
            pos.realized_pnl += realized
            new_qty = max(0.0, pos.quantity - quantity)
            if new_qty > 1e-9:
                pos.diluted_cost = (old_diluted_total - sell_proceeds) / new_qty
            else:
                pos.diluted_cost = 0.0
                pos.avg_cost = 0.0
            pos.quantity = new_qty
            if update_cash:
                account.cash_balance += sell_proceeds

        elif tx.tx_type == "DIVIDEND":
            pos.realized_pnl += calc_amount
            if pos.quantity > 1e-9:
                pos.diluted_cost = (pos.quantity * pos.diluted_cost - calc_amount) / pos.quantity
            if update_cash:
                account.cash_balance += calc_amount

        elif tx.tx_type in ("AIRDROP", "STAKING"):
            # Zero-cost token acquisition
            old_total_cost = pos.quantity * pos.avg_cost
            old_diluted_total = pos.quantity * pos.diluted_cost
            new_qty = pos.quantity + quantity
            if new_qty > 1e-9:
                pos.avg_cost = old_total_cost / new_qty
                pos.diluted_cost = old_diluted_total / new_qty
            pos.quantity = new_qty

    elif tx.tx_type == "FUTURES_PNL":
        if account.tracking_mode == "SNAPSHOT":
            account.snapshot_value += calc_amount - fee
        else:
            account.cash_balance += calc_amount - fee

    db.commit()
    db.refresh(tx)
    record_today_snapshot(db)
    return tx


def record_cash_flow(
    db: Session,
    account_id: int,
    flow_type: str,
    amount: float,
    currency: Optional[str],
    flow_time: Optional[datetime],
    note: Optional[str],
) -> CashFlow:
    account = db.query(Account).filter(Account.id == account_id).first()
    if not account:
        raise ValueError("Account not found")
    cur = currency or account.base_currency
    fx = get_fx_map(db).get(cur, 1.0)
    ft = flow_type.upper()

    cf = CashFlow(
        account_id=account_id,
        flow_type=ft,
        amount=abs(amount),
        currency=cur,
        fx_rate_to_cny=fx,
        flow_time=flow_time or datetime.utcnow(),
        note=note,
    )
    db.add(cf)

    signed = abs(amount) if ft in ("DEPOSIT", "TRANSFER_IN") else -abs(amount)
    if account.tracking_mode == "SNAPSHOT":
        account.snapshot_value += signed
    else:
        account.cash_balance += signed

    # Adjust TWR shares so deposits/withdrawals don't distort NAV
    # (non-investment accounts such as CASH / RECEIVABLE are excluded from NAV entirely).
    # Never mutate a previous day's historical snapshot when recording a cash flow before 15:35.
    today = date.today()
    latest_snap = db.query(PortfolioSnapshot).order_by(PortfolioSnapshot.snap_date.desc()).first()
    is_invest_flow = ft in ("DEPOSIT", "WITHDRAW") and account.account_type not in NON_INVEST_TYPES
    delta_cny = signed * fx
    pending_new_shares: Optional[float] = None

    if latest_snap and latest_snap.nav_unit > 0 and is_invest_flow:
        new_shares = max(0.0, latest_snap.total_shares + delta_cny / latest_snap.nav_unit)
        if latest_snap.snap_date == today:
            latest_snap.total_shares = new_shares
            latest_snap.net_deposit_cny += delta_cny
        else:
            pending_new_shares = new_shares

    db.commit()
    db.refresh(cf)
    today_snap = record_today_snapshot(db)
    if pending_new_shares is not None and today_snap:
        today_snap.total_shares = round(pending_new_shares, 4)
        db.commit()
        record_today_snapshot(db)
    return cf


def record_internal_transfer(
    db: Session,
    from_account_id: int,
    to_account_id: int,
    amount: float,
    currency: Optional[str],
    transfer_time: Optional[datetime],
    note: Optional[str],
) -> dict:
    if from_account_id == to_account_id:
        raise ValueError("转出与转入账户不能相同")
    src = db.query(Account).filter(Account.id == from_account_id).first()
    dst = db.query(Account).filter(Account.id == to_account_id).first()
    if not src or not dst:
        raise ValueError("账户不存在")

    cur = currency or src.base_currency
    fx = get_fx_map(db).get(cur, 1.0)
    dt = transfer_time or datetime.utcnow()
    amt = abs(amount)

    cf_out = CashFlow(
        account_id=src.id,
        flow_type="TRANSFER_OUT",
        amount=amt,
        currency=cur,
        fx_rate_to_cny=fx,
        flow_time=dt,
        note=note or f"划转至 {dst.name}",
    )
    cf_in = CashFlow(
        account_id=dst.id,
        flow_type="TRANSFER_IN",
        amount=amt,
        currency=cur,
        fx_rate_to_cny=fx,
        flow_time=dt,
        note=note or f"来自 {src.name} 划转",
    )
    db.add_all([cf_out, cf_in])

    if src.tracking_mode == "SNAPSHOT":
        src.snapshot_value = max(0.0, src.snapshot_value - amt)
    else:
        src.cash_balance -= amt

    dst_amt = amt * fx / get_fx_map(db).get(dst.base_currency, 1.0)
    if dst.tracking_mode == "SNAPSHOT":
        dst.snapshot_value += dst_amt
    else:
        dst.cash_balance += dst_amt

    db.commit()
    record_today_snapshot(db)
    return {"from_account": src.name, "to_account": dst.name, "amount": amt, "currency": cur}


def compute_portfolio_state(db: Session) -> dict:
    fx_map = get_fx_map(db)
    settings = get_settings_dict(db)
    cost_method = settings["cost_method"]

    accounts = db.query(Account).options(joinedload(Account.positions).joinedload(Position.asset)).all()
    flows = db.query(CashFlow).all()
    acc_type_map = {a.id: a.account_type for a in accounts}

    # Pre-aggregate per-account cash flows; investment return excludes CASH/RECEIVABLE accounts
    acc_deposits: dict[int, float] = {}
    acc_withdraws: dict[int, float] = {}
    total_deposit_cny = 0.0
    total_withdraw_cny = 0.0
    for f in flows:
        val_cny = f.amount * f.fx_rate_to_cny
        if f.flow_type in ("DEPOSIT", "TRANSFER_IN"):
            acc_deposits[f.account_id] = acc_deposits.get(f.account_id, 0.0) + val_cny
        elif f.flow_type in ("WITHDRAW", "TRANSFER_OUT"):
            acc_withdraws[f.account_id] = acc_withdraws.get(f.account_id, 0.0) + val_cny
        if acc_type_map.get(f.account_id) not in NON_INVEST_TYPES:
            if f.flow_type == "DEPOSIT":
                total_deposit_cny += val_cny
            elif f.flow_type == "WITHDRAW":
                total_withdraw_cny += val_cny

    total_asset_cny = 0.0
    invest_asset_cny = 0.0
    holdings_value_cny = 0.0
    broker_cash_cny = 0.0
    non_invest_cny = 0.0
    cash_only_non_invest_cny = 0.0
    receivable_cny = 0.0
    total_today_pnl_cny = 0.0
    total_unrealized_pnl_cny = 0.0
    total_realized_pnl_cny = 0.0

    class_totals: dict[str, dict] = {}
    currency_totals: dict[str, float] = {}
    account_cards = []
    position_rows = []

    for acc in accounts:
        acc_fx = fx_map.get(acc.base_currency, 1.0)
        acc_market_cny = 0.0
        acc_today_pnl_cny = 0.0
        acc_cost_cny = 0.0

        if acc.tracking_mode == "SNAPSHOT":
            val_cny = acc.snapshot_value * acc_fx
            acc_market_cny = val_cny
            cls_key = (
                "CRYPTO_FUTURES" if acc.account_type in ("CRYPTO_FUTURES", "ONCHAIN")
                else ("CASH" if acc.account_type == "CASH"
                else ("RECEIVABLE" if acc.account_type == "RECEIVABLE" else acc.account_type))
            )
            if acc.include_in_total:
                class_totals.setdefault(cls_key, {"value_cny": 0.0, "today_pnl_cny": 0.0})
                class_totals[cls_key]["value_cny"] += val_cny
                currency_totals[acc.base_currency] = currency_totals.get(acc.base_currency, 0.0) + val_cny
        else:
            # Cash inside account
            cash_cny = acc.cash_balance * acc_fx
            acc_market_cny += cash_cny
            if acc.include_in_total and abs(cash_cny) > 0.01:
                class_totals.setdefault("CASH", {"value_cny": 0.0, "today_pnl_cny": 0.0})
                class_totals["CASH"]["value_cny"] += cash_cny
                currency_totals[acc.base_currency] = currency_totals.get(acc.base_currency, 0.0) + cash_cny

            for pos in acc.positions:
                if pos.quantity <= 1e-9:
                    continue
                asset = pos.asset
                a_fx = fx_map.get(asset.currency, 1.0)
                price = asset.last_price if asset.last_price > 0 else pos.avg_cost
                prev_close = asset.prev_close if asset.prev_close > 0 else price
                unit_cost = pos.diluted_cost if cost_method == "DILUTED" else pos.avg_cost

                mv_native = pos.quantity * price
                mv_cny = mv_native * a_fx
                cost_native = pos.quantity * unit_cost
                cost_cny = cost_native * a_fx
                unrealized_native = mv_native - cost_native
                unrealized_cny = unrealized_native * a_fx
                pnl_pct = ((price - unit_cost) / abs(unit_cost) * 100.0) if abs(unit_cost) > 1e-9 else 0.0
                today_native = pos.quantity * (price - prev_close)
                today_cny = today_native * a_fx

                acc_market_cny += mv_cny
                acc_cost_cny += cost_cny
                acc_today_pnl_cny += today_cny

                if acc.include_in_total:
                    total_unrealized_pnl_cny += unrealized_cny
                    total_realized_pnl_cny += pos.realized_pnl * a_fx
                    cls_key = asset.asset_class
                    class_totals.setdefault(cls_key, {"value_cny": 0.0, "today_pnl_cny": 0.0})
                    class_totals[cls_key]["value_cny"] += mv_cny
                    class_totals[cls_key]["today_pnl_cny"] += today_cny
                    currency_totals[asset.currency] = currency_totals.get(asset.currency, 0.0) + mv_cny

                clean_sym = _clean_symbol_digits(asset.symbol)
                eff_div = (
                    float(asset.annual_dividend)
                    if asset.annual_dividend is not None
                    else DEFAULT_ANNUAL_DIVIDENDS.get(clean_sym)
                )
                div_yield_pct = (
                    round((eff_div / price) * 100.0, 2)
                    if eff_div is not None and eff_div > 0 and price > 0
                    else None
                )
                est_annual_div_cny = (
                    round(pos.quantity * eff_div * fx_map.get(asset.currency, 1.0), 2)
                    if eff_div is not None and eff_div > 0
                    else 0.0
                )
                discipline_alert: Optional[str] = None
                if price > 0:
                    if pos.stop_loss_price is not None and pos.stop_loss_price > 0 and price <= pos.stop_loss_price:
                        discipline_alert = "STOP_LOSS"
                    elif pos.take_profit_price is not None and pos.take_profit_price > 0 and price >= pos.take_profit_price:
                        discipline_alert = "TAKE_PROFIT"

                position_rows.append({
                    "id": pos.id,
                    "account_id": acc.id,
                    "account_name": acc.name,
                    "asset_id": asset.id,
                    "symbol": asset.symbol,
                    "name": asset.name,
                    "asset_class": asset.asset_class,
                    "asset_class_label": ASSET_CLASS_LABELS.get(asset.asset_class, asset.asset_class),
                    "market": asset.market,
                    "currency": asset.currency,
                    "quantity": round(pos.quantity, 6),
                    "avg_cost": round(pos.avg_cost, 4),
                    "diluted_cost": round(pos.diluted_cost, 4),
                    "display_cost": round(unit_cost, 4),
                    "last_price": round(price, 4),
                    "price_change_pct": round(asset.price_change_pct, 2),
                    "is_estimated": asset.is_estimated,
                    "market_value_native": round(mv_native, 2),
                    "market_value_cny": round(mv_cny, 2),
                    "unrealized_pnl_native": round(unrealized_native, 2),
                    "unrealized_pnl_cny": round(unrealized_cny, 2),
                    "pnl_pct": round(pnl_pct, 2),
                    "today_pnl_cny": round(today_cny, 2),
                    "realized_pnl_native": round(pos.realized_pnl, 2),
                    "tags": [t.strip() for t in (asset.tags or "").split(",") if t.strip()],
                    "stop_loss_price": pos.stop_loss_price,
                    "take_profit_price": pos.take_profit_price,
                    "thesis_note": pos.thesis_note,
                    "annual_dividend": eff_div,
                    "custom_annual_dividend": (
                        round(float(asset.annual_dividend), 4)
                        if asset.annual_dividend is not None
                        else None
                    ),
                    "dividend_yield_pct": div_yield_pct,
                    "est_annual_dividend_cny": est_annual_div_cny,
                    "discipline_alert": discipline_alert,
                    "account_include_in_total": bool(acc.include_in_total),
                    "account_is_archived": bool(acc.is_archived),
                })

        if acc.include_in_total and not acc.is_archived:
            total_asset_cny += acc_market_cny
            total_today_pnl_cny += acc_today_pnl_cny
            if acc.account_type in NON_INVEST_TYPES:
                non_invest_cny += acc_market_cny
                if acc.account_type == "RECEIVABLE":
                    receivable_cny += acc_market_cny
                else:
                    cash_only_non_invest_cny += acc_market_cny
            else:
                invest_asset_cny += acc_market_cny
                acc_idle_cash_cny = 0.0 if acc.tracking_mode == "SNAPSHOT" else (acc.cash_balance * acc_fx)
                broker_cash_cny += acc_idle_cash_cny
                holdings_value_cny += acc_market_cny - acc_idle_cash_cny

        acc_dep = acc_deposits.get(acc.id, 0.0)
        acc_wd = acc_withdraws.get(acc.id, 0.0)
        acc_pnl = (acc_market_cny + acc_wd - acc_dep) if acc_dep > 0 else 0.0
        acc_ret_pct = (acc_pnl / acc_dep * 100.0) if acc_dep > 0 else 0.0

        account_cards.append({
            "id": acc.id,
            "name": acc.name,
            "account_type": acc.account_type,
            "platform": acc.platform,
            "base_currency": acc.base_currency,
            "tracking_mode": acc.tracking_mode,
            "cash_balance": round(acc.cash_balance, 2),
            "snapshot_value": round(acc.snapshot_value, 2),
            "total_value_cny": round(acc_market_cny, 2),
            "today_pnl_cny": round(acc_today_pnl_cny, 2),
            "total_deposit_cny": round(acc_dep, 2),
            "total_withdraw_cny": round(acc_wd, 2),
            "account_pnl_cny": round(acc_pnl, 2),
            "account_return_pct": round(acc_ret_pct, 2),
            "include_in_total": acc.include_in_total,
            "is_archived": bool(acc.is_archived),
            "position_count": sum(1 for p in acc.positions if p.quantity > 1e-9),
            "note": acc.note,
        })

    # Compute investment PnL cleanly (excludes CASH/RECEIVABLE so loans & cash never dilute investment return)
    net_deposit_cny = total_deposit_cny - total_withdraw_cny
    if total_deposit_cny > 0:
        total_pnl_cny = invest_asset_cny + total_withdraw_cny - total_deposit_cny
        denom = net_deposit_cny if net_deposit_cny > 0 else total_deposit_cny
        total_return_pct = (total_pnl_cny / denom) * 100.0
    else:
        total_pnl_cny = total_unrealized_pnl_cny + total_realized_pnl_cny
        base_cost = max(1.0, invest_asset_cny - total_pnl_cny)
        total_return_pct = (total_pnl_cny / base_cost) * 100.0

    prev_invest = max(1.0, invest_asset_cny - total_today_pnl_cny)
    today_pnl_pct = (total_today_pnl_cny / prev_invest) * 100.0 if invest_asset_cny > 0 else 0.0

    # Format allocations
    allocations = []
    for cls_key, stats in sorted(class_totals.items(), key=lambda x: x[1]["value_cny"], reverse=True):
        weight = (stats["value_cny"] / total_asset_cny * 100.0) if total_asset_cny > 0 else 0.0
        allocations.append({
            "asset_class": cls_key,
            "label": ASSET_CLASS_LABELS.get(cls_key, cls_key),
            "value_cny": round(stats["value_cny"], 2),
            "weight_pct": round(weight, 2),
            "today_pnl_cny": round(stats["today_pnl_cny"], 2),
        })

    currency_exposure = [
        {
            "currency": cur,
            "value_cny": round(val, 2),
            "weight_pct": round((val / total_asset_cny * 100.0) if total_asset_cny > 0 else 0.0, 2),
        }
        for cur, val in sorted(currency_totals.items(), key=lambda x: x[1], reverse=True)
    ]

    # Attach weight_pct to positions (only active accounts included in total carry portfolio weight)
    for p in position_rows:
        in_denom = p.get("account_include_in_total", True) and not p.get("account_is_archived", False)
        p["weight_pct"] = (
            round((p["market_value_cny"] / total_asset_cny * 100.0), 2)
            if (in_denom and total_asset_cny > 0)
            else 0.0
        )
    position_rows.sort(key=lambda x: x["market_value_cny"], reverse=True)

    # Historical NAV curve
    snaps = db.query(PortfolioSnapshot).order_by(PortfolioSnapshot.snap_date.asc()).all()
    nav_history = []
    prev_total: float | None = None
    for s in snaps:
        delta_cny = round(s.total_asset_cny - prev_total, 2) if prev_total is not None else None
        delta_pct = (
            round(((s.total_asset_cny - prev_total) / prev_total) * 100.0, 2)
            if prev_total is not None and prev_total > 0
            else None
        )
        nav_history.append(
            {
                "date": s.snap_date.isoformat(),
                "total_asset_cny": round(s.total_asset_cny, 2),
                "net_deposit_cny": round(s.net_deposit_cny, 2),
                "total_pnl_cny": round(s.total_pnl_cny, 2),
                "daily_pnl_cny": round(s.daily_pnl_cny, 2),
                "prev_day_delta_cny": delta_cny,
                "prev_day_delta_pct": delta_pct,
                "nav_unit": round(s.nav_unit, 4),
                "twr_pct": round((s.nav_unit - 1.0) * 100.0, 2),
                "bench_hs300_pct": round(((s.bench_hs300 or 1.0) - 1.0) * 100.0, 2),
                "bench_btc_pct": round(((s.bench_btc or 1.0) - 1.0) * 100.0, 2),
            }
        )
        prev_total = s.total_asset_cny

    latest_twr_pct = nav_history[-1]["twr_pct"] if nav_history else round(total_return_pct, 2)

    # Historical per-asset cumulative PnL (active + closed positions across all accounts)
    acc_map = {acc.id: acc for acc in accounts}
    pos_by_key = {(p["account_id"], p["asset_id"]): p for p in position_rows}
    tx_agg: dict[tuple[int, int], dict] = {}
    asset_txs = db.query(Transaction).filter(Transaction.asset_id.isnot(None)).all()
    for t in asset_txs:
        note_str = t.note or ""
        if "回购" in note_str or "购回" in note_str:
            continue
        key = (t.account_id, t.asset_id)
        d = tx_agg.setdefault(
            key, {"buy": 0.0, "sell": 0.0, "div": 0.0, "fee": 0.0, "adj_in": 0.0, "adj_out": 0.0}
        )
        fx_t = t.fx_rate_to_cny or 1.0
        amt_cny = abs(t.amount or 0.0) * fx_t
        fee_cny = abs(t.fee or 0.0) * fx_t
        if t.tx_type == "BUY":
            d["buy"] += amt_cny
            d["fee"] += fee_cny
        elif t.tx_type == "SELL":
            d["sell"] += amt_cny
            d["fee"] += fee_cny
        elif t.tx_type in ("DIVIDEND", "AIRDROP", "STAKING"):
            d["div"] += amt_cny
        elif t.tx_type == "FEE":
            # Standalone fee rows (e.g. dividend tax, advisory fee) keep the value in `amount`
            d["fee"] += fee_cny if fee_cny > 0 else amt_cny
        elif t.tx_type == "ADJUSTMENT":
            # Reconcile / transfer-in rows: value at the recorded reconcile price so that
            # added shares carry a cost basis and removed shares count as proceeds.
            adj_val = abs(t.quantity or 0.0) * abs(t.price or 0.0) * fx_t
            if (t.quantity or 0.0) > 0:
                d["adj_in"] += adj_val
            else:
                d["adj_out"] += adj_val

    asset_ids = {k[1] for k in tx_agg.keys()}
    assets_lookup = {a.id: a for a in db.query(Asset).filter(Asset.id.in_(asset_ids)).all()} if asset_ids else {}

    historical_pnl = []
    seen_hist_keys: set[tuple[int, int]] = set()
    for (acc_id, ast_id), d in tx_agg.items():
        ast_chk = assets_lookup.get(ast_id)
        if ast_chk and (
            ast_chk.symbol.startswith(("1318", "2040"))
            or (ast_chk.name or "").upper().startswith(("R-0", "GC0"))
        ):
            continue
        cur_pos = pos_by_key.get((acc_id, ast_id))
        # Pure reconcile-only holdings still open: let the position-based fallback below
        # handle them (avg_cost may have been re-reconciled without a quantity delta).
        if d["buy"] <= 1e-6 and cur_pos is not None:
            continue
        cost_basis = d["buy"] + d["adj_in"]
        if cost_basis <= 1e-6 and d["sell"] <= 1e-6:
            continue
        ast = assets_lookup.get(ast_id)
        acc = acc_map.get(acc_id)
        if not ast or not acc:
            continue
        cur_val_cny = cur_pos["market_value_cny"] if cur_pos else 0.0
        pnl_cny = cur_val_cny + d["sell"] + d["adj_out"] + d["div"] - cost_basis - d["fee"]
        ret_pct = (pnl_cny / cost_basis * 100.0) if cost_basis > 0 else 0.0
        historical_pnl.append({
            "key": f"{acc_id}-{ast_id}",
            "account_name": acc.name,
            "symbol": ast.symbol,
            "name": ast.name,
            "status": "持仓中" if cur_pos else "已清仓",
            "total_pnl_cny": round(pnl_cny, 2),
            "return_pct": round(ret_pct, 2),
        })
        seen_hist_keys.add((acc_id, ast_id))

    # Also include active positions that were reconciled without BUY transaction history (e.g. Xueqiu, OKX, Huatai)
    for p in position_rows:
        key = (p["account_id"], p["asset_id"])
        if key in seen_hist_keys:
            continue
        fx_p = fx_map.get(p["currency"], 1.0)
        pnl_cny = p["unrealized_pnl_cny"] + p["realized_pnl_native"] * fx_p
        historical_pnl.append({
            "key": f"{p['account_id']}-{p['asset_id']}",
            "account_name": p["account_name"],
            "symbol": p["symbol"],
            "name": p["name"],
            "status": "持仓中",
            "total_pnl_cny": round(pnl_cny, 2),
            "return_pct": round(p["pnl_pct"], 2),
        })

    historical_pnl.sort(key=lambda x: x["total_pnl_cny"], reverse=True)

    # ---- Risk Health (Three-Layer Safety Cushion + Position Discipline Checks) ----
    included_acc_ids = {acc.id for acc in accounts if acc.include_in_total and not acc.is_archived}
    included_positions = [p for p in position_rows if p["account_id"] in included_acc_ids]

    fixed_income_codes = {
        "511360", "511990", "511880", "511010", "511260", "511220", "511090",
        "159972", "159816", "131810", "131800", "131801", "131805", "204001", "204007",
    }
    fixed_income_kws = ("债", "短融", "货币", "同业存单", "添益", "日利", "逆回购")

    def _is_fixed_income_pos(pos_item: dict) -> bool:
        if pos_item["asset_class"] == "CASH":
            return True
        if pos_item["asset_class"] in ("OTC_FUND", "ETF"):
            cs = _clean_symbol_digits(pos_item["symbol"])
            if cs in fixed_income_codes:
                return True
            if any(kw in (pos_item["name"] or "") for kw in fixed_income_kws):
                return True
        return False

    fixed_income_cny = sum(
        p["market_value_cny"]
        for p in included_positions
        if _is_fixed_income_pos(p)
    )
    # Safety cushion strictly excludes illiquid external RECEIVABLE loans
    raw_liquid_cash_cny = cash_only_non_invest_cny + broker_cash_cny
    safety_cash_cny = max(0.0, raw_liquid_cash_cny)
    risk_equity_cny = max(0.0, holdings_value_cny - fixed_income_cny)
    denom_total = total_asset_cny if total_asset_cny > 0 else 1.0
    layer_total = safety_cash_cny + fixed_income_cny + risk_equity_cny

    # Group individual stock holdings & cross-account position concentration by symbol
    single_stock_map: dict[str, dict] = {}
    merged_pos_map: dict[str, dict] = {}
    for p in included_positions:
        clean_s = _clean_symbol_digits(p["symbol"])
        if p["asset_class"] in ("A_STOCK", "HK_US"):
            entry = single_stock_map.setdefault(
                clean_s, {"symbol": p["symbol"], "name": p["name"], "value_cny": 0.0}
            )
            entry["value_cny"] += p["market_value_cny"]
        if not _is_fixed_income_pos(p):
            m_entry = merged_pos_map.setdefault(
                clean_s,
                {
                    "symbol": p["symbol"],
                    "name": p["name"],
                    "asset_class": p["asset_class"],
                    "market_value_cny": 0.0,
                },
            )
            m_entry["market_value_cny"] += p["market_value_cny"]

    single_stock_count = len(single_stock_map)
    max_single_pos = max(merged_pos_map.values(), key=lambda x: x["market_value_cny"], default=None)
    max_single_weight_pct = (
        round((max_single_pos["market_value_cny"] / denom_total) * 100.0, 2)
        if max_single_pos
        else 0.0
    )

    discipline_alerts = [
        {
            "position_id": p["id"],
            "account_name": p["account_name"],
            "symbol": p["symbol"],
            "name": p["name"],
            "alert_type": p["discipline_alert"],
            "last_price": p["last_price"],
            "trigger_price": (
                p["stop_loss_price"] if p["discipline_alert"] == "STOP_LOSS" else p["take_profit_price"]
            ),
            "thesis_note": p["thesis_note"],
        }
        for p in included_positions
        if p.get("discipline_alert")
    ]

    risk_warnings: list[dict] = []
    for al in discipline_alerts:
        is_sl = al["alert_type"] == "STOP_LOSS"
        risk_warnings.append({
            "level": "danger" if is_sl else "warning",
            "title": f"{'⚠️ 触发止损线' if is_sl else '🎯 触发止盈线'}：{al['name']} ({al['symbol']})",
            "detail": (
                f"现价 {al['last_price']} 已{'跌破止损线' if is_sl else '突破止盈线'} {al['trigger_price']}"
                + (f" ｜ 纪律：{al['thesis_note']}" if al["thesis_note"] else "")
            ),
        })

    if broker_cash_cny < -0.01:
        risk_warnings.append({
            "level": "danger",
            "title": f"检测到账户负可用现金（¥{broker_cash_cny:,.2f}）",
            "detail": "可能存在融资负债或买入扣减现金未同步入金，请核对账户现金余额并谨守散修宗“严禁杠杆”铁律。",
        })

    if single_stock_count > 5:
        risk_warnings.append({
            "level": "warning",
            "title": f"个股数量偏多（当前 {single_stock_count} 只）",
            "detail": "散修宗建议游击个股控制在 3~5 只以内，拒绝开“股票超市”，分散精力难以盯防基本面变化。",
        })

    if max_single_pos and max_single_weight_pct > 20.0:
        is_fund = max_single_pos["asset_class"] in ("ETF", "OTC_FUND")
        risk_warnings.append({
            "level": "warning",
            "title": f"单一{'基金/ETF' if is_fund else '标的'}占比偏高：{max_single_pos['name']} ({max_single_weight_pct:.1f}%)",
            "detail": (
                "单一宽基/基金仓位超 20%，符合正面战场集中配置思路，注意结合估值分位定期再平衡。"
                if is_fund
                else "单一风险标的跨账户合计超过总身家 20%，请核查其商业模式评级是否达到龟龟框架“顶级垄断”上限。"
            ),
        })

    if layer_total > 0:
        safety_pct = round((safety_cash_cny / layer_total) * 100.0, 1)
        fixed_pct = round((fixed_income_cny / layer_total) * 100.0, 1)
        equity_pct = round(max(0.0, 100.0 - safety_pct - fixed_pct), 1)
    else:
        safety_pct, fixed_pct, equity_pct = 0.0, 0.0, 0.0

    excl_note = f"（已剔除不可随时应急变现的应收借款 ¥{receivable_cny:,.0f}）" if receivable_cny > 0.01 else ""
    if safety_pct < 15.0:
        risk_warnings.append({
            "level": "danger",
            "title": f"安全现金垫偏薄（可支配占比 {safety_pct:.1f}%）",
            "detail": f"建议保留至少 6 个月刚性生活费及应急流动性，避免极端行情被迫低位割肉{excl_note}。",
        })
    elif not risk_warnings:
        risk_warnings.append({
            "level": "positive",
            "title": "当前三层资金与仓位纪律健康",
            "detail": f"安全现金层占可支配资产 {safety_pct:.1f}%{excl_note}，防御垫充足，暂未触发止损或超仓红线。",
        })

    risk_health = {
        "layers": {
            "safety_cash_cny": round(safety_cash_cny, 2),
            "safety_cash_pct": safety_pct,
            "fixed_income_cny": round(fixed_income_cny, 2),
            "fixed_income_pct": fixed_pct,
            "risk_equity_cny": round(risk_equity_cny, 2),
            "risk_equity_pct": equity_pct,
            "receivable_excluded_cny": round(receivable_cny, 2),
        },
        "single_stock_count": single_stock_count,
        "max_single_name": max_single_pos["name"] if max_single_pos else None,
        "max_single_weight_pct": max_single_weight_pct,
        "discipline_alerts": discipline_alerts,
        "warnings": risk_warnings,
    }

    # ---- Turtle Dividend & Penetration Yield Dashboard ----
    turtle_items_by_sym: dict[str, dict] = {}
    held_clean_symbols = {_clean_symbol_digits(p["symbol"]) for p in included_positions}
    all_assets = db.query(Asset).all()
    asset_by_clean_sym: dict[str, Asset] = {}
    for a_obj in all_assets:
        cs_key = _clean_symbol_digits(a_obj.symbol)
        if cs_key not in asset_by_clean_sym or (a_obj.last_price and a_obj.last_price > 0):
            asset_by_clean_sym[cs_key] = a_obj

    total_est_annual_div_cny = 0.0
    for p in included_positions:
        eff_div = p.get("annual_dividend")
        if eff_div is None or eff_div <= 0:
            continue
        clean_s = _clean_symbol_digits(p["symbol"])
        total_est_annual_div_cny += p["est_annual_dividend_cny"]
        existing = turtle_items_by_sym.get(clean_s)
        if existing:
            existing["quantity"] = round(existing["quantity"] + p["quantity"], 4)
            existing["market_value_cny"] = round(existing["market_value_cny"] + p["market_value_cny"], 2)
            existing["est_annual_dividend_cny"] = round(
                existing["est_annual_dividend_cny"] + p["est_annual_dividend_cny"], 2
            )
        else:
            yp = p["dividend_yield_pct"] or 0.0
            z_label, z_tone = _classify_turtle_zone(yp)
            turtle_items_by_sym[clean_s] = {
                "symbol": clean_s,
                "name": p["name"],
                "currency": p["currency"],
                "source": "持仓中",
                "last_price": p["last_price"],
                "annual_dividend": round(eff_div, 4),
                "yield_pct": yp,
                "zone": z_label,
                "zone_tone": z_tone,
                "quantity": round(p["quantity"], 4),
                "market_value_cny": round(p["market_value_cny"], 2),
                "est_annual_dividend_cny": round(p["est_annual_dividend_cny"], 2),
            }

    # Also pull active watch_alerts from research.db (read-only) for cross-tab penetration
    watch_signals: list[dict] = []
    turtle_watch_by_sym: dict[str, dict] = {}
    fallback_watch_by_sym: dict[str, dict] = {}
    try:
        research_db_path = Path(__file__).resolve().parents[2] / "data" / "research.db"
        if research_db_path.exists():
            rconn = sqlite3.connect(
                f"file:{research_db_path.as_posix()}?mode=ro", uri=True, timeout=5.0
            )
            rconn.row_factory = sqlite3.Row
            try:
                # Build fresh price map from market_temp_cache indices + ledgerpulse.db assets
                live_price_map: dict[str, float] = {}
                try:
                    crow = rconn.execute(
                        "SELECT payload_json FROM market_temp_cache WHERE cache_key = 'global'"
                    ).fetchone()
                    if crow and crow["payload_json"]:
                        mpayload = json.loads(crow["payload_json"])
                        for k_list in ("indices", "hk_indices", "us_indices", "crypto_tickers"):
                            for m_it in mpayload.get(k_list) or []:
                                m_code = m_it.get("thscode") or m_it.get("symbol") or m_it.get("code") or ""
                                m_lp = float(m_it.get("last_price") or m_it.get("price") or 0.0)
                                if m_code and m_lp > 0:
                                    live_price_map[_clean_symbol_digits(m_code)] = m_lp
                except Exception:
                    pass

                for cs_key, a_obj in asset_by_clean_sym.items():
                    if a_obj.last_price and a_obj.last_price > 0:
                        live_price_map[cs_key] = float(a_obj.last_price)

                rows = rconn.execute(
                    "SELECT id, symbol, name, school, direction, target_price, last_price, status_tag, note "
                    "FROM watch_alerts WHERE enabled = 1 ORDER BY id ASC"
                ).fetchall()
                for wr in rows:
                    clean_s = _clean_symbol_digits(wr["symbol"])
                    tp = float(wr["target_price"] or 0.0)
                    fresh_lp = live_price_map.get(clean_s, 0.0)
                    lp = fresh_lp if fresh_lp > 0 else float(wr["last_price"] or 0.0)
                    direction = (wr["direction"] or "BELOW").upper()
                    triggered = (
                        (lp > 0 and tp > 0 and lp <= tp)
                        if direction == "BELOW"
                        else (lp > 0 and tp > 0 and lp >= tp)
                    )
                    # Unified with research.py: distance from current price to target price
                    gap_pct = round(((tp - lp) / lp) * 100.0, 2) if (lp > 0 and tp > 0) else None
                    school_val = wr["school"] or ""
                    w_item = {
                        "id": wr["id"],
                        "symbol": wr["symbol"],
                        "clean_symbol": clean_s,
                        "name": wr["name"],
                        "school": school_val,
                        "direction": direction,
                        "target_price": round(tp, 4),
                        "last_price": round(lp, 4) if lp > 0 else None,
                        "gap_pct": gap_pct,
                        "triggered": triggered,
                        "status_tag": wr["status_tag"] or "继续等待",
                        "note": wr["note"] or "",
                    }
                    watch_signals.append(w_item)
                    if school_val == "龟龟框架":
                        turtle_watch_by_sym[clean_s] = w_item
                    elif clean_s not in fallback_watch_by_sym:
                        fallback_watch_by_sym[clean_s] = w_item

                    if (
                        school_val == "龟龟框架"
                        and clean_s not in turtle_items_by_sym
                        and clean_s not in held_clean_symbols
                    ):
                        matched_asset = asset_by_clean_sym.get(clean_s)
                        if matched_asset is not None and matched_asset.annual_dividend is not None:
                            ref_div = float(matched_asset.annual_dividend)
                        else:
                            ref_div = DEFAULT_ANNUAL_DIVIDENDS.get(clean_s)
                        raw_sym_u = (wr["symbol"] or "").strip().upper()
                        inferred_cur = (
                            matched_asset.currency
                            if matched_asset is not None
                            else (
                                "HKD"
                                if (raw_sym_u.endswith(".HK") or (clean_s.isdigit() and len(clean_s) == 5))
                                else ("USD" if clean_s.isalpha() else "CNY")
                            )
                        )
                        if ref_div and ref_div > 0 and lp > 0:
                            yp = round((ref_div / lp) * 100.0, 2)
                            z_label, z_tone = _classify_turtle_zone(yp)
                            turtle_items_by_sym[clean_s] = {
                                "symbol": clean_s,
                                "name": wr["name"],
                                "currency": inferred_cur,
                                "source": "龟龟观察",
                                "last_price": round(lp, 4),
                                "annual_dividend": round(ref_div, 4),
                                "yield_pct": yp,
                                "zone": z_label,
                                "zone_tone": z_tone,
                                "quantity": 0.0,
                                "market_value_cny": 0.0,
                                "est_annual_dividend_cny": 0.0,
                            }
            finally:
                rconn.close()
    except Exception:
        pass

    # Attach watch_alerts target price & buy status onto matching turtle_dividend items
    for sym_key, item in turtle_items_by_sym.items():
        w = turtle_watch_by_sym.get(sym_key) or fallback_watch_by_sym.get(sym_key)
        item["target_price"] = w["target_price"] if w else None
        item["direction"] = w["direction"] if w else None
        item["gap_pct"] = w["gap_pct"] if w else None
        item["triggered"] = w["triggered"] if w else False
        item["status_tag"] = w["status_tag"] if w else None
        item["watch_note"] = w["note"] if w else None

    turtle_items = sorted(
        turtle_items_by_sym.values(),
        key=lambda x: (0 if x["source"] == "持仓中" else 1, -x["yield_pct"]),
    )
    turtle_dividend = {
        "total_est_annual_dividend_cny": round(total_est_annual_div_cny, 2),
        "portfolio_yield_on_holdings_pct": (
            round((total_est_annual_div_cny / holdings_value_cny) * 100.0, 2)
            if holdings_value_cny > 0
            else 0.0
        ),
        "items": turtle_items,
    }

    return {
        "summary": {
            "total_asset_cny": round(total_asset_cny, 2),
            "invest_asset_cny": round(invest_asset_cny, 2),
            "holdings_value_cny": round(holdings_value_cny, 2),
            "broker_cash_cny": round(broker_cash_cny, 2),
            "off_market_cash_cny": round(cash_only_non_invest_cny, 2),
            "receivable_cny": round(receivable_cny, 2),
            "available_cash_cny": round(broker_cash_cny + cash_only_non_invest_cny, 2),
            "non_invest_cny": round(non_invest_cny, 2),
            "total_asset_usd": round(total_asset_cny / fx_map.get("USD", 7.24), 2),
            "total_asset_btc": round(total_asset_cny / fx_map.get("BTC", 680000.0), 6),
            "net_deposit_cny": round(net_deposit_cny, 2),
            "today_pnl_cny": round(total_today_pnl_cny, 2),
            "today_pnl_pct": round(today_pnl_pct, 2),
            "total_pnl_cny": round(total_pnl_cny, 2),
            "total_return_pct": round(total_return_pct, 2),
            "twr_return_pct": latest_twr_pct,
        },
        "fx_rates": fx_map,
        "settings": settings,
        "allocations": allocations,
        "currency_exposure": currency_exposure,
        "accounts": account_cards,
        "positions": position_rows,
        "historical_pnl": historical_pnl,
        "risk_health": risk_health,
        "turtle_dividend": turtle_dividend,
        "watch_signals": watch_signals,
        "nav_history": nav_history,
    }


def record_today_snapshot(db: Session) -> PortfolioSnapshot:
    state = compute_portfolio_state(db)
    summary = state["summary"]
    today = date.today()

    snap = db.query(PortfolioSnapshot).filter(PortfolioSnapshot.snap_date == today).first()
    prev = (
        db.query(PortfolioSnapshot)
        .filter(PortfolioSnapshot.snap_date < today)
        .order_by(PortfolioSnapshot.snap_date.desc())
        .first()
    )

    invest_val = summary["invest_asset_cny"]
    if snap and snap.total_shares > 0:
        # Today's snapshot already carries share adjustments from today's deposits/withdrawals;
        # re-basing on yesterday's shares would book cash flows as investment PnL.
        shares = snap.total_shares
        nav_unit = invest_val / shares if shares > 0 else 1.0
        bench_hs300 = snap.bench_hs300 or 1.0
        bench_btc = snap.bench_btc or 1.0
    elif prev and prev.total_shares > 0:
        shares = prev.total_shares
        nav_unit = invest_val / shares if shares > 0 else 1.0
        bench_hs300 = prev.bench_hs300 or 1.0
        bench_btc = prev.bench_btc or 1.0
    else:
        if invest_val > 0:
            shares = max(1.0, summary["net_deposit_cny"] if summary["net_deposit_cny"] > 0 else invest_val)
            nav_unit = 1.0 + (summary["total_return_pct"] / 100.0)
            shares = invest_val / nav_unit if nav_unit > 0 else shares
        else:
            shares = 0.0
            nav_unit = 1.0 + (summary["total_return_pct"] / 100.0)
        bench_hs300 = 1.0
        bench_btc = 1.0

    if snap:
        snap.total_asset_cny = summary["total_asset_cny"]
        snap.net_deposit_cny = summary["net_deposit_cny"]
        snap.total_pnl_cny = summary["total_pnl_cny"]
        snap.daily_pnl_cny = summary["today_pnl_cny"]
        snap.nav_unit = round(nav_unit, 6)
        snap.total_shares = round(shares, 4)
    else:
        snap = PortfolioSnapshot(
            snap_date=today,
            total_asset_cny=summary["total_asset_cny"],
            net_deposit_cny=summary["net_deposit_cny"],
            total_pnl_cny=summary["total_pnl_cny"],
            daily_pnl_cny=summary["today_pnl_cny"],
            nav_unit=round(nav_unit, 6),
            total_shares=round(shares, 4),
            bench_hs300=bench_hs300,
            bench_btc=bench_btc,
        )
        db.add(snap)
    db.commit()
    db.refresh(snap)
    return snap


def import_csv_transactions(db: Session, account_id: int, content: str) -> dict:
    account = db.query(Account).filter(Account.id == account_id).first()
    if not account:
        raise ValueError("Account not found")

    reader = csv.DictReader(io.StringIO(content.lstrip("\ufeff")))
    imported = 0
    skipped = 0
    errors = []

    col_aliases = {
        "date": ["date", "tx_time", "time", "日期", "成交日期", "时间"],
        "symbol": ["symbol", "code", "ticker", "代码", "证券代码", "标的代码", "币种"],
        "name": ["name", "证券名称", "名称", "标的"],
        "tx_type": ["type", "tx_type", "side", "direction", "方向", "买卖标志", "业务名称", "类型"],
        "quantity": ["quantity", "qty", "shares", "数量", "成交数量", "份额"],
        "price": ["price", "成交均价", "成交价格", "价格", "净值"],
        "amount": ["amount", "成交金额", "金额", "发生金额"],
        "fee": ["fee", "commission", "手续费", "佣金", "费用"],
        "note": ["note", "remark", "备注"],
    }

    def pick(row: dict, key: str) -> str:
        lower_map = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
        for alias in col_aliases[key]:
            if alias.lower() in lower_map and lower_map[alias.lower()] != "":
                return lower_map[alias.lower()]
        return ""

    type_map = {
        "buy": "BUY", "买入": "BUY", "证券买入": "BUY", "申购": "BUY", "定投": "BUY",
        "sell": "SELL", "卖出": "SELL", "证券卖出": "SELL", "赎回": "SELL",
        "dividend": "DIVIDEND", "分红": "DIVIDEND", "红利入账": "DIVIDEND",
        "airdrop": "AIRDROP", "空投": "AIRDROP",
        "staking": "STAKING", "质押": "STAKING", "理财收益": "STAKING",
        "futures_pnl": "FUTURES_PNL", "合约盈亏": "FUTURES_PNL",
        "融券回购": "ADJUSTMENT", "融券购回": "ADJUSTMENT",
        "通用回购逆回购": "ADJUSTMENT", "报价回购": "ADJUSTMENT", "拆出质押购回": "ADJUSTMENT",
    }

    market_default = (
        "CRYPTO" if account.account_type in ("CRYPTO_SPOT", "CRYPTO_FUTURES", "ONCHAIN")
        else ("US" if account.account_type == "HK_US" else "CN")
    )
    class_default = (
        "OTC_FUND" if account.account_type == "OTC_FUND"
        else ("CRYPTO_SPOT" if account.account_type == "CRYPTO_SPOT"
        else ("HK_US" if account.account_type == "HK_US" else "A_STOCK"))
    )

    for idx, row in enumerate(reader, start=2):
        try:
            raw_type = pick(row, "tx_type").lower()
            if "回购" in raw_type or "购回" in raw_type:
                tx_type = "ADJUSTMENT"
            else:
                tx_type = type_map.get(raw_type, raw_type.upper() if raw_type else "BUY")
            if tx_type not in ("BUY", "SELL", "DIVIDEND", "AIRDROP", "STAKING", "FUTURES_PNL", "FEE", "ADJUSTMENT"):
                tx_type = "BUY"

            symbol = pick(row, "symbol")
            name = pick(row, "name") or symbol
            qty = float(pick(row, "quantity") or 0)
            price = float(pick(row, "price") or 0)
            amount_str = pick(row, "amount")
            amount = float(amount_str) if amount_str else qty * price
            fee = float(pick(row, "fee") or 0)
            date_str = pick(row, "date")
            note = pick(row, "note") or (f"CSV:{raw_type}" if ("回购" in raw_type or "购回" in raw_type) else "CSV导入")

            tx_dt = datetime.utcnow()
            if date_str:
                for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%Y/%m/%d", "%Y%m%d"):
                    try:
                        tx_dt = datetime.strptime(date_str[:19], fmt)
                        break
                    except ValueError:
                        continue

            raw_fp = f"{account_id}|{tx_dt.strftime('%Y-%m-%d')}|{symbol.upper()}|{tx_type}|{qty:.6f}|{amount:.2f}"
            fp = hashlib.sha256(raw_fp.encode("utf-8")).hexdigest()[:32]

            if db.query(Transaction).filter(Transaction.fingerprint == fp).first():
                skipped += 1
                continue

            record_transaction(
                db=db,
                account_id=account_id,
                tx_type=tx_type,
                symbol=symbol or None,
                name=name or None,
                asset_class=class_default,
                market=market_default,
                currency=account.base_currency,
                quantity=qty,
                price=price,
                amount=amount,
                fee=fee,
                tx_time=tx_dt,
                note=note,
                fingerprint=fp,
            )
            imported += 1
        except Exception as exc:
            errors.append(f"第 {idx} 行解析失败: {exc}")

    return {"imported": imported, "skipped": skipped, "errors": errors[:10]}

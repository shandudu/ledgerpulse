import asyncio
from datetime import datetime
import httpx
from sqlalchemy.orm import Session

from ..models import Asset, PendingSip, Position, Transaction
from .quotes import fetch_otc_fund_nav_by_date

_RECONCILE_LOCK = asyncio.Lock()


async def reconcile_pending_sips(db: Session) -> dict:
    """Check all PENDING SIP orders; once official NAV for apply_date is published, calibrate exact shares."""
    async with _RECONCILE_LOCK:
        db.expire_all()
        pending_rows = (
            db.query(PendingSip)
            .filter(PendingSip.status == "PENDING")
            .order_by(PendingSip.apply_date.asc(), PendingSip.id.asc())
            .all()
        )
        if not pending_rows:
            return {"checked": 0, "confirmed": 0, "still_pending": 0, "details": []}

        confirmed_count = 0
        details: list[dict] = []

        async with httpx.AsyncClient() as client:
            for row in pending_rows:
                clean_sym = (row.symbol or "").strip().upper()
                nav_info = await fetch_otc_fund_nav_by_date(client, clean_sym, row.apply_date)
                if not nav_info or nav_info["nav"] <= 0:
                    details.append(
                        {
                            "id": row.id,
                            "symbol": row.symbol,
                            "name": row.name,
                            "apply_date": row.apply_date,
                            "status": "PENDING",
                            "reason": "official NAV not published yet",
                        }
                    )
                    continue

                # Locate linked Transaction and Position (prefer tx.asset_id first)
                tx = db.get(Transaction, row.transaction_id) if row.transaction_id else None
                pos = None
                if tx and tx.asset_id:
                    pos = (
                        db.query(Position)
                        .filter(Position.account_id == row.account_id, Position.asset_id == tx.asset_id)
                        .first()
                    )
                if pos is None:
                    asset = (
                        db.query(Asset)
                        .filter(Asset.symbol == clean_sym, Asset.asset_class == "OTC_FUND")
                        .first()
                    )
                    if asset:
                        pos = (
                            db.query(Position)
                            .filter(Position.account_id == row.account_id, Position.asset_id == asset.id)
                            .first()
                        )

                if pos is None:
                    details.append(
                        {
                            "id": row.id,
                            "symbol": row.symbol,
                            "name": row.name,
                            "apply_date": row.apply_date,
                            "status": "PENDING",
                            "reason": "matching position not found",
                        }
                    )
                    continue

                nav = float(nav_info["nav"])
                fee_rate = max(float(row.fee_rate or 0.0), 0.0)
                net_amount = row.amount_cny / (1.0 + fee_rate)
                net_amount_rounded = round(net_amount, 2)
                fee_cny = round(row.amount_cny - net_amount_rounded, 2)
                real_qty = round(net_amount / nav, 2)
                delta_qty = round(real_qty - float(row.estimated_qty), 4)

                # Update Position quantity while keeping total invested & diluted cost unchanged
                old_qty = float(pos.quantity or 0.0)
                old_total_cost = old_qty * float(pos.avg_cost or 0.0)
                old_diluted_total = old_qty * float(pos.diluted_cost or 0.0)
                new_qty = round(max(old_qty + delta_qty, 0.0), 4)
                pos.quantity = new_qty
                if new_qty > 0:
                    if old_total_cost > 0:
                        pos.avg_cost = round(old_total_cost / new_qty, 6)
                    if abs(old_diluted_total) > 0:
                        pos.diluted_cost = round(old_diluted_total / new_qty, 6)
                pos.updated_at = datetime.utcnow()

                # Update linked Transaction: amount stores net principal so amount + fee == amount_cny
                if tx:
                    tx.quantity = real_qty
                    tx.price = nav
                    tx.amount = net_amount_rounded
                    tx.fee = fee_cny
                    suffix = f" [已按{row.apply_date}正式净值{nav}校准: {row.estimated_qty}->{real_qty}份]"
                    if suffix not in (tx.note or ""):
                        tx.note = ((tx.note or "") + suffix).strip()

                row.confirmed_qty = real_qty
                row.confirmed_nav = nav
                row.status = "CONFIRMED"
                row.confirmed_at = datetime.utcnow()
                row.note = (
                    f"{row.note} | 自动校准({nav_info['source']}): NAV={nav}, "
                    f"份额 {row.estimated_qty}->{real_qty} (差值 {delta_qty:+.2f})"
                ).strip(" |")
                confirmed_count += 1
                details.append(
                    {
                        "id": row.id,
                        "symbol": row.symbol,
                        "name": row.name,
                        "apply_date": row.apply_date,
                        "status": "CONFIRMED",
                        "nav": nav,
                        "estimated_qty": row.estimated_qty,
                        "confirmed_qty": real_qty,
                        "delta_qty": delta_qty,
                        "source": nav_info["source"],
                    }
                )

        if confirmed_count > 0:
            db.commit()

        return {
            "checked": len(pending_rows),
            "confirmed": confirmed_count,
            "still_pending": len(pending_rows) - confirmed_count,
            "details": details,
        }


def list_pending_sips(db: Session, limit: int = 20) -> list[dict]:
    rows = (
        db.query(PendingSip)
        .order_by(PendingSip.status.desc(), PendingSip.apply_date.desc(), PendingSip.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "account_id": r.account_id,
            "transaction_id": r.transaction_id,
            "symbol": r.symbol,
            "name": r.name,
            "apply_date": r.apply_date,
            "amount_cny": r.amount_cny,
            "fee_rate": r.fee_rate,
            "estimated_qty": r.estimated_qty,
            "confirmed_qty": r.confirmed_qty,
            "confirmed_nav": r.confirmed_nav,
            "status": r.status,
            "note": r.note,
            "confirmed_at": r.confirmed_at.isoformat() if r.confirmed_at else None,
        }
        for r in rows
    ]

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import zipfile
from fastapi import Depends, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from starlette.background import BackgroundTask
from sqlalchemy import text
from sqlalchemy.orm import Session, joinedload

from .config import settings
from .database import Base, SessionLocal, engine, get_db
from .models import Account, CashFlow, Position, Transaction
from .schemas import (
    AccountCreate,
    AccountUpdate,
    CashFlowCreate,
    InternalTransferCreate,
    PositionDisciplineUpdate,
    PositionUpsert,
    SettingUpdate,
    SnapshotCheckinRequest,
    TransactionCreate,
)
from .services.portfolio import (
    compute_portfolio_state,
    get_settings_dict,
    import_csv_transactions,
    record_cash_flow,
    record_internal_transfer,
    record_today_snapshot,
    record_transaction,
    update_settings,
    upsert_position_reconcile,
)
from .services.quotes import lookup_quote, refresh_all_asset_quotes
from .services.pending_sip import list_pending_sips, reconcile_pending_sips
from .services.seed import clear_all_data, seed_demo_data
from .routers.research import router as research_router


def _ensure_migrations():
    with engine.connect() as conn:
        cols = [row[1] for row in conn.execute(text("PRAGMA table_info(accounts)")).fetchall()]
        if cols and "is_archived" not in cols:
            conn.execute(text("ALTER TABLE accounts ADD COLUMN is_archived BOOLEAN NOT NULL DEFAULT 0"))
            conn.commit()
        asset_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(assets)")).fetchall()]
        if asset_cols and "annual_dividend" not in asset_cols:
            conn.execute(text("ALTER TABLE assets ADD COLUMN annual_dividend FLOAT"))
            conn.commit()
        pos_cols = [row[1] for row in conn.execute(text("PRAGMA table_info(positions)")).fetchall()]
        if pos_cols:
            changed = False
            if "stop_loss_price" not in pos_cols:
                conn.execute(text("ALTER TABLE positions ADD COLUMN stop_loss_price FLOAT"))
                changed = True
            if "take_profit_price" not in pos_cols:
                conn.execute(text("ALTER TABLE positions ADD COLUMN take_profit_price FLOAT"))
                changed = True
            if "thesis_note" not in pos_cols:
                conn.execute(text("ALTER TABLE positions ADD COLUMN thesis_note TEXT"))
                changed = True
            if changed:
                conn.commit()


_FREEZE_LOCK = asyncio.Lock()


async def _freeze_today_async() -> bool:
    async with _FREEZE_LOCK:
        db = SessionLocal()
        try:
            await reconcile_pending_sips(db)
            await refresh_all_asset_quotes(db)
            record_today_snapshot(db)
            return True
        except asyncio.CancelledError:
            db.rollback()
            raise
        except Exception:
            db.rollback()
            try:
                record_today_snapshot(db)
            except Exception:
                db.rollback()
            return False
        finally:
            db.close()


async def _daily_snapshot_scheduler() -> None:
    """Freeze daily total asset snapshot only after market close (15:35 & 22:00).

    - If started before 15:35 (e.g. 08:00), do NOT freeze pre-market data; wait for 15:35 / 22:00.
    - If started at/after 15:35 (or 22:00), run one catch-up refresh & freeze for the passed slot(s),
      and still run any remaining slot later that day.
    """
    checkpoints = (("15:35", 15, 35), ("22:00", 22, 0))
    now = datetime.now()
    today_str = now.date().isoformat()
    passed_slots = [
        (today_str, slot_name)
        for slot_name, hour, minute in checkpoints
        if (now.hour, now.minute) >= (hour, minute)
    ]
    done_slots: set[tuple[str, str]] = set()

    # Only catch up on startup if at least one post-close checkpoint has already passed today
    if passed_slots:
        try:
            if await _freeze_today_async():
                done_slots.update(passed_slots)
        except asyncio.CancelledError:
            raise
        except Exception:
            pass

    while True:
        await asyncio.sleep(300)
        try:
            now = datetime.now()
            today_str = now.date().isoformat()
            for slot_name, hour, minute in checkpoints:
                key = (today_str, slot_name)
                if key not in done_slots and (now.hour, now.minute) >= (hour, minute):
                    if await _freeze_today_async():
                        done_slots.add(key)
            # Keep set bounded to recent days
            if len(done_slots) > 14:
                done_slots = {k for k in done_slots if k[0] >= today_str}
        except asyncio.CancelledError:
            raise
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(bind=engine)
    _ensure_migrations()
    db = SessionLocal()
    try:
        seed_demo_data(db)
    finally:
        db.close()
    scheduler_task = asyncio.create_task(_daily_snapshot_scheduler())
    try:
        yield
    finally:
        scheduler_task.cancel()
        try:
            await scheduler_task
        except asyncio.CancelledError:
            pass


app = FastAPI(title=settings.app_name, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(research_router)


@app.get("/api/health")
def health():
    return {"status": "ok", "app": settings.app_name}


@app.get("/api/dashboard")
def get_dashboard(db: Session = Depends(get_db)):
    return compute_portfolio_state(db)


@app.post("/api/quotes/refresh")
async def refresh_quotes(db: Session = Depends(get_db)):
    async with _FREEZE_LOCK:
        sip_res = await reconcile_pending_sips(db)
        result = await refresh_all_asset_quotes(db)
        record_today_snapshot(db)
        result["pending_sips_reconciled"] = sip_res
        return result


@app.get("/api/pending-sips")
def get_pending_sips(db: Session = Depends(get_db)):
    return list_pending_sips(db)


@app.post("/api/pending-sips/reconcile")
async def trigger_reconcile_pending_sips(db: Session = Depends(get_db)):
    res = await reconcile_pending_sips(db)
    if res.get("confirmed", 0) > 0:
        record_today_snapshot(db)
    return res


@app.get("/api/quotes/lookup")
async def quote_lookup(symbol: str, market: str = "CN", asset_class: str = "A_STOCK"):
    data = await lookup_quote(symbol=symbol, market=market, asset_class=asset_class)
    if not data:
        raise HTTPException(status_code=404, detail="未查询到该标的行情，请手动输入名称和价格")
    return data


# ---- Accounts ----
@app.get("/api/accounts")
def list_accounts(db: Session = Depends(get_db)):
    return compute_portfolio_state(db)["accounts"]


@app.post("/api/accounts")
def create_account(payload: AccountCreate, db: Session = Depends(get_db)):
    acc = Account(**payload.model_dump())
    db.add(acc)
    db.commit()
    db.refresh(acc)
    record_today_snapshot(db)
    return acc


@app.patch("/api/accounts/{account_id}")
def patch_account(account_id: int, payload: AccountUpdate, db: Session = Depends(get_db)):
    acc = db.query(Account).filter(Account.id == account_id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="账户不存在")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(acc, k, v)
    db.commit()
    db.refresh(acc)
    record_today_snapshot(db)
    return acc


@app.delete("/api/accounts/{account_id}")
def delete_account(account_id: int, db: Session = Depends(get_db)):
    acc = db.query(Account).filter(Account.id == account_id).first()
    if not acc:
        raise HTTPException(status_code=404, detail="账户不存在")
    db.delete(acc)
    db.commit()
    record_today_snapshot(db)
    return {"deleted": True}


# ---- L1 Snapshot Check-in ----
@app.post("/api/snapshots/checkin")
def snapshot_checkin(payload: SnapshotCheckinRequest, db: Session = Depends(get_db)):
    updated = 0
    for item in payload.items:
        acc = db.query(Account).filter(Account.id == item.account_id).first()
        if acc:
            if acc.tracking_mode == "SNAPSHOT":
                acc.snapshot_value = item.total_value_native
            else:
                acc.cash_balance = item.total_value_native
            if item.note:
                acc.note = item.note
            updated += 1
    db.commit()
    snap = record_today_snapshot(db)
    return {"updated": updated, "snapshot_date": snap.snap_date.isoformat(), "total_asset_cny": snap.total_asset_cny}


# ---- L2 Position Upsert / One-Click Reconcile ----
@app.post("/api/positions/reconcile")
def reconcile_position(payload: PositionUpsert, db: Session = Depends(get_db)):
    pos = upsert_position_reconcile(db, **payload.model_dump())
    return {"id": pos.id, "quantity": pos.quantity, "avg_cost": pos.avg_cost}


@app.delete("/api/positions/{position_id}")
def delete_position(position_id: int, db: Session = Depends(get_db)):
    pos = db.query(Position).filter(Position.id == position_id).first()
    if not pos:
        raise HTTPException(status_code=404, detail="持仓不存在")
    db.delete(pos)
    db.commit()
    record_today_snapshot(db)
    return {"deleted": True}


# ---- L3 Transactions ----
@app.get("/api/transactions")
def list_transactions(limit: int = 50, db: Session = Depends(get_db)):
    rows = (
        db.query(Transaction)
        .options(joinedload(Transaction.account), joinedload(Transaction.asset))
        .order_by(Transaction.tx_time.desc(), Transaction.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "account_id": r.account_id,
            "account_name": r.account.name if r.account else "",
            "symbol": r.asset.symbol if r.asset else None,
            "asset_name": r.asset.name if r.asset else None,
            "tx_type": r.tx_type,
            "quantity": r.quantity,
            "price": r.price,
            "amount": round(r.amount, 2),
            "fee": round(r.fee, 2),
            "currency": r.currency,
            "tx_time": r.tx_time.isoformat(),
            "note": r.note,
        }
        for r in rows
    ]


@app.post("/api/transactions")
def create_transaction(payload: TransactionCreate, db: Session = Depends(get_db)):
    try:
        tx = record_transaction(db, **payload.model_dump())
        return {"id": tx.id, "tx_type": tx.tx_type, "amount": tx.amount}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ---- Cash Flows ----
@app.get("/api/cashflows")
def list_cashflows(limit: int = 50, db: Session = Depends(get_db)):
    rows = (
        db.query(CashFlow)
        .options(joinedload(CashFlow.account))
        .order_by(CashFlow.flow_time.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "account_id": r.account_id,
            "account_name": r.account.name if r.account else "",
            "flow_type": r.flow_type,
            "amount": round(r.amount, 2),
            "currency": r.currency,
            "flow_time": r.flow_time.isoformat(),
            "note": r.note,
        }
        for r in rows
    ]


@app.post("/api/cashflows")
def create_cashflow(payload: CashFlowCreate, db: Session = Depends(get_db)):
    try:
        cf = record_cash_flow(db, **payload.model_dump())
        return {"id": cf.id, "flow_type": cf.flow_type, "amount": cf.amount}
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/transfers")
def create_transfer(payload: InternalTransferCreate, db: Session = Depends(get_db)):
    try:
        return record_internal_transfer(db, **payload.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# ---- CSV Bulk Import ----
@app.post("/api/import/csv")
async def import_csv(account_id: int, file: UploadFile = File(...), db: Session = Depends(get_db)):
    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("gbk", errors="ignore")
    try:
        return import_csv_transactions(db, account_id=account_id, content=text)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ---- Settings & Demo Data ----
@app.get("/api/settings")
def get_settings(db: Session = Depends(get_db)):
    return get_settings_dict(db)


@app.patch("/api/settings")
def patch_settings(payload: SettingUpdate, db: Session = Depends(get_db)):
    return update_settings(db, payload.model_dump(exclude_unset=True))


@app.post("/api/demo/reset")
def reset_demo(db: Session = Depends(get_db)):
    clear_all_data(db)
    res = seed_demo_data(db)
    record_today_snapshot(db)
    return res


@app.post("/api/demo/clear")
def clear_demo(db: Session = Depends(get_db)):
    return clear_all_data(db)


# ---- Position Discipline (Stop-Loss / Take-Profit / Thesis / Dividend) ----
@app.patch("/api/positions/{position_id}/discipline")
def patch_position_discipline(
    position_id: int,
    payload: PositionDisciplineUpdate,
    db: Session = Depends(get_db),
):
    pos = (
        db.query(Position)
        .options(joinedload(Position.asset))
        .filter(Position.id == position_id)
        .first()
    )
    if not pos:
        raise HTTPException(status_code=404, detail="未找到该持仓记录")

    fields = payload.model_fields_set
    if "stop_loss_price" in fields:
        if payload.stop_loss_price is not None and payload.stop_loss_price <= 0:
            raise HTTPException(status_code=400, detail="止损价必须大于 0")
        pos.stop_loss_price = payload.stop_loss_price
    if "take_profit_price" in fields:
        if payload.take_profit_price is not None and payload.take_profit_price <= 0:
            raise HTTPException(status_code=400, detail="止盈价必须大于 0")
        pos.take_profit_price = payload.take_profit_price
    if (
        pos.stop_loss_price is not None
        and pos.take_profit_price is not None
        and pos.stop_loss_price >= pos.take_profit_price
    ):
        raise HTTPException(status_code=400, detail="失效止损价必须低于高抛止盈价")
    if "thesis_note" in fields:
        pos.thesis_note = (payload.thesis_note or "").strip() or None
    if "annual_dividend" in fields and pos.asset is not None:
        if payload.annual_dividend is not None and payload.annual_dividend < 0:
            raise HTTPException(status_code=400, detail="每股年分红不能为负数")
        pos.asset.annual_dividend = payload.annual_dividend

    pos.updated_at = datetime.utcnow()
    db.commit()
    return {
        "id": pos.id,
        "stop_loss_price": pos.stop_loss_price,
        "take_profit_price": pos.take_profit_price,
        "thesis_note": pos.thesis_note,
        "annual_dividend": pos.asset.annual_dividend if pos.asset else None,
    }


# ---- Consistent Online SQLite Backup Export (Disk-Streamed, Low-Memory) ----
@app.get("/api/backup/export")
def export_local_backup():
    data_dir = Path(__file__).resolve().parents[1] / "data"
    configured_db = Path(engine.url.database) if (engine.url.database and engine.url.database != ":memory:") else (data_dir / "ledgerpulse.db")
    if not configured_db.is_absolute():
        configured_db = (Path(__file__).resolve().parents[1] / configured_db).resolve()

    db_files = [
        (configured_db.name, configured_db),
        ("research.db", data_dir / "research.db"),
    ]
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    fd, zip_tmp_str = tempfile.mkstemp(suffix=".zip", prefix=f"ledgerpulse-backup-{ts}-")
    os.close(fd)
    zip_tmp_path = Path(zip_tmp_str)
    included: list[dict] = []

    try:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            with zipfile.ZipFile(zip_tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
                seen_arcs: set[str] = set()
                for arc_name, src_path in db_files:
                    if arc_name in seen_arcs or not src_path.exists():
                        continue
                    seen_arcs.add(arc_name)
                    dst_path = tmp_path / arc_name
                    src_conn = sqlite3.connect(str(src_path), timeout=30.0)
                    dst_conn = sqlite3.connect(str(dst_path))
                    try:
                        src_conn.backup(dst_conn)
                    finally:
                        dst_conn.close()
                        src_conn.close()
                    size_bytes = dst_path.stat().st_size
                    zf.write(dst_path, arcname=arc_name)
                    included.append({"file": arc_name, "bytes": size_bytes})
                    try:
                        os.remove(dst_path)
                    except OSError:
                        pass
                manifest = {
                    "app": settings.app_name,
                    "exported_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                    "files": included,
                }
                zf.writestr("backup_manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    except Exception:
        if zip_tmp_path.exists():
            try:
                os.remove(zip_tmp_path)
            except OSError:
                pass
        raise

    filename = f"ledgerpulse-backup-{ts}.zip"
    return FileResponse(
        path=str(zip_tmp_path),
        media_type="application/zip",
        filename=filename,
        background=BackgroundTask(os.remove, str(zip_tmp_path)),
    )

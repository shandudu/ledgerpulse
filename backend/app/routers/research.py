from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app.research import knowledge
from app.services.ths_provider import (
    get_market_temperature,
    get_stock_profile,
    ths_get,
    get_ths_api_key,
)
from app.services.quotes import lookup_quote
from app.services.portfolio import _clean_symbol_digits
from app.services.watchlist_tips import build_smart_watch_tips, fetch_watchlist_tech_map
import httpx

router = APIRouter(prefix="/api/research", tags=["research"])

PROJECT_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = PROJECT_ROOT / "backend" / "data"
RESEARCH_DB = DATA_DIR / "research.db"
NOTES_DIR = PROJECT_ROOT / "knowledge" / "notes"
TURTLE_DIR = PROJECT_ROOT / "research_kits" / "turtle"


_WATCHLIST_INIT_DONE = False
_BUILTIN_BOOTSTRAP_DONE = False


def _bootstrap_builtin_knowledge_if_empty(db_path: Path) -> None:
    """Auto-index repository built-in docs on fresh clone when research.db has 0 documents."""
    global _BUILTIN_BOOTSTRAP_DONE
    if _BUILTIN_BOOTSTRAP_DONE:
        return
    _BUILTIN_BOOTSTRAP_DONE = True
    try:
        conn = sqlite3.connect(str(db_path), timeout=15.0)
        try:
            doc_cnt = conn.execute(
                "SELECT COUNT(*) FROM documents WHERE is_current = 1"
            ).fetchone()[0]
        finally:
            conn.close()
        if doc_cnt > 0:
            return

        # 1. Import Sanxiuzong core docs into library_id=1
        sz_lib = knowledge.get_library(db_path, 1)
        sz_id = sz_lib["id"] if sz_lib else None
        for fname in ("sanxiuzong_philosophy.md", "sanxiuzong_analysis_rubric.md"):
            fp = PROJECT_ROOT / "knowledge" / fname
            if fp.exists():
                knowledge.import_documents(db_path, fp, library_id=sz_id)

        # 2. Ensure Turtle library exists and import turtle docs
        libs = knowledge.list_libraries(db_path)
        turtle_lib = next((l for l in libs if "史诗级韭菜" in l["name"] or "龟龟" in l["name"]), None)
        if not turtle_lib:
            turtle_lib = knowledge.create_library(
                db_path,
                "史诗级韭菜 · 龟龟",
                "史诗级韭菜龟龟投资法与静态烟蒂体系原稿及总结",
            )
        t_id = turtle_lib["id"]
        t_rubric = PROJECT_ROOT / "knowledge" / "turtle_analysis_rubric.md"
        if t_rubric.exists():
            knowledge.import_documents(db_path, t_rubric, library_id=t_id)
        t_dir = PROJECT_ROOT / "knowledge" / "turtle_epic_leek"
        if t_dir.exists():
            knowledge.import_documents(db_path, t_dir, library_id=t_id)
    except Exception:
        pass


def _ensure_research_db() -> Path:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    if not RESEARCH_DB.exists():
        knowledge.init_database(RESEARCH_DB)
    _bootstrap_builtin_knowledge_if_empty(RESEARCH_DB)
    return RESEARCH_DB


def _get_conn() -> sqlite3.Connection:
    db_path = _ensure_research_db()
    conn = sqlite3.connect(str(db_path), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=30000")
    return conn


class NoteCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    content: str = Field(..., min_length=1)
    library_id: Optional[int] = 1
    source_date: Optional[str] = None
    tags: Optional[str] = None


class ScanRequest(BaseModel):
    source_dir: Optional[str] = None
    library_id: Optional[int] = 1


class ReportCreateRequest(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=40)
    title: str = Field(..., min_length=1, max_length=200)
    provider: str = "ledgerpulse-ai"
    markdown: str = Field(..., min_length=1)
    summary: Optional[str] = None


@router.get("/overview")
def research_overview() -> dict[str, Any]:
    db_path = _ensure_research_db()
    libs = knowledge.list_libraries(db_path)
    conn = _get_conn()
    try:
        doc_count = conn.execute(
            "SELECT COUNT(*) FROM documents WHERE is_current = 1"
        ).fetchone()[0]
        chunk_count = conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        report_count = 0
        filing_count = 0
        tables = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        if "reports" in tables:
            report_count = conn.execute("SELECT COUNT(*) FROM reports").fetchone()[0]
        if "filings" in tables:
            filing_count = conn.execute("SELECT COUNT(*) FROM filings").fetchone()[0]
    finally:
        conn.close()

    return {
        "document_count": doc_count,
        "chunk_count": chunk_count,
        "report_count": report_count,
        "filing_count": filing_count,
        "libraries": libs,
        "notes_dir": str(NOTES_DIR),
        "turtle_kit_ready": TURTLE_DIR.exists(),
    }


@router.get("/search")
def research_search(
    q: str = Query(..., min_length=1),
    library_id: Optional[int] = Query(None),
    limit: int = Query(20, ge=1, le=100),
) -> dict[str, Any]:
    db_path = _ensure_research_db()
    items = knowledge.search_knowledge(
        db_path,
        query=q,
        limit=limit,
        library_id=library_id,
    )
    return {"query": q, "count": len(items), "items": items}


@router.get("/documents")
def research_documents(
    library_id: Optional[int] = Query(None),
    limit: int = Query(40, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    conn = _get_conn()
    try:
        if library_id is not None:
            rows = conn.execute(
                """
                SELECT d.id, d.title, d.file_name, d.file_type, d.source_date,
                       d.chunk_count, d.size_bytes, d.source_path, d.imported_at
                FROM documents d
                WHERE d.is_current = 1
                  AND (d.library_id = ? OR EXISTS (
                      SELECT 1 FROM library_documents ld
                      WHERE ld.document_id = d.id AND ld.library_id = ?
                  ))
                ORDER BY COALESCE(d.source_date, '') DESC, d.id DESC
                LIMIT ? OFFSET ?
                """,
                (library_id, library_id, limit, offset),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, title, file_name, file_type, source_date,
                       chunk_count, size_bytes, source_path, imported_at
                FROM documents
                WHERE is_current = 1
                ORDER BY COALESCE(source_date, '') DESC, id DESC
                LIMIT ? OFFSET ?
                """,
                (limit, offset),
            ).fetchall()
        return {"items": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.get("/library-tree")
def research_library_tree() -> dict[str, Any]:
    """Group all repository knowledge & system docs by investment framework."""
    _ensure_research_db()

    def _entry(p: Path, group_key: str, in_git: bool = True) -> dict[str, Any]:
        rel = p.relative_to(PROJECT_ROOT).as_posix()
        return {
            "name": p.stem,
            "file_name": p.name,
            "rel_path": rel,
            "ext": p.suffix.lower().lstrip("."),
            "size_bytes": p.stat().st_size,
            "group": group_key,
            "in_git": in_git,
        }

    sanxiuzong_docs: list[dict[str, Any]] = []
    for fname in ("sanxiuzong_philosophy.md", "sanxiuzong_analysis_rubric.md"):
        fp = PROJECT_ROOT / "knowledge" / fname
        if fp.exists():
            sanxiuzong_docs.append(_entry(fp, "sanxiuzong", True))
    if NOTES_DIR.exists():
        for fp in sorted(NOTES_DIR.glob("*.md")):
            sanxiuzong_docs.append(_entry(fp, "sanxiuzong", False))

    turtle_docs: list[dict[str, Any]] = []
    t_rubric = PROJECT_ROOT / "knowledge" / "turtle_analysis_rubric.md"
    if t_rubric.exists():
        turtle_docs.append(_entry(t_rubric, "turtle", True))
    t_epic_dir = PROJECT_ROOT / "knowledge" / "turtle_epic_leek"
    if t_epic_dir.exists():
        for fp in sorted(t_epic_dir.iterdir()):
            if fp.is_file() and fp.suffix.lower() in (".md", ".pdf", ".docx", ".txt"):
                turtle_docs.append(_entry(fp, "turtle", True))
    t_cig = TURTLE_DIR / "ciguttprepare"
    if t_cig.exists():
        for fp in sorted(t_cig.glob("*.md")):
            turtle_docs.append(_entry(fp, "turtle", True))
    t_prompts = TURTLE_DIR / "prompts"
    if t_prompts.exists():
        for fp in sorted(t_prompts.glob("*.md")):
            turtle_docs.append(_entry(fp, "turtle", True))

    project_docs: list[dict[str, Any]] = []
    for fp in (
        PROJECT_ROOT / "README.md",
        PROJECT_ROOT / "PRD.md",
        PROJECT_ROOT / "DESIGN_SYSTEM.md",
        TURTLE_DIR / "README.md",
    ):
        if fp.exists():
            project_docs.append(_entry(fp, "project", True))

    groups = [
        {
            "key": "sanxiuzong",
            "title": "散修宗体系",
            "subtitle": "核心投资哲学、游击/主线分析标尺与本地笔记",
            "items": sanxiuzong_docs,
        },
        {
            "key": "turtle",
            "title": "史诗级韭菜 · 龟龟与静态烟蒂体系",
            "subtitle": "商业模式/穿透回报/仓位弹性差原稿、总结与 Prompt 工作流",
            "items": turtle_docs,
        },
        {
            "key": "project",
            "title": "项目与架构文档",
            "subtitle": "README、产品需求文档 (PRD) 与设计系统规范",
            "items": project_docs,
        },
    ]
    return {"groups": groups}


@router.get("/doc-content")
def research_doc_content(rel_path: str = Query(..., min_length=1)) -> dict[str, Any]:
    """Read full text of a project doc (.md/.txt directly, or extracted chunks for .pdf/.docx)."""
    target = (PROJECT_ROOT / rel_path).resolve()
    allowed_roots = [
        (PROJECT_ROOT / "knowledge").resolve(),
        TURTLE_DIR.resolve(),
    ]
    allowed_root_files = {
        (PROJECT_ROOT / "README.md").resolve(),
        (PROJECT_ROOT / "PRD.md").resolve(),
        (PROJECT_ROOT / "DESIGN_SYSTEM.md").resolve(),
    }
    in_allowed_dir = any(r in target.parents for r in allowed_roots)
    if (not in_allowed_dir and target not in allowed_root_files) or not target.is_file():
        raise HTTPException(status_code=403, detail="仅支持读取项目文档目录下的文件")

    ext = target.suffix.lower()
    if ext in (".md", ".txt"):
        content = target.read_text(encoding="utf-8", errors="replace")
        return {
            "rel_path": target.relative_to(PROJECT_ROOT).as_posix(),
            "file_name": target.name,
            "ext": ext.lstrip("."),
            "content": content,
        }

    # For PDF/DOCX, try reading extracted chunks from research.db, or parse on-demand
    conn = _get_conn()
    try:
        row = conn.execute(
            "SELECT id, title FROM documents WHERE is_current = 1 AND (source_path = ? OR file_name = ?) LIMIT 1",
            (str(target), target.name),
        ).fetchone()
        if row:
            chunks = conn.execute(
                "SELECT content FROM chunks WHERE document_id = ? ORDER BY ordinal ASC",
                (row["id"],),
            ).fetchall()
            if chunks:
                return {
                    "rel_path": target.relative_to(PROJECT_ROOT).as_posix(),
                    "file_name": target.name,
                    "ext": ext.lstrip("."),
                    "content": "\n\n".join(c["content"] for c in chunks),
                }
    finally:
        conn.close()

    try:
        extracted = knowledge.extract_document(target)
        return {
            "rel_path": target.relative_to(PROJECT_ROOT).as_posix(),
            "file_name": target.name,
            "ext": ext.lstrip("."),
            "content": extracted.text,
        }
    except Exception as e:
        raise HTTPException(status_code=422, detail=f"该文件暂不支持直接文本预览：{e}")


@router.post("/notes")
def create_research_note(req: NoteCreateRequest) -> dict[str, Any]:
    db_path = _ensure_research_db()
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    date_str = (req.source_date or datetime.now().strftime("%Y-%m-%d")).strip()
    safe_title = re.sub(r'[\\/:*?"<>|\r\n]+', "_", req.title.strip())[:80]
    stamp = datetime.now().strftime("%H%M%S")
    file_path = NOTES_DIR / f"{date_str}_{safe_title}_{stamp}.md"

    frontmatter_lines = [
        "---",
        f"title: {req.title.strip()}",
        f"date: {date_str}",
    ]
    if req.tags and req.tags.strip():
        frontmatter_lines.append(f"tags: {req.tags.strip()}")
    frontmatter_lines.append("---\n")
    full_text = "\n".join(frontmatter_lines) + f"\n# {req.title.strip()}\n\n{req.content.strip()}\n"
    file_path.write_text(full_text, encoding="utf-8")

    # Ensure library exists if specified
    lib_id = req.library_id
    if lib_id is not None and not knowledge.get_library(db_path, lib_id):
        lib_id = None

    summary = knowledge.import_documents(db_path, file_path, library_id=lib_id)
    return {
        "ok": True,
        "file_path": str(file_path),
        "import_summary": summary,
    }


@router.post("/scan")
def scan_research_directory(req: ScanRequest) -> dict[str, Any]:
    db_path = _ensure_research_db()
    knowledge_root = (PROJECT_ROOT / "knowledge").resolve()
    if req.source_dir:
        target = Path(req.source_dir).expanduser().resolve()
        if knowledge_root not in target.parents and target != knowledge_root:
            raise HTTPException(status_code=403, detail="出于安全限制，仅允许扫描项目 knowledge/ 下的目录")
    else:
        target = NOTES_DIR
    if not target.exists():
        raise HTTPException(status_code=400, detail=f"目录不存在: {target}")
    lib_id = req.library_id
    if lib_id is not None and not knowledge.get_library(db_path, lib_id):
        lib_id = None
    summary = knowledge.import_documents(db_path, target, library_id=lib_id)
    return {"ok": True, "source_dir": str(target), "summary": summary}


def _extract_report_markdown(payload_raw: Optional[str]) -> tuple[str, Optional[dict[str, Any]]]:
    if not payload_raw:
        return "", None
    try:
        parsed = json.loads(payload_raw)
        if isinstance(parsed, dict):
            for key in ("markdown", "report_markdown", "content", "summary", "analysis"):
                if isinstance(parsed.get(key), str) and parsed[key].strip():
                    return parsed[key], parsed
            return json.dumps(parsed, ensure_ascii=False, indent=2), parsed
        return str(parsed), None
    except Exception:
        return payload_raw, None


@router.get("/reports")
def list_research_reports(
    school: Optional[str] = Query(None, description="sanxiuzong | turtle"),
    limit: int = Query(30, ge=1, le=100),
) -> dict[str, Any]:
    conn = _get_conn()
    try:
        tables = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        if "reports" not in tables:
            return {"items": []}
        if school == "turtle":
            rows = conn.execute(
                """
                SELECT id, symbol, title, provider, created_at, review_status, payload_json
                FROM reports
                WHERE provider LIKE '%turtle%' OR symbol = 'TURTLE'
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        elif school == "sanxiuzong":
            rows = conn.execute(
                """
                SELECT id, symbol, title, provider, created_at, review_status, payload_json
                FROM reports
                WHERE provider NOT LIKE '%turtle%' AND symbol != 'TURTLE'
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, symbol, title, provider, created_at, review_status, payload_json
                FROM reports
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        items = []
        for r in rows:
            md, parsed = _extract_report_markdown(r["payload_json"])
            preview = ""
            if parsed and isinstance(parsed.get("summary"), str):
                preview = parsed["summary"][:180]
            else:
                preview = re.sub(r"\s+", " ", md)[:180]
            items.append(
                {
                    "id": r["id"],
                    "symbol": r["symbol"],
                    "title": r["title"],
                    "provider": r["provider"],
                    "created_at": r["created_at"],
                    "review_status": r["review_status"],
                    "preview": preview,
                }
            )
        return {"items": items}
    finally:
        conn.close()


@router.get("/reports/{report_id}")
def get_research_report(report_id: int) -> dict[str, Any]:
    conn = _get_conn()
    try:
        row = conn.execute(
            """
            SELECT id, symbol, title, provider, created_at, review_status, payload_json
            FROM reports
            WHERE id = ?
            """,
            (report_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="报告不存在")
        md, parsed = _extract_report_markdown(row["payload_json"])
        return {
            "id": row["id"],
            "symbol": row["symbol"],
            "title": row["title"],
            "provider": row["provider"],
            "created_at": row["created_at"],
            "review_status": row["review_status"],
            "markdown": md,
            "payload": parsed,
        }
    finally:
        conn.close()


@router.post("/reports")
def create_research_report(req: ReportCreateRequest) -> dict[str, Any]:
    conn = _get_conn()
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                title TEXT NOT NULL,
                provider TEXT NOT NULL,
                evidence_hash TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                evidence_json TEXT,
                snapshot_json TEXT,
                review_status TEXT DEFAULT 'pending',
                review_due_at TEXT
            )
            """
        )
        payload = {
            "summary": req.summary or req.markdown[:180],
            "markdown": req.markdown,
        }
        payload_json = json.dumps(payload, ensure_ascii=False)
        ev_hash = hashlib.sha256(payload_json.encode("utf-8")).hexdigest()[:16]
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cur = conn.execute(
            """
            INSERT INTO reports(symbol, title, provider, evidence_hash, payload_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (req.symbol.strip().upper(), req.title.strip(), req.provider, ev_hash, payload_json, now_str),
        )
        conn.commit()
        return {"ok": True, "id": cur.lastrowid}
    finally:
        conn.close()


def _ensure_market_temp_cache_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS market_temp_cache (
            cache_key TEXT PRIMARY KEY,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )


def _is_valid_market_temp(payload: Any) -> bool:
    if not isinstance(payload, dict) or not payload.get("configured"):
        return False
    # If THS key is configured, require THS data to have succeeded before persisting
    if payload.get("ths_configured") and not payload.get("ths_ok"):
        return False
    has_any_market = any(
        bool(payload.get(k))
        for k in ("indices", "hk_indices", "us_indices", "crypto_tickers", "hot_stocks")
    )
    return has_any_market


def _read_market_temp_cache() -> Optional[dict[str, Any]]:
    try:
        conn = _get_conn()
        try:
            _ensure_market_temp_cache_table(conn)
            row = conn.execute(
                "SELECT payload_json, updated_at FROM market_temp_cache WHERE cache_key = 'global'"
            ).fetchone()
            if not row:
                return None
            payload = json.loads(row["payload_json"])
            if _is_valid_market_temp(payload):
                payload["from_cache"] = True
                if not payload.get("updated_at"):
                    payload["updated_at"] = row["updated_at"]
                return payload
        finally:
            conn.close()
    except Exception:
        return None
    return None


def _write_market_temp_cache(payload: dict[str, Any]) -> None:
    if not _is_valid_market_temp(payload):
        return
    try:
        conn = _get_conn()
        try:
            _ensure_market_temp_cache_table(conn)
            updated_at = str(payload.get("updated_at") or datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
            conn.execute(
                """
                INSERT INTO market_temp_cache (cache_key, payload_json, updated_at)
                VALUES ('global', ?, ?)
                ON CONFLICT(cache_key) DO UPDATE SET
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (json.dumps(payload, ensure_ascii=False), updated_at),
            )
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


@router.get("/market-temperature")
async def api_market_temperature(force: bool = Query(False)) -> dict[str, Any]:
    cached = _read_market_temp_cache()
    if not force and cached is not None:
        return cached
    try:
        fresh = await get_market_temperature(force_refresh=True)
        if _is_valid_market_temp(fresh):
            if fresh.get("sanxiuzong_signals") is None and cached and cached.get("sanxiuzong_signals"):
                fresh["sanxiuzong_signals"] = cached["sanxiuzong_signals"]
            fresh["from_cache"] = False
            _write_market_temp_cache(fresh)
            return fresh
        if cached is not None:
            cached["stale_warning"] = "实时行情接口响应异常或超时，已安全回退展示上次固化缓存"
            return cached
        return fresh
    except Exception as e:
        if cached is not None:
            cached["stale_warning"] = f"实时刷新失败，已展示上次固化缓存：{e}"
            return cached
        raise HTTPException(status_code=502, detail=f"同花顺大盘数据获取失败: {e}")


@router.get("/stock-profile")
async def api_stock_profile(q: str = Query(..., min_length=1)) -> dict[str, Any]:
    try:
        return await get_stock_profile(q)
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


class WatchItemCreate(BaseModel):
    symbol: str = Field(..., min_length=1, max_length=32)
    name: Optional[str] = Field("", max_length=80)
    asset_type: str = Field("A_STOCK", description="INDEX | A_STOCK | ETF | HK_US | OTC_FUND | CRYPTO")
    school: str = Field("龟龟框架", description="散修宗 | 龟龟框架 | 通用自选")
    direction: str = Field("BELOW", description="BELOW | ABOVE")
    target_price: float = Field(0.0, ge=0)
    status_tag: str = Field("继续等待", description="可买一手观察 | 继续等待 | 已有底仓·等加仓 | 持有观望")
    note: Optional[str] = None


class WatchItemPatch(BaseModel):
    status_tag: Optional[str] = None
    target_price: Optional[float] = Field(None, ge=0)
    direction: Optional[str] = None
    school: Optional[str] = None
    note: Optional[str] = None


DEFAULT_WATCH_ITEMS = [
    ("000688.SH", "科创50指数", "INDEX", "散修宗", "BELOW", 1200.0, "继续等待", "第一档启动定投区（1150-1200，黄金坑1036）"),
    ("000333.SZ", "美的集团", "A_STOCK", "龟龟框架", "BELOW", 85.0, "可买一手观察", "现价已过龟龟3%底线可建底仓；85元为第二手加仓线"),
    ("600941.SH", "中国移动", "A_STOCK", "龟龟框架", "BELOW", 95.0, "可买一手观察", "现价穿透回报率~3.36%已过线；95元为舒适加仓线"),
    ("600036.SH", "招商银行", "A_STOCK", "龟龟框架", "BELOW", 40.0, "可买一手观察", "现价穿透回报率~3.99%最扎实；40元为加仓线"),
    ("600900.SH", "长江电力", "A_STOCK", "龟龟框架", "BELOW", 25.0, "继续等待", "水电垄断底仓，跌回25元下穿透回报率才过3%"),
    ("600377.SH", "宁沪高速", "A_STOCK", "龟龟框架", "BELOW", 12.5, "继续等待", "路权垄断高速，跌破12.5过龟龟3%红线"),
]


def _ensure_watchlist_table(conn: sqlite3.Connection) -> None:
    global _WATCHLIST_INIT_DONE
    if _WATCHLIST_INIT_DONE:
        return
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS watch_alerts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            symbol TEXT NOT NULL,
            name TEXT NOT NULL,
            asset_type TEXT NOT NULL DEFAULT 'A_STOCK',
            school TEXT NOT NULL DEFAULT '龟龟框架',
            direction TEXT NOT NULL DEFAULT 'BELOW',
            target_price REAL NOT NULL,
            note TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            last_price REAL,
            last_change_pct REAL,
            last_checked_at TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
        """
    )
    cols = {r[1] for r in conn.execute("PRAGMA table_info(watch_alerts)").fetchall()}
    if "last_price" not in cols:
        conn.execute("ALTER TABLE watch_alerts ADD COLUMN last_price REAL")
    if "last_change_pct" not in cols:
        conn.execute("ALTER TABLE watch_alerts ADD COLUMN last_change_pct REAL")
    if "last_checked_at" not in cols:
        conn.execute("ALTER TABLE watch_alerts ADD COLUMN last_checked_at TEXT")
    if "tech_json" not in cols:
        conn.execute("ALTER TABLE watch_alerts ADD COLUMN tech_json TEXT")
    if "status_tag" not in cols:
        conn.execute("ALTER TABLE watch_alerts ADD COLUMN status_tag TEXT NOT NULL DEFAULT '继续等待'")
        for sym, _, _, _, _, _, stag, note in DEFAULT_WATCH_ITEMS:
            conn.execute(
                "UPDATE watch_alerts SET status_tag=?, note=? WHERE symbol=?",
                (stag, note, sym),
            )
    conn.commit()

    cnt = conn.execute("SELECT COUNT(*) FROM watch_alerts").fetchone()[0]
    if cnt == 0:
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        for sym, name, atype, school, direction, target, stag, note in DEFAULT_WATCH_ITEMS:
            conn.execute(
                """
                INSERT INTO watch_alerts(symbol, name, asset_type, school, direction, target_price, status_tag, note, enabled, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (sym, name, atype, school, direction, target, stag, note, now_str),
            )
        conn.commit()
    _WATCHLIST_INIT_DONE = True


async def _fetch_live_prices_for_watchlist(rows: list[dict[str, Any]]) -> dict[str, tuple[float, float]]:
    """Return symbol -> (last_price, change_pct)."""
    prices: dict[str, tuple[float, float]] = {}
    idx_codes = [r["symbol"] for r in rows if r["asset_type"] == "INDEX"]
    stock_codes = [r["symbol"] for r in rows if r["asset_type"] in ("A_STOCK", "ETF")]
    crypto_syms = [r["symbol"] for r in rows if r["asset_type"] == "CRYPTO"]

    has_ths = bool(get_ths_api_key())
    if has_ths and idx_codes:
        try:
            d = await ths_get("/api/a-share-index/prices/snapshot", {"thscodes": ",".join(set(idx_codes))})
            for it in (d or {}).get("item") or []:
                lp = float(it.get("last_price") or 0.0)
                if lp > 0:
                    prices[it["thscode"]] = (
                        round(lp, 3),
                        round(float(it.get("price_change_ratio_pct") or 0.0), 2),
                    )
        except Exception:
            pass

    if has_ths and stock_codes:
        try:
            d = await ths_get("/api/a-share/prices/snapshot", {"thscodes": ",".join(set(stock_codes))})
            for it in (d or {}).get("item") or []:
                lp = float(it.get("last_price") or 0.0)
                if lp > 0:
                    prices[it["thscode"]] = (
                        round(lp, 3),
                        round(float(it.get("price_change_ratio_pct") or 0.0), 2),
                    )
        except Exception:
            pass

    # Fallback via Tencent for any missing INDEX/A_STOCK/ETF
    missing_cn = [r for r in rows if r["asset_type"] in ("INDEX", "A_STOCK", "ETF") and r["symbol"] not in prices]
    if missing_cn:
        q_map: dict[str, str] = {}
        for r in missing_cn:
            s = r["symbol"].upper()
            if s.endswith(".SH"):
                q_map[f"sh{s[:6]}"] = r["symbol"]
            elif s.endswith(".SZ"):
                q_map[f"sz{s[:6]}"] = r["symbol"]
            elif s.endswith(".BJ"):
                q_map[f"bj{s[:6]}"] = r["symbol"]
            elif s == "HSTECH":
                q_map["r_hkHSTECH"] = r["symbol"]
            elif s == "HSI":
                q_map["r_hkHSI"] = r["symbol"]
        if q_map:
            try:
                async with httpx.AsyncClient(timeout=8.0) as client:
                    resp = await client.get(f"https://qt.gtimg.cn/q={','.join(q_map.keys())}")
                text_body = resp.content.decode("gbk", errors="replace")
                for line in text_body.strip().splitlines():
                    parts = line.split("~")
                    if len(parts) <= 33:
                        continue
                    for qk, orig_sym in q_map.items():
                        if qk in parts[0]:
                            lp = float(parts[3] or 0.0)
                            if lp > 0:
                                prices[orig_sym] = (round(lp, 3), round(float(parts[32] or 0.0), 2))
            except Exception:
                pass

    # Crypto via OKX
    if crypto_syms:
        async with httpx.AsyncClient(timeout=8.0) as client:
            for sym in set(crypto_syms):
                inst = sym.upper() if "-" in sym else f"{sym.upper()}-USDT"
                try:
                    resp = await client.get(f"https://www.okx.com/api/v5/market/ticker?instId={inst}")
                    dlist = resp.json().get("data") or []
                    if dlist:
                        last = float(dlist[0]["last"])
                        o24 = float(dlist[0].get("open24h") or 0.0)
                        chg = round((last - o24) / o24 * 100.0, 2) if o24 else 0.0
                        prices[sym] = (round(last, 2), chg)
                except Exception:
                    pass

    # HK_US and OTC_FUND via lookup_quote
    extra_rows = [r for r in rows if r["asset_type"] in ("HK_US", "OTC_FUND") and r["symbol"] not in prices]
    for r in extra_rows:
        try:
            s = r["symbol"].strip().upper()
            mkt = "CN" if r["asset_type"] == "OTC_FUND" else ("HK" if (s.endswith(".HK") or s.isdigit()) else "US")
            q = await lookup_quote(symbol=s, market=mkt, asset_class=r["asset_type"])
            if q and q.get("price", 0) > 0:
                prices[r["symbol"]] = (round(float(q["price"]), 4), round(float(q.get("change_pct") or 0.0), 2))
        except Exception:
            pass

    return prices


def _read_ledger_holdings_snapshot() -> tuple[dict[str, dict[str, Any]], dict[str, float], dict[str, tuple[float, float]]]:
    """Read-only lookup of user's current holdings, custom annual_dividend & live asset quotes from ledgerpulse.db."""
    held_map: dict[str, dict[str, Any]] = {}
    div_map: dict[str, float] = {}
    asset_quote_map: dict[str, tuple[float, float]] = {}
    ledger_db = DATA_DIR / "ledgerpulse.db"
    if not ledger_db.exists():
        return held_map, div_map, asset_quote_map
    try:
        lconn = sqlite3.connect(f"file:{ledger_db.as_posix()}?mode=ro", uri=True, timeout=5.0)
        lconn.row_factory = sqlite3.Row
        try:
            for ar in lconn.execute(
                "SELECT symbol, last_price, price_change_pct, annual_dividend FROM assets"
            ):
                cs_a = _clean_symbol_digits(ar["symbol"])
                if ar["annual_dividend"] is not None:
                    div_map[cs_a] = float(ar["annual_dividend"])
                a_lp = float(ar["last_price"] or 0.0)
                if a_lp > 0:
                    asset_quote_map[cs_a] = (a_lp, float(ar["price_change_pct"] or 0.0))
            rows = lconn.execute(
                """
                SELECT a.symbol, p.quantity, p.diluted_cost, p.avg_cost, a.last_price
                FROM positions p
                JOIN assets a ON p.asset_id = a.id
                JOIN accounts acc ON p.account_id = acc.id
                WHERE p.quantity > 1e-8 AND acc.include_in_total = 1 AND acc.is_archived = 0
                """
            ).fetchall()
            for r in rows:
                cs = _clean_symbol_digits(r["symbol"])
                qty = float(r["quantity"] or 0.0)
                lp = float(r["last_price"] or 0.0)
                cost = float(r["diluted_cost"] if r["diluted_cost"] is not None else (r["avg_cost"] or 0.0))
                cur = held_map.setdefault(cs, {"quantity": 0.0, "cost_sum": 0.0, "mv_sum": 0.0})
                cur["quantity"] += qty
                cur["cost_sum"] += qty * cost
                cur["mv_sum"] += qty * lp
            for cs, d in held_map.items():
                d["pnl_pct"] = (
                    round(((d["mv_sum"] - d["cost_sum"]) / abs(d["cost_sum"])) * 100.0, 2)
                    if abs(d["cost_sum"]) > 1e-6 and d["mv_sum"] > 0
                    else 0.0
                )
                d["quantity"] = round(d["quantity"], 4)
        finally:
            lconn.close()
    except Exception:
        pass
    return held_map, div_map, asset_quote_map


@router.get("/watchlist")
async def get_watchlist(
    refresh: bool = Query(False),
    school: Optional[str] = Query(None, description="散修宗 | 龟龟框架 | 通用自选"),
) -> dict[str, Any]:
    conn = _get_conn()
    try:
        _ensure_watchlist_table(conn)
        if school:
            raw_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM watch_alerts WHERE enabled = 1 AND school = ? ORDER BY id ASC",
                    (school,),
                ).fetchall()
            ]
        else:
            raw_rows = [
                dict(r)
                for r in conn.execute("SELECT * FROM watch_alerts WHERE enabled = 1 ORDER BY id ASC").fetchall()
            ]
    finally:
        conn.close()

    # Auto-fetch on first-ever check (last_checked_at or tech_json IS NULL) or explicit refresh
    needs_initial = any(r.get("last_checked_at") is None or r.get("tech_json") is None for r in raw_rows)
    if (refresh or needs_initial) and raw_rows:
        rows_for_tech = raw_rows if refresh else [r for r in raw_rows if r.get("tech_json") is None]
        live_prices = await _fetch_live_prices_for_watchlist(raw_rows)
        tech_map = await fetch_watchlist_tech_map(rows_for_tech) if rows_for_tech else {}
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        conn = _get_conn()
        try:
            for r in raw_rows:
                t_json_str = r.get("tech_json")
                if r["symbol"] in tech_map:
                    t_json_str = json.dumps(tech_map[r["symbol"]], ensure_ascii=False)
                    r["tech_json"] = t_json_str
                elif t_json_str is None:
                    t_json_str = "{}"
                    r["tech_json"] = t_json_str

                if r["symbol"] in live_prices:
                    lp, chg = live_prices[r["symbol"]]
                    r["last_price"] = lp
                    r["last_change_pct"] = chg
                    r["last_checked_at"] = now_str
                    conn.execute(
                        "UPDATE watch_alerts SET last_price=?, last_change_pct=?, last_checked_at=?, tech_json=? WHERE id=?",
                        (lp, chg, now_str, t_json_str, r["id"]),
                    )
                else:
                    checked_val = r.get("last_checked_at") or now_str
                    r["last_checked_at"] = checked_val
                    conn.execute(
                        "UPDATE watch_alerts SET last_checked_at=?, tech_json=? WHERE id=?",
                        (checked_val, t_json_str, r["id"]),
                    )
            conn.commit()
        finally:
            conn.close()

    mkt_cached = _read_market_temp_cache() or {}
    sz_overall = ((mkt_cached.get("sanxiuzong_signals") or {}).get("overall")) or {}
    market_red_count = int(sz_overall.get("red_count") or 0)
    held_map, div_map, asset_quote_map = _read_ledger_holdings_snapshot()

    items = []
    triggered_count = 0
    highlight_count = 0
    latest_checked = None
    for r in raw_rows:
        clean_s = _clean_symbol_digits(r["symbol"])
        lp = r.get("last_price")
        chg = r.get("last_change_pct")
        # If ledgerpulse.db has a fresh quote (e.g. from Overview refresh), sync it when watch_alerts is older/empty
        if not refresh and clean_s in asset_quote_map:
            a_lp, a_chg = asset_quote_map[clean_s]
            if not lp or lp <= 0 or clean_s in held_map:
                lp = a_lp
                chg = a_chg
                r["last_price"] = lp
                r["last_change_pct"] = chg
        if r.get("last_checked_at") and (not latest_checked or r["last_checked_at"] > latest_checked):
            latest_checked = r["last_checked_at"]
        target = float(r.get("target_price") or 0.0)
        triggered = False
        distance_pct = None
        if target > 0 and lp is not None and lp > 0:
            distance_pct = round((target - lp) / lp * 100.0, 2)
            if r["direction"] == "BELOW" and lp <= target:
                triggered = True
            elif r["direction"] == "ABOVE" and lp >= target:
                triggered = True
        if triggered:
            triggered_count += 1

        try:
            tech_dict = json.loads(r.get("tech_json") or "{}")
            if not isinstance(tech_dict, dict):
                tech_dict = {}
        except Exception:
            tech_dict = {}

        custom_div = div_map.get(clean_s)
        smart_tips, indicators, has_highlight = build_smart_watch_tips(
            row=r,
            tech=tech_dict,
            market_red_count=market_red_count,
            custom_annual_div=custom_div,
        )
        if triggered or has_highlight:
            highlight_count += 1

        held_info = held_map.get(clean_s)
        items.append({
            **r,
            "current_price": lp,
            "change_pct": chg,
            "distance_pct": distance_pct,
            "triggered": triggered,
            "smart_tips": smart_tips,
            "indicators": indicators,
            "has_highlight_tip": bool(triggered or has_highlight),
            "held_quantity": held_info["quantity"] if held_info else 0.0,
            "held_pnl_pct": held_info["pnl_pct"] if held_info else None,
        })

    items.sort(
        key=lambda x: (
            0 if x["triggered"] else (1 if x["has_highlight_tip"] else (2 if x.get("status_tag") == "可买一手观察" else 3)),
            abs(x["distance_pct"]) if x["distance_pct"] is not None else 999,
        )
    )
    return {
        "updated_at": latest_checked or datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "triggered_count": triggered_count,
        "highlight_count": highlight_count,
        "market_red_count": market_red_count,
        "items": items,
    }


@router.post("/watchlist")
async def create_watch_item(req: WatchItemCreate) -> dict[str, Any]:
    sym = req.symbol.strip().upper()
    if re.fullmatch(r"\d{6}", sym):
        if req.asset_type == "INDEX":
            sym = f"{sym}.SZ" if sym.startswith("399") else f"{sym}.SH"
        elif req.asset_type in ("A_STOCK", "ETF"):
            if sym.startswith(("6", "5")):
                sym = f"{sym}.SH"
            elif sym.startswith(("8", "4", "9")):
                sym = f"{sym}.BJ"
            else:
                sym = f"{sym}.SZ"

    resolved_name = (req.name or "").strip()
    init_lp: Optional[float] = None
    init_chg: Optional[float] = None
    try:
        mkt = (
            "CRYPTO"
            if req.asset_type == "CRYPTO"
            else ("HK" if (req.asset_type == "HK_US" and (sym.endswith(".HK") or sym.split(".")[0].isdigit()))
                  else ("US" if req.asset_type == "HK_US" else "CN"))
        )
        q_class = "A_STOCK" if req.asset_type == "INDEX" else req.asset_type
        if req.asset_type != "INDEX":
            q = await lookup_quote(symbol=sym, market=mkt, asset_class=q_class)
            if q:
                if not resolved_name and q.get("name"):
                    resolved_name = str(q["name"]).strip()
                if q.get("price", 0) > 0:
                    init_lp = round(float(q["price"]), 4)
                    init_chg = round(float(q.get("change_pct") or 0.0), 2)
        if init_lp is None:
            live = await _fetch_live_prices_for_watchlist([{"symbol": sym, "asset_type": req.asset_type}])
            if sym in live:
                init_lp, init_chg = live[sym]
    except Exception:
        pass

    if not resolved_name:
        resolved_name = sym

    tech_str: Optional[str] = None
    try:
        tm = await fetch_watchlist_tech_map([{"symbol": sym, "asset_type": req.asset_type}])
        if sym in tm:
            tech_str = json.dumps(tm[sym], ensure_ascii=False)
    except Exception:
        pass

    conn = _get_conn()
    try:
        _ensure_watchlist_table(conn)
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        cur = conn.execute(
            """
            INSERT INTO watch_alerts(
                symbol, name, asset_type, school, direction, target_price,
                status_tag, note, enabled, last_price, last_change_pct, last_checked_at, tech_json, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
            """,
            (
                sym,
                resolved_name,
                req.asset_type,
                req.school,
                req.direction,
                float(req.target_price or 0.0),
                req.status_tag,
                req.note,
                init_lp,
                init_chg,
                now_str if init_lp is not None else None,
                tech_str,
                now_str,
            ),
        )
        conn.commit()
        return {"ok": True, "id": cur.lastrowid, "name": resolved_name}
    finally:
        conn.close()


@router.patch("/watchlist/{item_id}")
def patch_watch_item(item_id: int, req: WatchItemPatch) -> dict[str, Any]:
    conn = _get_conn()
    try:
        _ensure_watchlist_table(conn)
        updates = []
        params: list[Any] = []
        if req.status_tag is not None:
            updates.append("status_tag = ?")
            params.append(req.status_tag)
        if req.target_price is not None:
            updates.append("target_price = ?")
            params.append(req.target_price)
        if req.direction is not None:
            updates.append("direction = ?")
            params.append(req.direction)
        if req.school is not None:
            updates.append("school = ?")
            params.append(req.school)
        if req.note is not None:
            updates.append("note = ?")
            params.append(req.note)
        if updates:
            params.append(item_id)
            conn.execute(f"UPDATE watch_alerts SET {', '.join(updates)} WHERE id = ?", params)
            conn.commit()
        return {"ok": True}
    finally:
        conn.close()


@router.delete("/watchlist/{item_id}")
def delete_watch_item(item_id: int) -> dict[str, Any]:
    conn = _get_conn()
    try:
        _ensure_watchlist_table(conn)
        conn.execute("DELETE FROM watch_alerts WHERE id = ?", (item_id,))
        conn.commit()
        return {"ok": True}
    finally:
        conn.close()

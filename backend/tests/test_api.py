import tempfile
from pathlib import Path
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base, get_db
from app.main import app
from app.services.seed import seed_demo_data


def test_full_mvp_backend_flow():
    # Strictly isolate tests from user's production ledgerpulse.db!
    with tempfile.TemporaryDirectory() as tmpdir:
        test_db_path = Path(tmpdir) / "test_isolated.db"
        test_engine = create_engine(
            f"sqlite:///{test_db_path.as_posix()}",
            connect_args={"check_same_thread": False},
        )
        TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)
        Base.metadata.create_all(bind=test_engine)
        with TestingSession() as s:
            seed_demo_data(s)

        def _override_get_db():
            db = TestingSession()
            try:
                yield db
            finally:
                db.close()

        app.dependency_overrides[get_db] = _override_get_db
        try:
            with TestClient(app, raise_server_exceptions=True) as client:
                # Health
                r = client.get("/api/health")
                assert r.status_code == 200

                # Dashboard seeded in isolated test DB
                r = client.get("/api/dashboard")
                assert r.status_code == 200
                data = r.json()
                assert data["summary"]["total_asset_cny"] > 0
                assert len(data["accounts"]) >= 5
                assert len(data["positions"]) >= 8

                # L2 Reconcile position
                a_acc_id = data["accounts"][0]["id"]
                r = client.post(
                    "/api/positions/reconcile",
                    json={
                        "account_id": a_acc_id,
                        "symbol": "600519",
                        "name": "贵州茅台",
                        "asset_class": "A_STOCK",
                        "market": "CN",
                        "currency": "CNY",
                        "quantity": 120,
                        "avg_cost": 1480.0,
                        "note": "单元测试校准",
                    },
                )
                assert r.status_code == 200
                assert r.json()["quantity"] == 120

                # L3 Record transaction
                r = client.post(
                    "/api/transactions",
                    json={
                        "account_id": a_acc_id,
                        "symbol": "510300",
                        "name": "沪深300ETF",
                        "asset_class": "ETF",
                        "market": "CN",
                        "currency": "CNY",
                        "tx_type": "BUY",
                        "quantity": 1000,
                        "price": 4.10,
                        "fee": 1.0,
                        "note": "测试买入",
                    },
                )
                assert r.status_code == 200

                # CSV import + duplicate dedup
                csv_body = "日期,代码,名称,方向,数量,价格,手续费,备注\n2026-12-01,518880,黄金ETF,买入,500,6.05,1.5,CSV测试\n"
                r1 = client.post(
                    f"/api/import/csv?account_id={a_acc_id}",
                    files={"file": ("test.csv", csv_body.encode("utf-8"), "text/csv")},
                )
                assert r1.status_code == 200
                assert r1.json()["imported"] == 1

                r2 = client.post(
                    f"/api/import/csv?account_id={a_acc_id}",
                    files={"file": ("test.csv", csv_body.encode("utf-8"), "text/csv")},
                )
                assert r2.status_code == 200
                assert r2.json()["skipped"] == 1

                # Discipline validation: stop_loss >= take_profit rejected with 400
                pos_id = data["positions"][0]["id"]
                r_bad = client.patch(
                    f"/api/positions/{pos_id}/discipline",
                    json={"stop_loss_price": 100.0, "take_profit_price": 90.0},
                )
                assert r_bad.status_code == 400
        finally:
            app.dependency_overrides.clear()
            test_engine.dispose()

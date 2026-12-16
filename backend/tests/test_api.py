from fastapi.testclient import TestClient
from app.main import app


def test_full_mvp_backend_flow():
    with TestClient(app) as client:
        # Health
        r = client.get("/api/health")
        assert r.status_code == 200

        # Dashboard auto-seeded with demo data
        r = client.get("/api/dashboard")
        assert r.status_code == 200
        data = r.json()
        assert data["summary"]["total_asset_cny"] > 0
        assert len(data["accounts"]) >= 5
        assert len(data["positions"]) >= 8
        assert len(data["nav_history"]) >= 60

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

        # Reset demo cleanly so DB stays pristine
        r = client.post("/api/demo/reset")
        assert r.status_code == 200

from datetime import date, datetime, timedelta
import math
from sqlalchemy.orm import Session

from ..models import Account, Asset, CashFlow, PendingSip, PortfolioSnapshot, Position, Transaction
from .quotes import ensure_default_fx


def seed_demo_data(db: Session) -> dict:
    if db.query(Account).count() > 0:
        return {"seeded": False, "message": "已有账户数据，跳过演示数据初始化"}

    ensure_default_fx(db)

    # 1. Create realistic multi-asset accounts covering all 4 user domains
    acc_a = Account(
        name="华泰证券 · A股主户",
        account_type="A_STOCK",
        platform="华泰证券",
        base_currency="CNY",
        tracking_mode="POSITION",
        cash_balance=24500.0,
        note="核心底仓 + ETF 网格",
    )
    acc_fund = Account(
        name="支付宝 · 场外基金",
        account_type="OTC_FUND",
        platform="蚂蚁财富",
        base_currency="CNY",
        tracking_mode="POSITION",
        cash_balance=5000.0,
        note="宽基与红利定投",
    )
    acc_us = Account(
        name="富途牛牛 · 港美股",
        account_type="HK_US",
        platform="富途",
        base_currency="USD",
        tracking_mode="LEDGER",
        cash_balance=1850.0,
        note="科技龙头长期持有",
    )
    acc_spot = Account(
        name="Binance · 加密现货",
        account_type="CRYPTO_SPOT",
        platform="Binance",
        base_currency="USDT",
        tracking_mode="POSITION",
        cash_balance=3200.0,
        note="BTC/ETH 现货囤币 + 理财生息",
    )
    acc_fut = Account(
        name="OKX · 合约与链上（快照）",
        account_type="CRYPTO_FUTURES",
        platform="OKX",
        base_currency="USDT",
        tracking_mode="SNAPSHOT",
        snapshot_value=4680.0,
        note="L1 粗放快照模式：每周盘点总权益即可",
    )
    db.add_all([acc_a, acc_fund, acc_us, acc_spot, acc_fut])
    db.flush()

    # 2. Assets
    assets_data = [
        Asset(symbol="600519", name="贵州茅台", asset_class="A_STOCK", market="CN", currency="CNY", last_price=1542.0, prev_close=1528.0, price_change_pct=0.92, tags="核心白马,消费"),
        Asset(symbol="510300", name="沪深300ETF", asset_class="ETF", market="CN", currency="CNY", last_price=4.18, prev_close=4.14, price_change_pct=0.97, tags="宽基,场内ETF"),
        Asset(symbol="518880", name="黄金ETF", asset_class="ETF", market="CN", currency="CNY", last_price=6.12, prev_close=6.08, price_change_pct=0.66, tags="避险,大宗"),
        Asset(symbol="110011", name="易方达中小盘混合", asset_class="OTC_FUND", market="CN", currency="CNY", last_price=4.682, prev_close=4.651, price_change_pct=0.67, is_estimated=True, tags="主动权益"),
        Asset(symbol="005827", name="易方达蓝筹精选混合", asset_class="OTC_FUND", market="CN", currency="CNY", last_price=1.892, prev_close=1.879, price_change_pct=0.69, is_estimated=True, tags="蓝筹定投"),
        Asset(symbol="NVDA", name="NVIDIA", asset_class="HK_US", market="US", currency="USD", last_price=142.5, prev_close=139.8, price_change_pct=1.93, tags="AI算力,美股"),
        Asset(symbol="00700", name="腾讯控股", asset_class="HK_US", market="HK", currency="HKD", last_price=426.4, prev_close=421.0, price_change_pct=1.28, tags="互联网,港股"),
        Asset(symbol="BTC", name="Bitcoin", asset_class="CRYPTO_SPOT", market="CRYPTO", currency="USDT", last_price=96420.0, prev_close=94800.0, price_change_pct=1.71, tags="数字黄金,囤币"),
        Asset(symbol="ETH", name="Ethereum", asset_class="CRYPTO_SPOT", market="CRYPTO", currency="USDT", last_price=3680.0, prev_close=3615.0, price_change_pct=1.80, tags="公链,质押"),
        Asset(symbol="SOL", name="Solana", asset_class="CRYPTO_SPOT", market="CRYPTO", currency="USDT", last_price=228.5, prev_close=233.2, price_change_pct=-2.02, tags="高弹性"),
    ]
    db.add_all(assets_data)
    db.flush()
    amap = {a.symbol: a for a in assets_data}

    # 3. Positions
    positions = [
        Position(account_id=acc_a.id, asset_id=amap["600519"].id, quantity=100, avg_cost=1460.0, diluted_cost=1432.0, realized_pnl=2800.0),
        Position(account_id=acc_a.id, asset_id=amap["510300"].id, quantity=18000, avg_cost=3.85, diluted_cost=3.79, realized_pnl=1080.0),
        Position(account_id=acc_a.id, asset_id=amap["518880"].id, quantity=10000, avg_cost=5.52, diluted_cost=5.52, realized_pnl=0.0),
        Position(account_id=acc_fund.id, asset_id=amap["110011"].id, quantity=8500, avg_cost=4.42, diluted_cost=4.42, realized_pnl=0.0),
        Position(account_id=acc_fund.id, asset_id=amap["005827"].id, quantity=24000, avg_cost=1.96, diluted_cost=1.96, realized_pnl=0.0),
        Position(account_id=acc_us.id, asset_id=amap["NVDA"].id, quantity=110, avg_cost=116.4, diluted_cost=116.4, realized_pnl=0.0),
        Position(account_id=acc_us.id, asset_id=amap["00700"].id, quantity=200, avg_cost=372.0, diluted_cost=368.5, realized_pnl=700.0),
        Position(account_id=acc_spot.id, asset_id=amap["BTC"].id, quantity=0.22, avg_cost=72500.0, diluted_cost=72500.0, realized_pnl=0.0),
        Position(account_id=acc_spot.id, asset_id=amap["ETH"].id, quantity=2.8, avg_cost=3120.0, diluted_cost=3050.0, realized_pnl=196.0),
        Position(account_id=acc_spot.id, asset_id=amap["SOL"].id, quantity=18.0, avg_cost=185.0, diluted_cost=185.0, realized_pnl=0.0),
    ]
    db.add_all(positions)

    # 4. Initial CashFlows (so total return & net deposit are meaningful)
    base_time = datetime.utcnow() - timedelta(days=90)
    db.add_all([
        CashFlow(account_id=acc_a.id, flow_type="DEPOSIT", amount=280000.0, currency="CNY", fx_rate_to_cny=1.0, flow_time=base_time, note="A股初始本金"),
        CashFlow(account_id=acc_fund.id, flow_type="DEPOSIT", amount=86000.0, currency="CNY", fx_rate_to_cny=1.0, flow_time=base_time + timedelta(days=2), note="场外基金定投本金"),
        CashFlow(account_id=acc_us.id, flow_type="DEPOSIT", amount=24000.0, currency="USD", fx_rate_to_cny=7.24, flow_time=base_time + timedelta(days=5), note="港美股入金"),
        CashFlow(account_id=acc_spot.id, flow_type="DEPOSIT", amount=28000.0, currency="USDT", fx_rate_to_cny=7.25, flow_time=base_time + timedelta(days=10), note="加密现货入金"),
        CashFlow(account_id=acc_fut.id, flow_type="DEPOSIT", amount=4000.0, currency="USDT", fx_rate_to_cny=7.25, flow_time=base_time + timedelta(days=15), note="合约初始保证金"),
    ])

    # 5. Sample recent transactions
    now = datetime.utcnow()
    db.add_all([
        Transaction(account_id=acc_a.id, asset_id=amap["510300"].id, tx_type="BUY", quantity=3000, price=4.05, amount=12150.0, fee=3.5, currency="CNY", fx_rate_to_cny=1.0, tx_time=now - timedelta(days=6), note="回调加仓一格"),
        Transaction(account_id=acc_us.id, asset_id=amap["NVDA"].id, tx_type="BUY", quantity=20, price=131.2, amount=2624.0, fee=2.0, currency="USD", fx_rate_to_cny=7.24, tx_time=now - timedelta(days=4), note="财报前分批建仓"),
        Transaction(account_id=acc_spot.id, asset_id=amap["ETH"].id, tx_type="STAKING", quantity=0.042, price=3680.0, amount=154.56, fee=0.0, currency="USDT", fx_rate_to_cny=7.25, tx_time=now - timedelta(days=2), note="Binance 质押生息"),
        Transaction(account_id=acc_fut.id, asset_id=None, tx_type="FUTURES_PNL", quantity=1, price=380.0, amount=380.0, fee=12.4, currency="USDT", fx_rate_to_cny=7.25, tx_time=now - timedelta(days=1), note="BTC 波段多单平仓"),
    ])

    # 6. Generate 60 days of smooth realistic NAV curve history for TWR chart
    today = date.today()
    net_dep = 771760.0
    prev_val = net_dep
    for i in range(60, 0, -1):
        d = today - timedelta(days=i)
        progress = (60 - i) / 60.0
        wave = 0.018 * math.sin(i * 0.35) + 0.012 * math.cos(i * 0.17)
        nav = 1.0 + 0.148 * progress + wave
        hs300 = 1.0 + 0.065 * progress + 0.014 * math.sin(i * 0.28 + 1.0)
        btc = 1.0 + 0.24 * progress + 0.038 * math.sin(i * 0.42 - 0.5)
        total_val = net_dep * nav
        daily_pnl = total_val - prev_val
        prev_val = total_val
        db.add(PortfolioSnapshot(
            snap_date=d,
            total_asset_cny=round(total_val, 2),
            net_deposit_cny=net_dep,
            total_pnl_cny=round(total_val - net_dep, 2),
            daily_pnl_cny=round(daily_pnl, 2),
            nav_unit=round(nav, 4),
            total_shares=net_dep,
            bench_hs300=round(hs300, 4),
            bench_btc=round(btc, 4),
        ))

    db.commit()
    return {"seeded": True, "message": "已初始化多资产演示账本"}


def clear_all_data(db: Session) -> dict:
    db.query(PendingSip).delete()
    db.query(Transaction).delete()
    db.query(CashFlow).delete()
    db.query(Position).delete()
    db.query(PortfolioSnapshot).delete()
    db.query(Account).delete()
    db.query(Asset).delete()
    db.commit()
    return {"cleared": True}

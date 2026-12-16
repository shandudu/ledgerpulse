from datetime import date, datetime
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship

from .database import Base


class Account(Base):
    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    # A_STOCK | HK_US | OTC_FUND | CRYPTO_SPOT | CRYPTO_FUTURES | ONCHAIN | CASH
    account_type = Column(String(32), nullable=False, default="A_STOCK")
    platform = Column(String(64), nullable=True)
    base_currency = Column(String(16), nullable=False, default="CNY")
    # SNAPSHOT (L1) | POSITION (L2) | LEDGER (L3)
    tracking_mode = Column(String(16), nullable=False, default="POSITION")
    # Cash balance inside the brokerage / exchange account (native currency)
    cash_balance = Column(Float, nullable=False, default=0.0)
    # Direct total value for SNAPSHOT mode (native currency)
    snapshot_value = Column(Float, nullable=False, default=0.0)
    include_in_total = Column(Boolean, nullable=False, default=True)
    is_archived = Column(Boolean, nullable=False, default=False)
    note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    positions = relationship("Position", back_populates="account", cascade="all, delete-orphan")
    transactions = relationship("Transaction", back_populates="account", cascade="all, delete-orphan")
    cash_flows = relationship("CashFlow", back_populates="account", cascade="all, delete-orphan")


class Asset(Base):
    __tablename__ = "assets"
    __table_args__ = (UniqueConstraint("symbol", "market", name="uq_asset_symbol_market"),)

    id = Column(Integer, primary_key=True, index=True)
    symbol = Column(String(32), nullable=False, index=True)
    name = Column(String(128), nullable=False)
    # A_STOCK | HK_US | ETF | OTC_FUND | CRYPTO_SPOT | CRYPTO_FUTURES | CASH
    asset_class = Column(String(32), nullable=False, default="A_STOCK")
    # CN | HK | US | CRYPTO
    market = Column(String(16), nullable=False, default="CN")
    currency = Column(String(16), nullable=False, default="CNY")
    last_price = Column(Float, nullable=False, default=0.0)
    prev_close = Column(Float, nullable=False, default=0.0)
    price_change_pct = Column(Float, nullable=False, default=0.0)
    is_estimated = Column(Boolean, nullable=False, default=False)
    price_updated_at = Column(DateTime, nullable=True)
    tags = Column(String(256), nullable=True)  # comma-separated tags
    annual_dividend = Column(Float, nullable=True)  # per-share annual cash dividend (native currency)


class Position(Base):
    __tablename__ = "positions"
    __table_args__ = (UniqueConstraint("account_id", "asset_id", name="uq_pos_account_asset"),)

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, index=True)
    asset_id = Column(Integer, ForeignKey("assets.id"), nullable=False, index=True)
    quantity = Column(Float, nullable=False, default=0.0)
    avg_cost = Column(Float, nullable=False, default=0.0)
    diluted_cost = Column(Float, nullable=False, default=0.0)
    realized_pnl = Column(Float, nullable=False, default=0.0)
    stop_loss_price = Column(Float, nullable=True)
    take_profit_price = Column(Float, nullable=True)
    thesis_note = Column(Text, nullable=True)
    updated_at = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    account = relationship("Account", back_populates="positions")
    asset = relationship("Asset")


class Transaction(Base):
    __tablename__ = "transactions"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, index=True)
    asset_id = Column(Integer, ForeignKey("assets.id"), nullable=True, index=True)
    # BUY | SELL | DIVIDEND | AIRDROP | STAKING | FUTURES_PNL | FEE | ADJUSTMENT
    tx_type = Column(String(24), nullable=False)
    quantity = Column(Float, nullable=False, default=0.0)
    price = Column(Float, nullable=False, default=0.0)
    amount = Column(Float, nullable=False, default=0.0)
    fee = Column(Float, nullable=False, default=0.0)
    currency = Column(String(16), nullable=False, default="CNY")
    fx_rate_to_cny = Column(Float, nullable=False, default=1.0)
    tx_time = Column(DateTime, default=datetime.utcnow, index=True)
    note = Column(Text, nullable=True)
    fingerprint = Column(String(64), nullable=True, unique=True, index=True)

    account = relationship("Account", back_populates="transactions")
    asset = relationship("Asset")


class CashFlow(Base):
    __tablename__ = "cash_flows"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, index=True)
    # DEPOSIT | WITHDRAW | TRANSFER_IN | TRANSFER_OUT
    flow_type = Column(String(24), nullable=False)
    amount = Column(Float, nullable=False)
    currency = Column(String(16), nullable=False, default="CNY")
    fx_rate_to_cny = Column(Float, nullable=False, default=1.0)
    flow_time = Column(DateTime, default=datetime.utcnow, index=True)
    note = Column(Text, nullable=True)

    account = relationship("Account", back_populates="cash_flows")


class PortfolioSnapshot(Base):
    __tablename__ = "portfolio_snapshots"

    id = Column(Integer, primary_key=True, index=True)
    snap_date = Column(Date, nullable=False, unique=True, index=True)
    total_asset_cny = Column(Float, nullable=False, default=0.0)
    net_deposit_cny = Column(Float, nullable=False, default=0.0)
    total_pnl_cny = Column(Float, nullable=False, default=0.0)
    daily_pnl_cny = Column(Float, nullable=False, default=0.0)
    nav_unit = Column(Float, nullable=False, default=1.0)
    total_shares = Column(Float, nullable=False, default=0.0)
    # Optional benchmark normalized values (base = 1.0)
    bench_hs300 = Column(Float, nullable=True)
    bench_btc = Column(Float, nullable=True)


class FxRate(Base):
    __tablename__ = "fx_rates"

    currency = Column(String(16), primary_key=True)
    rate_to_cny = Column(Float, nullable=False)
    updated_at = Column(DateTime, default=datetime.utcnow)


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String(64), primary_key=True)
    value = Column(String(256), nullable=False)


class PendingSip(Base):
    __tablename__ = "pending_sips"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    transaction_id = Column(Integer, ForeignKey("transactions.id", ondelete="SET NULL"), nullable=True)
    symbol = Column(String(32), nullable=False, index=True)
    name = Column(String(128), nullable=False)
    apply_date = Column(String(16), nullable=False, index=True)  # YYYY-MM-DD (effective NAV date)
    amount_cny = Column(Float, nullable=False)
    fee_rate = Column(Float, nullable=False, default=0.0012)  # 0.0 for C-class, ~0.0012-0.0015 for 1-zhe A-class
    estimated_qty = Column(Float, nullable=False)
    confirmed_qty = Column(Float, nullable=True)
    confirmed_nav = Column(Float, nullable=True)
    status = Column(String(24), nullable=False, default="PENDING", index=True)  # PENDING / CONFIRMED
    note = Column(Text, default="")
    created_at = Column(DateTime, default=datetime.utcnow)
    confirmed_at = Column(DateTime, nullable=True)

from datetime import date, datetime
from typing import Optional
from pydantic import BaseModel, Field


class AccountCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    account_type: str = "A_STOCK"
    platform: Optional[str] = None
    base_currency: str = "CNY"
    tracking_mode: str = "POSITION"  # SNAPSHOT | POSITION | LEDGER
    cash_balance: float = 0.0
    snapshot_value: float = 0.0
    include_in_total: bool = True
    is_archived: bool = False
    note: Optional[str] = None


class AccountUpdate(BaseModel):
    name: Optional[str] = None
    account_type: Optional[str] = None
    platform: Optional[str] = None
    base_currency: Optional[str] = None
    tracking_mode: Optional[str] = None
    cash_balance: Optional[float] = None
    snapshot_value: Optional[float] = None
    include_in_total: Optional[bool] = None
    is_archived: Optional[bool] = None
    note: Optional[str] = None


class SnapshotCheckinItem(BaseModel):
    account_id: int
    total_value_native: float
    note: Optional[str] = None


class SnapshotCheckinRequest(BaseModel):
    items: list[SnapshotCheckinItem]


class PositionUpsert(BaseModel):
    account_id: int
    symbol: str
    name: Optional[str] = None
    asset_class: str = "A_STOCK"
    market: str = "CN"
    currency: str = "CNY"
    quantity: float
    avg_cost: float
    last_price: Optional[float] = None
    tags: Optional[str] = None
    note: Optional[str] = None


class PositionDisciplineUpdate(BaseModel):
    stop_loss_price: Optional[float] = None
    take_profit_price: Optional[float] = None
    thesis_note: Optional[str] = None
    annual_dividend: Optional[float] = None


class TransactionCreate(BaseModel):
    account_id: int
    symbol: Optional[str] = None
    name: Optional[str] = None
    asset_class: str = "A_STOCK"
    market: str = "CN"
    currency: str = "CNY"
    tx_type: str  # BUY | SELL | DIVIDEND | AIRDROP | STAKING | FUTURES_PNL | FEE | ADJUSTMENT
    quantity: float = 0.0
    price: float = 0.0
    amount: Optional[float] = None
    fee: float = 0.0
    tx_time: Optional[datetime] = None
    note: Optional[str] = None
    update_cash: bool = False


class CashFlowCreate(BaseModel):
    account_id: int
    flow_type: str  # DEPOSIT | WITHDRAW | TRANSFER_IN | TRANSFER_OUT
    amount: float
    currency: Optional[str] = None
    flow_time: Optional[datetime] = None
    note: Optional[str] = None


class InternalTransferCreate(BaseModel):
    from_account_id: int
    to_account_id: int
    amount: float
    currency: Optional[str] = None
    transfer_time: Optional[datetime] = None
    note: Optional[str] = None


class SettingUpdate(BaseModel):
    display_currency: Optional[str] = None  # CNY | USD | BTC
    color_scheme: Optional[str] = None  # CN_RED_UP | INTL_GREEN_UP
    cost_method: Optional[str] = None  # DILUTED | MOVING_AVG
    privacy_mode: Optional[bool] = None
    theme: Optional[str] = None  # light | dark

from pathlib import Path
from pydantic_settings import BaseSettings

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)


class Settings(BaseSettings):
    app_name: str = "LedgerPulse API"
    # Default SQLite (zero-install). Switch to MySQL anytime:
    # DATABASE_URL="mysql+pymysql://user:pass@localhost:3306/ledgerpulse"
    database_url: str = f"sqlite:///{(DATA_DIR / 'ledgerpulse.db').as_posix()}"
    cors_origins: list[str] = ["*"]

    class Config:
        env_file = ".env"
        extra = "ignore"


settings = Settings()

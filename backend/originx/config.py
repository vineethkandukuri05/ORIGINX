from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./originx.db"
    fernet_key: str
    google_client_id: str
    google_client_secret: str
    backend_url: str = "http://localhost:8000"
    extension_origin: str = ""
    anthropic_api_key: str = ""
    anthropic_model: str = "claude-haiku-5-5"
    run_scanner: bool = True


@lru_cache
def get_settings() -> Settings:
    return Settings()

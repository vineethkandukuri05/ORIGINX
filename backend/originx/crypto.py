from cryptography.fernet import Fernet

from .config import get_settings


def _f() -> Fernet:
    return Fernet(get_settings().fernet_key.encode())


def encrypt(plain: str) -> str:
    return _f().encrypt(plain.encode()).decode()


def decrypt(token: str) -> str:
    return _f().decrypt(token.encode()).decode()

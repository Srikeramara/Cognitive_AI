"""Password hashing (Argon2id) and JWT access tokens."""

from __future__ import annotations

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from pathwise.core.config import Settings
from pathwise.core.errors import AuthenticationError

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        return False


def password_needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


@dataclass(frozen=True, slots=True)
class TokenClaims:
    user_id: uuid.UUID
    institution_id: uuid.UUID
    role: str
    expires_at: datetime
    session_id: uuid.UUID | None = None


def create_access_token(
    settings: Settings,
    *,
    user_id: uuid.UUID,
    institution_id: uuid.UUID,
    role: str,
    session_id: uuid.UUID | None = None,
    not_after: datetime | None = None,
) -> tuple[str, datetime]:
    """Short-lived access token. It never outlives its session (``not_after``)."""
    now = datetime.now(UTC)
    expires_at = now + timedelta(minutes=settings.access_token_ttl_minutes)
    if not_after is not None:
        expires_at = min(expires_at, not_after)
    payload = {
        "sub": str(user_id),
        "inst": str(institution_id),
        "role": role,
        **({"sid": str(session_id)} if session_id else {}),
        "iat": int(now.timestamp()),
        "exp": int(expires_at.timestamp()),
        "jti": uuid.uuid4().hex,
        "iss": "pathwise",
    }
    token = jwt.encode(payload, settings.jwt_secret.get_secret_value(), algorithm=settings.jwt_algorithm)
    return token, expires_at


def decode_access_token(settings: Settings, token: str) -> TokenClaims:
    try:
        payload = jwt.decode(
            token,
            settings.jwt_secret.get_secret_value(),
            algorithms=[settings.jwt_algorithm],
            issuer="pathwise",
            options={"require": ["sub", "inst", "role", "exp"]},
        )
        return TokenClaims(
            user_id=uuid.UUID(payload["sub"]),
            institution_id=uuid.UUID(payload["inst"]),
            role=str(payload["role"]),
            expires_at=datetime.fromtimestamp(payload["exp"], tz=UTC),
            session_id=uuid.UUID(payload["sid"]) if payload.get("sid") else None,
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthenticationError("Your session has expired. Please sign in again.") from exc
    except (jwt.InvalidTokenError, ValueError, KeyError) as exc:
        raise AuthenticationError("Invalid access token.") from exc


def new_refresh_token() -> str:
    """256 bits of randomness, URL-safe. Only its hash is stored."""
    return secrets.token_urlsafe(32)


def hash_refresh_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()

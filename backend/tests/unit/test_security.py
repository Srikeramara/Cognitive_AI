import uuid

import pytest

from pathwise.core.config import Settings
from pathwise.core.errors import AuthenticationError
from pathwise.core.security import create_access_token, decode_access_token, hash_password, verify_password


def test_password_hash_roundtrip() -> None:
    h = hash_password("s3cret-passphrase")
    assert h.startswith("$argon2id$")
    assert verify_password(h, "s3cret-passphrase")
    assert not verify_password(h, "wrong")
    assert not verify_password("not-a-hash", "anything")


def test_token_roundtrip_and_expiry(settings: Settings) -> None:
    user, inst = uuid.uuid4(), uuid.uuid4()
    token, _ = create_access_token(settings, user_id=user, institution_id=inst, role="faculty")
    claims = decode_access_token(settings, token)
    assert (claims.user_id, claims.institution_id, claims.role) == (user, inst, "faculty")

    expired = settings.model_copy(update={"access_token_ttl_minutes": -1})
    old, _ = create_access_token(expired, user_id=user, institution_id=inst, role="faculty")
    with pytest.raises(AuthenticationError, match="expired"):
        decode_access_token(settings, old)


def test_tampered_token_is_rejected(settings: Settings) -> None:
    token, _ = create_access_token(
        settings, user_id=uuid.uuid4(), institution_id=uuid.uuid4(), role="student"
    )
    with pytest.raises(AuthenticationError):
        decode_access_token(settings, token[:-2] + ("A" if token[-1] != "A" else "B") + token[-1])

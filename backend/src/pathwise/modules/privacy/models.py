"""Consent under India's Digital Personal Data Protection (DPDP) Act, 2023.

The institution is the Data Fiduciary; the student is the Data Principal. Consent is
purpose-specific, tied to a versioned notice, and can be withdrawn.
"""

from __future__ import annotations

import enum
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from pathwise.db.base import Base, TimestampMixin, UUIDPrimaryKeyMixin, str_enum


class ConsentPurpose(enum.StrEnum):
    ASSESSMENT_INTERACTION_CAPTURE = "assessment_interaction_capture"
    CONFIDENCE_RATING = "confidence_rating"


class PrivacyNotice(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "privacy_notices"
    __table_args__ = (UniqueConstraint("institution_id", "purpose", "version"),)

    institution_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("institutions.id", ondelete="CASCADE"), index=True
    )
    purpose: Mapped[ConsentPurpose] = mapped_column(str_enum(ConsentPurpose, "consent_purpose"))
    version: Mapped[str] = mapped_column(String(16))
    language: Mapped[str] = mapped_column(String(8), default="en-IN")
    body: Mapped[str] = mapped_column(Text)
    effective_from: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ConsentRecord(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "consent_records"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    notice_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("privacy_notices.id", ondelete="RESTRICT"))
    purpose: Mapped[ConsentPurpose] = mapped_column(str_enum(ConsentPurpose, "consent_purpose"), index=True)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    withdrawn_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ip_address: Mapped[str | None] = mapped_column(String(45))
    user_agent: Mapped[str | None] = mapped_column(String(255))

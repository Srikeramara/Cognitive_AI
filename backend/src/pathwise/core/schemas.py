"""Base Pydantic models for API contracts."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict


class ApiModel(BaseModel):
    """Response/request base: reads ORM attributes, forbids unknown request fields."""

    model_config = ConfigDict(from_attributes=True, extra="forbid", str_strip_whitespace=True)


class Message(ApiModel):
    message: str

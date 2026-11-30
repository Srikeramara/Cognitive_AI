"""Aggregates all module routers under ``/api/v1``."""

from fastapi import APIRouter

from pathwise.modules.academics.router import router as academics_router
from pathwise.modules.admin.router import router as admin_router
from pathwise.modules.analytics.router import router as analytics_router
from pathwise.modules.assessments.router import router as assessments_router
from pathwise.modules.attainment.router import router as attainment_router
from pathwise.modules.attempts.router import router as attempts_router
from pathwise.modules.audit.router import router as audit_router
from pathwise.modules.identity.router import auth_router, users_router
from pathwise.modules.privacy.router import router as privacy_router
from pathwise.modules.question_bank.router import router as question_bank_router

api_router = APIRouter()
for r in (
    auth_router,
    users_router,
    academics_router,
    question_bank_router,
    assessments_router,
    attempts_router,
    attainment_router,
    analytics_router,
    privacy_router,
    audit_router,
    admin_router,
):
    api_router.include_router(r)

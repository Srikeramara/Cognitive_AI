"""Import every model module so ``Base.metadata`` is complete (used by Alembic and tests)."""

from pathwise.db.base import Base
from pathwise.modules.academics import models as academics_models
from pathwise.modules.analytics import models as analytics_models
from pathwise.modules.assessments import models as assessments_models
from pathwise.modules.attainment import models as attainment_models
from pathwise.modules.attempts import models as attempts_models
from pathwise.modules.audit import models as audit_models
from pathwise.modules.identity import models as identity_models
from pathwise.modules.privacy import models as privacy_models
from pathwise.modules.question_bank import models as question_bank_models

__all__ = [
    "Base",
    "academics_models",
    "analytics_models",
    "assessments_models",
    "attainment_models",
    "attempts_models",
    "audit_models",
    "identity_models",
    "privacy_models",
    "question_bank_models",
]

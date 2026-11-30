"""Onboard a new institution with its first administrator (run once per institute).

    python -m pathwise.cli.bootstrap --code AIT --name "Aranya Institute of Technology" \
        --admin-email admin@example.edu --admin-name "Prof. R. Venkatesh"

The admin password is read interactively (never passed on the command line, so it stays out of shell history).
"""

from __future__ import annotations

import argparse
import asyncio
import getpass

from sqlalchemy import func, select

from pathwise.core.config import get_settings
from pathwise.core.security import hash_password
from pathwise.db.session import build_engine, build_session_factory
from pathwise.modules.identity.models import Institution, User, UserRole
from pathwise.modules.privacy.models import ConsentPurpose, PrivacyNotice

DEFAULT_NOTICE = (
    "During online assessments Pathwise records the time you spend on each question, how you move between "
    "questions, and when you change an answer. This is used only to give you and your faculty feedback. It "
    "never changes your marks. Pathwise does not use your webcam, microphone or screen. You may withdraw "
    "consent at any time and still take assessments."
)


async def bootstrap(args: argparse.Namespace, password: str) -> None:
    settings = get_settings()
    engine = build_engine(settings)
    factory = build_session_factory(engine)
    async with factory() as session:
        if await session.scalar(
            select(Institution.id).where(func.lower(Institution.code) == args.code.lower())
        ):
            raise SystemExit(f"Institution {args.code} already exists.")
        inst = Institution(
            name=args.name,
            code=args.code.upper(),
            city=args.city,
            state=args.state,
            timezone="Asia/Kolkata",
            grievance_officer_email=args.grievance_email,
        )
        session.add(inst)
        await session.flush()
        session.add(
            User(
                institution_id=inst.id,
                email=args.admin_email.lower(),
                full_name=args.admin_name,
                role=UserRole.ADMIN,
                password_hash=hash_password(password),
            )
        )
        session.add(
            PrivacyNotice(
                institution_id=inst.id,
                purpose=ConsentPurpose.ASSESSMENT_INTERACTION_CAPTURE,
                version="1.0",
                body=DEFAULT_NOTICE,
            )
        )
        await session.commit()
    await engine.dispose()
    print(f"Created {args.name} ({args.code.upper()}) with administrator {args.admin_email}.")


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--code", required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--admin-email", required=True)
    parser.add_argument("--admin-name", required=True)
    parser.add_argument("--city")
    parser.add_argument("--state")
    parser.add_argument("--grievance-email", help="Grievance Officer contact under the DPDP Act, 2023")
    args = parser.parse_args()
    password = getpass.getpass("Administrator password (min 10 characters): ")
    if len(password) < 10 or password != getpass.getpass("Repeat password: "):
        raise SystemExit("Passwords must match and be at least 10 characters.")
    asyncio.run(bootstrap(args, password))


if __name__ == "__main__":
    main()

"""Invalidate a browser fixture's access JWT without revoking its refresh session."""

import os
import sys
from uuid import UUID
from sqlalchemy import create_engine, text

if os.environ.get("APP_ENV") != "test" or not os.environ.get("MIGRATION_DATABASE_URL", "").endswith("/telite_test"):
    raise RuntimeError("Access invalidation requires the disposable telite_test database")
tenant, user = map(UUID, sys.argv[1:])
engine = create_engine(os.environ["MIGRATION_DATABASE_URL"])
with engine.begin() as db:
    result = db.execute(
        text("UPDATE app.users SET token_version=token_version+1 WHERE tenant_id=:tid AND id=:uid"),
        {"tid": tenant, "uid": user},
    )
    assert result.rowcount == 1
engine.dispose()

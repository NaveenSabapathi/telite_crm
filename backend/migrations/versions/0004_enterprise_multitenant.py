"""Enterprise workforce configuration and tenant-scoped evidence."""

from pathlib import Path
from alembic import op

revision = "0004_enterprise_multitenant"
down_revision = "0003_phase3_operations"


def upgrade():
    source = Path(__file__).resolve().parents[1] / "sql" / "0004_enterprise_multitenant.sql"
    op.get_bind().connection.driver_connection.execute(source.read_text())


def downgrade():
    raise RuntimeError("Evidence-preserving forward migration required")

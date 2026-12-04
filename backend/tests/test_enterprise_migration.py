"""Verify additive upgrade over populated 0003 without touching the test application's database."""

import os
from uuid import uuid4
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url


def test_populated_0003_upgrade_preserves_identity_and_default_policies(system, monkeypatch):
    owner_url = make_url(os.environ["MIGRATION_DATABASE_URL"])
    name = "telite_upgrade_" + uuid4().hex
    with system["owner"].connect().execution_options(isolation_level="AUTOCOMMIT") as db:
        db.execute(text(f"CREATE DATABASE {name}"))
    isolated = create_engine(owner_url.set(database=name))
    try:
        monkeypatch.setenv("MIGRATION_DATABASE_URL", owner_url.set(database=name).render_as_string(hide_password=False))
        command.upgrade(Config("alembic.ini"), "0003_phase3_operations")
        tid, bid, sid, uid = uuid4(), uuid4(), uuid4(), uuid4()
        with isolated.begin() as db:
            db.execute(
                text("""INSERT INTO control.tenants(id,name,slug,status,max_active_employees,storage_quota_bytes,valid_until)
                VALUES(:tid,'Existing Company','existing-company','ACTIVE',10,10485760,now()+interval '1 year')"""),
                {"tid": tid},
            )
            db.execute(text("SELECT set_config('app.tenant_id',:tid,true)"), {"tid": str(tid)})
            db.execute(
                text("""INSERT INTO app.branches(tenant_id,id,name,address,lat,lng,radius_m,timezone)
                VALUES(:tid,:id,'Main','Office',11.3,77.7,150,'Asia/Kolkata')"""),
                {"tid": tid, "id": bid},
            )
            db.execute(
                text("""INSERT INTO app.shifts(tenant_id,id,name,start_local,end_local,end_day_offset,grace_minutes,weekdays)
                VALUES(:tid,:id,'Day','09:30','18:30',0,10,ARRAY[1,2,3,4,5]::smallint[])"""),
                {"tid": tid, "id": sid},
            )
            db.execute(
                text("""INSERT INTO app.users(tenant_id,id,email,display_name,password_hash,role,work_mode,branch_id,shift_id,token_version)
                VALUES(:tid,:id,'existing@example.com','Existing Admin','existing-password-hash','COMPANY_ADMIN','OFFICE',:bid,:sid,7)"""),
                {"tid": tid, "id": uid, "bid": bid, "sid": sid},
            )
        command.upgrade(Config("alembic.ini"), "head")
        with isolated.connect() as db:
            row = (
                db.execute(
                    text("""SELECT u.id,u.password_hash,u.token_version,u.require_attendance_photo,l.level_rank
                FROM app.users u JOIN app.hierarchy_levels l ON l.tenant_id=u.tenant_id AND l.id=u.hierarchy_level_id WHERE u.tenant_id=:tid"""),
                    {"tid": tid},
                )
                .mappings()
                .one()
            )
            assert row["id"] == uid and row["token_version"] == 7 and row["password_hash"] == "existing-password-hash"
            assert row["level_rank"] == 1 and not row["require_attendance_photo"]
            assert (
                db.execute(
                    text("SELECT count(*) FROM app.hierarchy_levels WHERE tenant_id=:tid"), {"tid": tid}
                ).scalar_one()
                == 5
            )
            assert (
                db.execute(
                    text("SELECT overduty_approval_window_days FROM app.enterprise_settings WHERE tenant_id=:tid"),
                    {"tid": tid},
                ).scalar_one()
                == 3
            )
        command.upgrade(Config("alembic.ini"), "head")
    finally:
        isolated.dispose()
        with system["owner"].connect().execution_options(isolation_level="AUTOCOMMIT") as db:
            db.execute(text(f"DROP DATABASE {name} WITH (FORCE)"))

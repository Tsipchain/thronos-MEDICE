from sqlalchemy import create_engine, text


def test_production_app_mounts_patient_and_hospital_auth_routes():
    import main

    routes = main.app.openapi()["paths"]
    assert "/register" in routes
    assert "/login" in routes
    assert "/hospital/staff/login" in routes


def test_sqlite_migration_adds_department_and_push_schema(tmp_path, monkeypatch):
    import main
    from models import Base

    engine = create_engine(f"sqlite:///{tmp_path / 'medice-migration.db'}")
    Base.metadata.create_all(engine)
    with engine.begin() as conn:
        conn.execute(text("DROP INDEX IF EXISTS ix_hospital_staff_ward"))
        conn.execute(text("DROP INDEX IF EXISTS ix_hospital_shifts_ward"))
        conn.execute(text("ALTER TABLE hospital_staff DROP COLUMN ward"))
        conn.execute(text("ALTER TABLE hospital_staff DROP COLUMN is_department_supervisor"))
        conn.execute(text("ALTER TABLE hospital_shifts DROP COLUMN ward"))
        conn.execute(text("ALTER TABLE hospital_alert_deliveries DROP COLUMN provider"))
    monkeypatch.setattr(main, "DB_URL", "sqlite:///synthetic-migration.db")
    monkeypatch.setattr(main, "engine", engine)

    main._run_sqlite_startup_migrations()

    with engine.begin() as conn:
        staff_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(hospital_staff)"))}
        shift_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(hospital_shifts)"))}
        delivery_columns = {row[1] for row in conn.execute(text("PRAGMA table_info(hospital_alert_deliveries)"))}
    assert {"ward", "is_department_supervisor"} <= staff_columns
    assert "ward" in shift_columns
    assert "provider" in delivery_columns

    with engine.begin() as conn:
        push_table = conn.execute(text(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='hospital_push_subscriptions'"
        )).first()
    assert push_table is not None
    engine.dispose()

from __future__ import annotations

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import auth
from hospital_api import router as hospital_router
from models import Base
from patient_api import router as patient_router


@pytest.fixture
def api():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    sessions = sessionmaker(bind=engine, expire_on_commit=False)

    def test_db():
        db = sessions()
        try:
            yield db
        finally:
            db.close()

    app = FastAPI()
    app.include_router(patient_router)
    app.include_router(hospital_router)
    app.dependency_overrides[auth.get_db] = test_db

    with TestClient(app) as client:
        yield client, sessions

    engine.dispose()

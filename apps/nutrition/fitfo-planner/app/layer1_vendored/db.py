"""Read-only session factory for Layer1's ingredient DB.

Separate engine/Base from app/db.py on purpose: this points at Culin's
ingredient database (LAYER1_DATABASE_URL), not fitfo-planner's own job/memo
database (DATABASE_URL). Never call .commit()/.add()/.delete() through this
session — the DB credential is expected to be read-only at the grant level
too (see README "Layer1 read-only DB user").
"""

from contextlib import contextmanager
from typing import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from app.config import LAYER1_DATABASE_URL

Base = declarative_base()

_engine = None
_SessionLocal = None


def _get_engine():
    global _engine, _SessionLocal
    if _engine is None:
        if not LAYER1_DATABASE_URL:
            raise RuntimeError("LAYER1_DATABASE_URL is not configured")
        _engine = create_engine(LAYER1_DATABASE_URL, pool_size=10, max_overflow=20, pool_pre_ping=True)
        _SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_engine)
    return _engine


@contextmanager
def get_session() -> Generator[Session, None, None]:
    _get_engine()
    session = _SessionLocal()
    try:
        yield session
    finally:
        session.close()

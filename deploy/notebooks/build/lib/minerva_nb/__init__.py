"""Minerva data for marimo notebooks.

    import minerva_nb
    df = mo.sql("SELECT * FROM tension_records LIMIT 100", engine=minerva_nb.engine)
    df = minerva_nb.query("SELECT * FROM reeds WHERE status = :s", s="in_stock")

The connection uses a Postgres role that can only SELECT from an allow-list of tables
(deploy/notebooks/db-role.sql), with a statement timeout. Writes fail at the database.
"""

from __future__ import annotations

import os

import pandas as pd
import sqlalchemy as sa

__all__ = ["engine", "query", "tables"]


def _make_engine() -> sa.Engine:
    url = os.environ.get("MINERVA_NB_DATABASE_URL")
    if not url:
        raise RuntimeError("MINERVA_NB_DATABASE_URL is not set; notebooks run only under the minerva-nb services.")
    return sa.create_engine(
        url,
        pool_size=2,
        max_overflow=2,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={"application_name": "minerva-notebook"},
    )


engine: sa.Engine = _make_engine()


def query(sql: str, **params) -> pd.DataFrame:
    """Runs a read-only query with bound :params and returns a DataFrame."""
    with engine.connect() as conn:
        return pd.read_sql_query(sa.text(sql), conn, params=params)


def tables() -> list[str]:
    """The tables this notebook may read."""
    return list(
        query(
            "SELECT table_name FROM information_schema.table_privileges "
            "WHERE grantee = current_user AND privilege_type = 'SELECT' ORDER BY table_name"
        )["table_name"]
    )

#!/usr/bin/env python3
"""Run Supabase migrations 001-003 against the hub project via direct Postgres.

Reads connection values from apps/web/.env.local (SUPABASE_PROJECT_REF,
SUPABASE_DB_PASSWORD). No secrets are stored in this script.
Usage: /tmp/pgvenv/bin/python scripts/run_migrations.py
"""
import os
import sys
from pathlib import Path

import psycopg2

ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / "apps" / "web" / ".env.local"
MIGRATIONS = ["001_init.sql", "002_agent_configuration.sql", "003_agent_configuration_sync.sql"]


def load_env(path):
    env = {}
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip()
    return env


def main():
    env = load_env(ENV_FILE)
    ref = env["SUPABASE_PROJECT_REF"]
    conn = psycopg2.connect(
        host=f"db.{ref}.supabase.co",
        port=5432,
        dbname="postgres",
        user="postgres",
        password=env["SUPABASE_DB_PASSWORD"],
        sslmode="require",
        connect_timeout=30,
    )
    conn.autocommit = True
    try:
        for name in MIGRATIONS:
            sql = (ROOT / "supabase" / "migrations" / name).read_text()
            with conn.cursor() as cur:
                cur.execute(sql)
            print(f"OK {name}")
        with conn.cursor() as cur:
            cur.execute(
                "select table_name from information_schema.tables "
                "where table_schema='public' order by table_name"
            )
            print("public tables:", [r[0] for r in cur.fetchall()])
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main())

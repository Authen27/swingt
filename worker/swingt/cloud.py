"""Supabase access for the worker over the REST API (PostgREST) with the service-role key.

The service key bypasses RLS, so it lives only in GitHub Actions secrets / an uncommitted local .env.
Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
"""
from __future__ import annotations

import contextlib
import datetime as dt
import json
import math
import os
import traceback

import httpx

PAGE = 1000


def _clean(v):
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    if isinstance(v, (dt.date, dt.datetime)):
        return v.isoformat()
    if hasattr(v, "item"):  # numpy scalar
        return _clean(v.item())
    return v


def clean_rows(rows: list[dict]) -> list[dict]:
    return [{k: _clean(v) for k, v in r.items()} for r in rows]


class CloudDB:
    def __init__(self, url: str | None = None, key: str | None = None, timeout: float = 60):
        url = url or os.environ.get("SUPABASE_URL", "")
        key = key or os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
        if not url or not key:
            raise RuntimeError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set")
        self.base = url.rstrip("/") + "/rest/v1"
        self.http = httpx.Client(timeout=timeout, headers={
            "apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"})

    # ---------------------------------------------------------------- primitives
    def select(self, table: str, params: dict | None = None) -> list[dict]:
        out, start = [], 0
        while True:
            r = self.http.get(f"{self.base}/{table}", params=params or {},
                              headers={"Range-Unit": "items", "Range": f"{start}-{start + PAGE - 1}"})
            r.raise_for_status()
            chunk = r.json()
            out += chunk
            if len(chunk) < PAGE:
                return out
            start += PAGE

    def upsert(self, table: str, rows: list[dict], on_conflict: str, chunk: int = 1000) -> int:
        rows = clean_rows(rows)
        for i in range(0, len(rows), chunk):
            r = self.http.post(f"{self.base}/{table}", params={"on_conflict": on_conflict},
                               content=json.dumps(rows[i:i + chunk]),
                               headers={"Prefer": "resolution=merge-duplicates,return=minimal"})
            r.raise_for_status()
        return len(rows)

    def insert(self, table: str, rows: list[dict], returning: bool = False) -> list[dict]:
        r = self.http.post(f"{self.base}/{table}", content=json.dumps(clean_rows(rows)),
                           headers={"Prefer": "return=representation" if returning else "return=minimal"})
        r.raise_for_status()
        return r.json() if returning else []

    def update(self, table: str, match: dict, values: dict) -> None:
        params = {k: f"eq.{v}" for k, v in match.items()}
        r = self.http.patch(f"{self.base}/{table}", params=params,
                            content=json.dumps(clean_rows([values])[0]),
                            headers={"Prefer": "return=minimal"})
        r.raise_for_status()

    def delete(self, table: str, params: dict) -> None:
        """Delete the rows that match PostgREST filters, e.g. {"d": "lt.2026-01-01"}. A filter is required."""
        if not params:
            raise ValueError("delete needs a filter")
        r = self.http.delete(f"{self.base}/{table}", params=params, headers={"Prefer": "return=minimal"})
        r.raise_for_status()

    def rpc(self, fn: str, args: dict | None = None):
        r = self.http.post(f"{self.base}/rpc/{fn}", content=json.dumps(args or {}))
        r.raise_for_status()
        return r.json() if r.content else None

    # ---------------------------------------------------------------- job bookkeeping
    @contextlib.contextmanager
    def job_run(self, job: str):
        row = self.insert("job_runs", [{"job": job}], returning=True)[0]
        detail: dict = {}
        try:
            yield detail
            status = "partial" if detail.get("partial") else "ok"
            self.update("job_runs", {"id": row["id"]},
                        {"status": status, "finished_at": dt.datetime.now(dt.timezone.utc), "detail": detail})
        except Exception as e:
            self.update("job_runs", {"id": row["id"]},
                        {"status": "failed", "finished_at": dt.datetime.now(dt.timezone.utc),
                         "detail": detail, "error": f"{e}\n{traceback.format_exc()[-1500:]}"})
            raise

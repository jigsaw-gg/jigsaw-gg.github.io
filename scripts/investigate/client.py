"""OpenObserve HTTP search and session/server span fetches."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Iterator, Sequence

from .config import (
    OoConfig,
    SESSION_ID_SQL,
    TAB_ID_SQL,
    session_id_where,
    sql_escape,
)

def oo_request(cfg: OoConfig, path: str, body: dict[str, Any] | None = None) -> Any:
    url = f"{cfg.base_url}{path}"
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="GET" if body is None else "POST",
        headers={
            "Authorization": cfg.auth_header,
            "Content-Type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="replace")
        raise SystemExit(f"OpenObserve HTTP {e.code}: {detail[:800]}") from e


def stream_time_bounds(cfg: OoConfig) -> tuple[int, int]:
    data = oo_request(
        cfg, f"/streams/{cfg.stream}/schema?type=traces"
    )
    stats = data.get("stats") or {}
    t0 = int(stats.get("doc_time_min") or 0)
    t1 = int(stats.get("doc_time_max") or 0)
    if t0 <= 0 or t1 <= 0:
        raise SystemExit("Could not read trace stream doc_time_min/max")
    # Ingest can lag; widen end bound for searches.
    return t0, t1 + int(3.6e9)


def search_sql(
    cfg: OoConfig,
    sql: str,
    *,
    start_time: int,
    end_time: int,
    page_size: int = 500,
    max_rows: int | None = None,
) -> Iterator[dict[str, Any]]:
    fetched = 0
    offset = 0
    while True:
        body = {
            "query": {
                "sql": sql,
                "start_time": start_time,
                "end_time": end_time,
                "from": offset,
                "size": page_size,
            }
        }
        data = oo_request(cfg, f"/_search?type=traces", body)
        hits: list[dict[str, Any]] = data.get("hits") or []
        if not hits:
            break
        for row in hits:
            yield row
            fetched += 1
            if max_rows is not None and fetched >= max_rows:
                return
        offset += len(hits)
        # OpenObserve often reports total=size on the first page; keep paging while full.
        if len(hits) < page_size:
            break

def fetch_server_rows(
    cfg: OoConfig,
    session_id: str,
    *,
    start_time: int,
    end_time: int,
    operations: Sequence[str] | None = None,
    max_rows: int | None = 100_000,
) -> list[dict[str, Any]]:
    where = [
        "service_name = 'jigsaw_gg_server'",
        session_id_where(session_id),
    ]
    if operations:
        ops = ", ".join(f"'{o}'" for o in operations)
        where.append(f"operation_name IN ({ops})")
    sql = (
        "SELECT * FROM \"default\" WHERE "
        + " AND ".join(where)
        + " ORDER BY _timestamp ASC"
    )
    return list(
        search_sql(cfg, sql, start_time=start_time, end_time=end_time, max_rows=max_rows)
    )


def fetch_session_rows(
    cfg: OoConfig,
    session_id: str,
    *,
    start_time: int,
    end_time: int,
    operations: Sequence[str] | None = None,
    tab_id: str | None = None,
    max_rows: int | None = 50_000,
) -> list[dict[str, Any]]:
    sid = sql_escape(session_id)
    where = [f"{SESSION_ID_SQL} = '{sid}'"]
    if tab_id:
        where.append(f"{TAB_ID_SQL} = '{tab_id}'")
    if operations:
        ops = ", ".join(f"'{o}'" for o in operations)
        where.append(f"operation_name IN ({ops})")
    sql = (
        "SELECT * FROM \"default\" WHERE "
        + " AND ".join(where)
        + " ORDER BY _timestamp ASC"
    )
    return list(
        search_sql(cfg, sql, start_time=start_time, end_time=end_time, max_rows=max_rows)
    )

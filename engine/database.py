"""Shared cache selection for FastAPI and the standard-library stdio server."""

import os
from pathlib import Path

from engine.ingest import default_cache_path
from engine.synthetic import build_synthetic_db


def resolve_db_path() -> str:
    if os.environ.get("COUNTERCALL_MODE", "auto").lower() != "synthetic":
        real_path = default_cache_path()
        if real_path.exists():
            return str(real_path)

    demo = Path(__file__).resolve().parent.parent / ".cache" / "synthetic_demo_v15.sqlite"
    if not demo.exists():
        build_synthetic_db(demo)
    return str(demo)

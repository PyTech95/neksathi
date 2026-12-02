"""No name is used in the backend without being defined or imported. (A missing
import only fails when that line runs, for example when a customer connects
Google Drive, so it is checked here for every file at once.)"""
import io
from pathlib import Path

import pytest


def test_backend_has_no_undefined_names():
    api = pytest.importorskip("pyflakes.api")
    reporter_mod = pytest.importorskip("pyflakes.reporter")
    out, err = io.StringIO(), io.StringIO()
    api.checkRecursive([str(Path(__file__).resolve().parents[1] / "app")], reporter_mod.Reporter(out, err))
    bad = [line for line in out.getvalue().splitlines() if "undefined name" in line]
    assert bad == []

from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx

from app.ai_client import _httpx_client, read_local_secret


def test_httpx_client_survives_invalid_no_proxy() -> None:
    original = os.environ.get("NO_PROXY")
    try:
        os.environ["NO_PROXY"] = "::1"
        with _httpx_client(httpx, timeout=1) as client:
            assert isinstance(client, httpx.Client)
    finally:
        if original is None:
            os.environ.pop("NO_PROXY", None)
        else:
            os.environ["NO_PROXY"] = original


def test_explicit_secrets_directory_is_used_for_worktree_runs(tmp_path: Path, monkeypatch) -> None:
    (tmp_path / "openai_key.txt").write_text("test-secret", encoding="utf-8")
    monkeypatch.setenv("MAGIC_POINTER_SECRETS_DIR", str(tmp_path))
    monkeypatch.delenv("MAGIC_POINTER_DISABLE_LOCAL_SECRETS", raising=False)
    assert read_local_secret("openai_key.txt") == "test-secret"


def test_worktree_git_pointer_resolves_shared_repository_secrets(tmp_path: Path) -> None:
    from app.ai_client import _worktree_shared_secrets_dir

    repository = tmp_path / "repository"
    worktree = tmp_path / "worktree"
    (repository / ".git" / "worktrees" / "sample").mkdir(parents=True)
    worktree.mkdir()
    (worktree / ".git").write_text(
        f"gitdir: {repository / '.git' / 'worktrees' / 'sample'}\n",
        encoding="utf-8",
    )
    assert _worktree_shared_secrets_dir(worktree) == repository / "secrets"

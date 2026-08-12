from __future__ import annotations

import time

from app.model_health import (
    COOLDOWN_S,
    GatewayHealth,
    record_failure,
    short_circuit_message,
    state_for_status,
)


def test_400_invalid_api_key_is_unauthorized_not_server_error() -> None:
    assert state_for_status(400, "") == "bad_request"
    health = record_failure(
        status=400,
        detail='[{"error":{"code":400,"message":"Please pass a valid API key","status":"INVALID_ARGUMENT"}}]',
        model="gemini-2.5-flash",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
    )
    assert health.state == "unauthorized"
    assert "密钥" in health.message


def test_other_400_is_bad_request_not_server_error() -> None:
    health = record_failure(status=400, detail="bad payload", model="m", base_url="https://x/v1")
    assert health.state == "bad_request"
    assert "400" in health.message


def test_short_circuit_is_scoped_to_the_recorded_endpoint(tmp_path, monkeypatch) -> None:
    from app import model_health

    monkeypatch.setattr(model_health, "_state_path", lambda: tmp_path / "health.json")
    record_failure(
        status=500,
        detail="boom",
        model="gemini-2.5-flash",
        base_url="https://generativelanguage.googleapis.com/v1beta/openai",
    )
    # A vision-endpoint outage must not block the text endpoint.
    assert short_circuit_message(current_base_url="https://opencode.ai/zen/go/v1") is None
    # The same endpoint that failed still short-circuits.
    assert short_circuit_message(
        current_base_url="https://generativelanguage.googleapis.com/v1beta/openai"
    ) is not None
    # No endpoint context keeps the legacy behaviour.
    assert short_circuit_message() is not None


def test_health_circuit_open_respects_cooldown(tmp_path, monkeypatch) -> None:
    from app import model_health

    monkeypatch.setattr(model_health, "_state_path", lambda: tmp_path / "health.json")
    health = record_failure(status=503, detail="down", model="m", base_url="https://x/v1")
    assert health.circuit_open is True
    expired = GatewayHealth(
        state="server_error",
        http_status=503,
        detail="down",
        checked_at=time.time() - COOLDOWN_S["server_error"] - 1,
        open_until=time.time() - 1,
        model="m",
        base_url="https://x/v1",
    )
    assert expired.circuit_open is False

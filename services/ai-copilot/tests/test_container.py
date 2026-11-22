"""Composition root: the LLM adapter follows LLM_PROVIDER; a missing key means rules only."""

from __future__ import annotations

from pydantic import SecretStr

from app.config import Settings
from app.container import build_primary_llm
from app.llm.anthropic_adapter import AnthropicAdapter
from app.llm.ollama_adapter import OllamaAdapter


def test_missing_or_empty_api_key_means_rules_only() -> None:
    assert build_primary_llm(Settings(llm_provider="anthropic", anthropic_api_key=None)) is None
    assert build_primary_llm(Settings(llm_provider="anthropic", anthropic_api_key=SecretStr("  "))) is None


def test_anthropic_key_selects_the_claude_adapter() -> None:
    adapter = build_primary_llm(Settings(llm_provider="anthropic", anthropic_api_key=SecretStr("sk-test")))
    assert isinstance(adapter, AnthropicAdapter)


def test_ollama_profile_selects_the_local_adapter() -> None:
    assert isinstance(build_primary_llm(Settings(llm_provider="ollama")), OllamaAdapter)


def test_rules_provider_has_no_llm() -> None:
    assert build_primary_llm(Settings(llm_provider="rules")) is None

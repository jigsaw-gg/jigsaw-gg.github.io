"""LLM context token estimates via tiktoken (cl100k_base)."""

from __future__ import annotations

import functools

import tiktoken

_ENCODING_NAME = "cl100k_base"


@functools.cache
def _encoding() -> tiktoken.Encoding:
    return tiktoken.get_encoding(_ENCODING_NAME)


def count_llm_tokens(text: str) -> int:
    """Return the number of tokens ``text`` would consume under cl100k_base."""
    if not text:
        return 0
    return len(_encoding().encode(text))

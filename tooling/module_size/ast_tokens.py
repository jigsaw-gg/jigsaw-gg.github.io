"""Lexer-oriented token counts (AST-adjacent, language-specific)."""

from __future__ import annotations

import tokenize
from io import BytesIO
from pathlib import Path

from pygments import lex
from pygments.lexers import guess_lexer_for_filename
from pygments.token import Comment, Text, _TokenType

_PYTHON_SUFFIX = ".py"
_PYGMENTS_SUFFIXES = {".ts", ".tsx", ".js", ".jsx", ".rs"}


def count_ast_tokens(path: Path, text: str | None = None) -> int:
    """Count lexer tokens for a source file.

    Python uses the stdlib ``tokenize`` module. Other supported extensions use
    Pygments lexers with whitespace and comment tokens omitted.
    """
    source = (
        text if text is not None else path.read_text(encoding="utf-8", errors="replace")
    )
    suffix = path.suffix.lower()
    if suffix == _PYTHON_SUFFIX:
        return _python_token_count(source)
    if suffix in _PYGMENTS_SUFFIXES:
        return _pygments_token_count(path, source)
    msg = f"unsupported extension for AST token count: {path.suffix!r}"
    raise ValueError(msg)


def _python_token_count(source: str) -> int:
    raw = source.encode("utf-8")
    count = 0
    for tok in tokenize.tokenize(BytesIO(raw).readline):
        if tok.type in (tokenize.ENCODING, tokenize.ENDMARKER):
            continue
        count += 1
    return count


def _pygments_token_is_subtype(ttype: _TokenType, base: _TokenType) -> bool:
    current: _TokenType | None = ttype
    while current is not None:
        if current is base:
            return True
        current = current.parent
    return False


def _pygments_token_count(path: Path, source: str) -> int:
    lexer = guess_lexer_for_filename(str(path), source)
    count = 0
    for ttype, _value in lex(source, lexer):
        if _pygments_token_is_subtype(ttype, Text) and "Whitespace" in str(ttype):
            continue
        if _pygments_token_is_subtype(ttype, Comment):
            continue
        count += 1
    return count

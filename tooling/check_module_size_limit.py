#!/usr/bin/env python3
"""Enforce per-file module size limits (AST lexer tokens and/or LLM tokens).

Configured in .pre-commit-config.yaml; limits are passed on the command line.
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parents[1]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from tooling.module_size import count_ast_tokens, count_llm_tokens

_MODULE_SPLITTING_RULE = ".cursor/rules/module-splitting.mdc"


@dataclass(frozen=True)
class Violation:
    path: Path
    ast_tokens: int | None
    llm_tokens: int | None


def repo_root() -> Path:
    return _REPO_ROOT


def parse_args(argv: list[str]) -> tuple[argparse.Namespace, list[Path]]:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--max-ast-tokens",
        type=int,
        default=None,
        help="Fail when AST/lexer token count exceeds this value.",
    )
    parser.add_argument(
        "--max-llm-tokens",
        type=int,
        default=None,
        help="Fail when LLM (cl100k_base) token count exceeds this value.",
    )
    args, paths = parser.parse_known_args(argv)
    if args.max_ast_tokens is not None and args.max_ast_tokens < 1:
        print("module-size-limit: --max-ast-tokens must be >= 1", file=sys.stderr)
        sys.exit(2)
    if args.max_llm_tokens is not None and args.max_llm_tokens < 1:
        print("module-size-limit: --max-llm-tokens must be >= 1", file=sys.stderr)
        sys.exit(2)
    if args.max_ast_tokens is None and args.max_llm_tokens is None:
        print(
            "module-size-limit: set at least one of --max-ast-tokens, --max-llm-tokens",
            file=sys.stderr,
        )
        sys.exit(2)
    return args, [Path(p) for p in paths]


def measure_file(path: Path) -> tuple[int | None, int]:
    text = path.read_text(encoding="utf-8", errors="replace")
    llm = count_llm_tokens(text)
    ast: int | None
    try:
        ast = count_ast_tokens(path, text=text)
    except ValueError:
        ast = None
    return ast, llm


def main() -> int:
    args, paths = parse_args(sys.argv[1:])
    root = repo_root()

    if not paths:
        return 0

    violations: list[Violation] = []
    for path in paths:
        resolved = path if path.is_absolute() else (root / path).resolve()
        if not resolved.is_file():
            continue
        try:
            resolved.relative_to(root)
        except ValueError:
            continue

        ast, llm = measure_file(resolved)
        over_ast = (
            args.max_ast_tokens is not None
            and ast is not None
            and ast > args.max_ast_tokens
        )
        over_llm = args.max_llm_tokens is not None and llm > args.max_llm_tokens
        if over_ast or over_llm:
            violations.append(Violation(resolved, ast, llm))

    if not violations:
        return 0

    limits: list[str] = []
    if args.max_ast_tokens is not None:
        limits.append(f"AST/lexer {args.max_ast_tokens}")
    if args.max_llm_tokens is not None:
        limits.append(f"LLM (cl100k_base) {args.max_llm_tokens}")
    print(
        "Module size limit exceeded (" + "; ".join(limits) + "):\n",
        file=sys.stderr,
    )
    for item in sorted(
        violations,
        key=lambda v: max(v.llm_tokens or 0, v.ast_tokens or 0),
        reverse=True,
    ):
        rel = item.path.relative_to(root)
        parts = [f"  {rel}:"]
        if item.ast_tokens is not None:
            over = ""
            if (
                args.max_ast_tokens is not None
                and item.ast_tokens > args.max_ast_tokens
            ):
                over = f" (over AST by {item.ast_tokens - args.max_ast_tokens})"
            parts.append(f" {item.ast_tokens} AST tokens{over};")
        if item.llm_tokens is not None:
            over = ""
            if (
                args.max_llm_tokens is not None
                and item.llm_tokens > args.max_llm_tokens
            ):
                over = f" (over LLM by {item.llm_tokens - args.max_llm_tokens})"
            parts.append(f" {item.llm_tokens} LLM tokens{over}")
        print("".join(parts), file=sys.stderr)

    print(
        "\n"
        "AGENT: Read and follow the `module-splitting` Cursor rule before changing code:\n"
        f"  {_MODULE_SPLITTING_RULE}\n"
        "(split roughly in half along real architecture boundaries; avoid shaving off tiny pieces\n"
        "only to pass this check.)\n"
        "\n"
        "USER: Please confirm you want the agent to split the module(s) above using that rule.\n"
        "After splitting, remove that path from the module-size-limit exclude list in\n"
        ".pre-commit-config.yaml if it was temporarily excluded.\n",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())

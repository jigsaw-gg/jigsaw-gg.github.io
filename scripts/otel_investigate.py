#!/usr/bin/env python3
"""
Pull jigsaw-gg client/server spans from local OpenObserve and analyze sync issues.

Uses repo-root .env (OTEL_EXPORTER_OTLP_HTTP_ENDPOINT + OTLP basic auth vars).

OpenObserve SQL: dotted OTLP attributes use underscores (`my.field` → `my_field`).
See dev/otel-attrs.md. This script uses SQL column names in queries only.

Examples:
  ./scripts/otel_investigate.py session BKVZDT9NF0T74RA8438QX1KNT7
  ./scripts/otel_investigate.py session BKVZ... --mover-tab J8QM... --observer-tab R9BM...
  ./scripts/otel_investigate.py coords BKVZ... --mover-tab J8QM... --observer-tab R9BM...
  ./scripts/otel_investigate.py tick-gaps BKVZ... --tab R9BM... --min-gap-ms 500
  ./scripts/otel_investigate.py join BKVZ... --wall-s 18-22
  ./scripts/otel_investigate.py timeline BKVZ... --wall-s 18-22
  ./scripts/otel_investigate.py session BKVZ... --mover-tab J8QM... --overlay-s 10-20
  ./scripts/otel_investigate.py release SESSION_ID --observer-tab TAB
"""

from investigate.cli import main

if __name__ == "__main__":
    main()

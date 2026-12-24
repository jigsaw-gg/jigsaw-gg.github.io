# apps/web

Vite + React client. **Canonical monorepo guide:** [`../../AGENTS.md`](../../AGENTS.md) (packages under `src/`, env, worktrees, Pages, multiplayer).

**Deployed agent blurb** (public site, not repo internals): [`public/agents.md`](public/agents.md) → `/agents.md` on GitHub Pages.

```bash
# from repo root
npm run dev
npm run build
npm run lint
```

**OpenTelemetry:** browser SDK is `@opentelemetry/sdk-trace` (unified package; replaces deprecated `sdk-trace-web` / `sdk-trace-base`). Bootstrap lives in `src/otel/` (`init.ts` dynamic-imports `sdk.ts`). Spans buffer locally and leave through the play server after **Send telemetry** is checked. Root `package.json` pins aligned versions (`api` 1.10.x, `sdk-trace` / `resources` 3.1.x, `otlp-transformer` 0.301.x). See root [`AGENTS.md`](../../AGENTS.md) for OpenObserve and span conventions.

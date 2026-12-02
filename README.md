# ZhEaIsNsAaBn.BuildReports

The shared shell for <https://hassanragai.dev/BuildReports> and
<https://hassanragai.dev/Documentations>. It holds **no** report or docs content —
only the two Cloudflare Workers and the KV registry routing. Each repository
publishes its own data: its own Pages site, plus one KV entry per branch and one
per Prod version.

## The two Workers

| Worker | Route | KV | Serves |
|---|---|---|---|
| `build-report-proxy` | `hassanragai.dev/BuildReports*` | `REPORTS` | Per-repo build reports (coverage, SonarQube, Allure) |
| `documentations-proxy` | `hassanragai.dev/Documentations*` | `DOCS` | The docs site (all packages) |

## URLs

Bare means **Prod** — the public face is the released state. Until a repo has its
first Prod run, the bare URL falls back to Dev.

- BuildReports: `/BuildReports/<slug>/` (Prod) · `/dev/` · `/uat/` · `/prod/` ·
  `/prod/<version>/` (e.g. `/BuildReports/essentials/prod/0.9.0/`)
- Documentations: `/Documentations/` (Prod hub) · `/dev/` · `/uat/` · `/prod/` ·
  `/Documentations/<Package>/` (e.g. `/Documentations/LayerResponse/`) ·
  `/<Package>/prod/<version>/` (e.g. `/Documentations/LayerResponse/prod/0.9.0/`)
- `/Documentations/versions/` — the Worker-rendered list of the hub branches and
  every package's branches and versions
- `/BuildReports/` — the Worker-rendered index: every project, its branches, its
  Prod versions

Package URLs use the **short name** — the package id without the `ZhEaIsNsAaBn.`
prefix (`LayerResponse`, not `ZhEaIsNsAaBn.LayerResponse`). The prefix is constant
noise: the site is already his namespace, and the full package id still shows on
the package's own pages and in NuGet.

A Prod version is a whole-site snapshot. For reports it is the package version
(`0.9.0`); for a package's API docs it is the same package version
(`/Documentations/LayerResponse/prod/0.9.0/`). The hub has no version snapshots —
versions live on the package sites, where the package release that triggered them
is known. Branch deployments are Pages branch deployments in the repo's own Pages
project; the version branch name is dashified (`v0-9-0`,
`v-layerresponse-0-9-0`) so the Pages wildcard certificate covers it.

## Registry

Full schema and the register step each repo runs: [docs/REGISTRY.md](docs/REGISTRY.md).

## Publisher

This repo also owns the reusable publisher every repo's CI calls to build
and publish its reports and docs: the `zhpublish` tool
(`tools/zhpublish/`), the `build-reports` / `build-docs` / `deploy-site`
composite actions, and the `publish-reports` / `publish-docs` reusable
workflows. How to call them (manifest schema, inputs, caller examples,
pin policy): [docs/PUBLISHER.md](docs/PUBLISHER.md), with complete caller
workflows in `examples/`.

## Repo settings

- **Variables:** `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_KV_REPORTS_ID`,
  `CLOUDFLARE_KV_DOCS_ID`
- **Secrets:** `CLOUDFLARE_API_TOKEN` (deploy)

The `DOCS` KV namespace must be created first (Cloudflare dashboard, or
`wrangler kv namespace create DOCS`); its ID goes in `CLOUDFLARE_KV_DOCS_ID`.
`REPORTS` already exists — its ID goes in `CLOUDFLARE_KV_REPORTS_ID`. The
`Documentations*` route is a one-time manual setup on the zone (like
`uikit-proxy`); the `BuildReports*` route already exists.

## Local check

```bash
npm test   # node --test: routing smoke test with a mock KV and mock upstream
```

## Deploy

CI deploys both Workers on every Dev push (after the smoke test). Until the KV IDs
above are set, the deploy job fails at the substitution step and the Workers can
still be uploaded by hand from the Cloudflare dashboard — the bindings already
exist there for `build-report-proxy`.

Branches: `Dev` → `UAT` → `Prod`, feature branches with a PR to `Dev`.

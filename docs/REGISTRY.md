# Registry — how repos publish their BuildReports and Documentations data

The Workers hold no content. Each repo publishes its own data in two places:

1. **A Cloudflare Pages deployment** — its own Pages project, one deployment per
   branch (`--branch=<branch>`) and one per Prod version (`--branch=v<version>`,
   dashified).
2. **A KV entry** pointing at that deployment — the Worker reads it to route.

## BuildReports — KV namespace `REPORTS`

Keys:

| Key | When it is written |
|---|---|
| `project:<slug>:dev` | Every Dev run that deploys reports |
| `project:<slug>:uat` | Every UAT run that deploys reports |
| `project:<slug>:prod` | Every Prod run that deploys reports |
| `project:<slug>:prod:<version>` | Every Prod run, for the package version it ships (e.g. `0.9.0`) |
| `project:<slug>` | Legacy bare key, written on Dev runs only — reads as the Dev entry. Kept until every repo is on branch keys. |

Value (same shape for every key):

```json
{"name":"ZhEaIsNsAaBn.Essentials","slug":"essentials",
 "origin":"https://prod.zheaisnsaabn-reports-essentials.pages.dev",
 "branch":"Prod","commit":"abc1234","status":"passed",
 "updatedAt":"2026-11-28T03:00:00Z"}
```

- `origin` is the Pages deployment URL for that branch/version: the production URL
  for Dev (`https://<project>.pages.dev`), `<branch>.<project>.pages.dev` for UAT/Prod,
  `v<version-with-dashes>.<project>.pages.dev` for versions (e.g. `v0-9-0.…` — dashes,
  not dots, so the Pages wildcard certificate covers the name).
- `branch` is `Dev`, `UAT` or `Prod` (the version entries also carry `Prod`).
- `status` is `passed` or `failed` (the run's outcome); `commit` is the full SHA.

Register step (each repo's deploy job, after `pages deploy` — same `wrangler` the
deploy used, one call per key):

```yaml
- name: Register in BuildReports
  uses: cloudflare/wrangler-action@953926a2e2182532811c01a25e53647d93bf07c0 # v4.1.3
  with:
    apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    accountId: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
    command: >-
      kv key put --namespace-id=${{ vars.CLOUDFLARE_KV_REPORTS_ID }}
      "project:${{ env.SLUG }}:${{ github.ref_name }}"
      '{"name":"...","slug":"...","origin":"https://...","branch":"...","commit":"...","status":"...","updatedAt":"..."}'
```

(The exact register command lives in each repo's workflow; the value is built from
that run's branch, commit, outcome and the deployment URL.)

## Documentations — KV namespace `DOCS`

The docs site is one site for all packages, so its keys carry no slug:

| Key | When it is written |
|---|---|
| `docs:dev` / `docs:uat` / `docs:prod` | Every docs run for that branch |
| `docs:prod:<version>` | Every Prod docs run, for the package release that triggered it (e.g. `layerresponse-0.9.0`) |

Value: `{"origin":"https://<branch>.zheaisnsaabn-docs.pages.dev","branch":"Prod","commit":"...","status":"passed","updatedAt":"..."}` — same fields as above, minus `name`/`slug`.

## Routing rules (what the Workers do)

- **BuildReports:** `/BuildReports/<slug>/` → Prod, falling back to Dev, then the
  legacy bare key. `/dev/`, `/uat/`, `/prod/` → that branch. `/prod/<version>/`
  (version looks like `0.9.0`) → that Prod version. Anything else is a content path
  under Prod. `/BuildReports/` renders the index from all `project:*` keys.
- **Documentations:** `/Documentations/` → Prod docs, falling back to Dev.
  `/dev/`, `/uat/`, `/prod/` → that branch. `/prod/<version>/` (version looks like
  `layerresponse-0.9.0`) → that Prod version. `/versions/` renders the branches +
  versions list. Anything else is a content path under Prod.

Both Workers only proxy to `https://*.pages.dev` origins (allowlist), and keep
Pages' own redirects inside the public prefix.

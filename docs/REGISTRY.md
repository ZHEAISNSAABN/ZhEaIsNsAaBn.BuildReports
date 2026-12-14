# Registry — how repos publish their BuildReports and Documentations data

The Workers hold no content. Each repo publishes its own data in two places:

1. **A Cloudflare Pages deployment** — its own Pages project, one deployment per
   branch (`--branch=<branch>`) and one per Prod version (`--branch=v<version>`,
   dashified).
2. **A KV entry** pointing at that deployment — the Worker reads it to route.

Publishing policy (PUBLISHER.md): Prod publishes automatically, UAT only
on a manual dispatch of the caller workflow, Dev and feature branches
never publish. The `dev` and legacy keys below are therefore no longer
written; existing entries serve until they are cleaned up.

## BuildReports — KV namespace `REPORTS`

Keys:

| Key | When it is written |
|---|---|
| `project:<slug>:dev` | No longer written (Dev never publishes); legacy entry until cleanup |
| `project:<slug>:uat` | Manual UAT publish only (caller workflow dispatched on UAT) |
| `project:<slug>:prod` | Every Prod run that deploys reports |
| `project:<slug>:prod:<version>` | Every Prod run, for the package version it ships (e.g. `0.9.0`) |
| `project:<slug>` | Legacy bare key, formerly written on Dev runs — reads as the Dev entry. No longer written; removed with the Dev cleanup. |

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

Register step: repos do not hand-write the KV calls. The publisher's
`deploy-site` action (see [PUBLISHER.md](PUBLISHER.md)) computes the keys
and values above with `zhpublish facts`, deploys the Pages site, and writes
each KV entry from a JSON file via `--path --remote`:

```yaml
- name: Deploy reports and register in BuildReports
  uses: ZHEAISNSAABN/ZhEaIsNsAaBn.BuildReports/.github/actions/deploy-site@<PUBLISHER_SHA>
  with:
    site-dir: artifacts/reports
    pages-project: zheaisnsaabn-reports-essentials
    registry: reports
    slug: essentials
    name: ZhEaIsNsAaBn.Essentials
    version: ${{ needs.build.outputs.version }}
    status: ${{ needs.build.outputs.status }}
    legacy-key: 'true'
    cloudflare-api-token: ${{ secrets.CLOUDFLARE_API_TOKEN }}
    cloudflare-account-id: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
    kv-namespace-id: ${{ vars.CLOUDFLARE_KV_REPORTS_ID }}
```

Most repos call it through the `publish-reports` / `publish-docs` reusable
workflows instead (PUBLISHER.md); the keys, values and origins written are
exactly the schema above either way.

## Documentations — KV namespace `DOCS`

The docs site is a hub plus one API-docs site per package. The hub (guides +
landing, from `ZhEaIsNsAaBn.Documentations`) registers the plain branch keys; each
package repo builds its own API docs and registers its own keys — the package repos
never read each other, and no repo reads another repo at all.

| Key | Written by | When |
|---|---|---|
| `docs:dev` / `docs:uat` / `docs:prod` | the docs repo | Prod automatically; UAT on manual dispatch only; `dev` no longer written |
| `docs:repo:<repo>:pkg:<slug>:dev` / `:uat` / `:prod` | the package repo | Prod automatically; UAT on manual dispatch only; `:dev` no longer written |
| `docs:repo:<repo>:pkg:<slug>:prod:<version>` | the package repo | Every Prod API-docs run, for the package version it ships (e.g. `0.9.0`) |
| `docs:pkg:<slug>:...` (legacy) | the package repo | Pre-repo keys; read as fallback until the repo republishes with a `repo` input |

- `<repo>` is the owning repo's slug, lowercased (`essentials`); `<slug>` is the
  package short name, lowercased — the package id without the `ZhEaIsNsAaBn.`
  prefix (`layerresponse`, `apiresponses`). The public URL is repo-first with
  normal casing (`/Documentations/Essentials/LayerResponse/`); the Worker matches
  both segments case-insensitively. A repo whose only package carries the repo's
  own slug collapses (`/Documentations/SlopThreshold/` serves the package).
- Value: `{"origin":"https://<branch>.<project>.pages.dev","branch":"Prod","commit":"...","status":"passed","updatedAt":"...","package":"LayerResponse","repo":"essentials","repoName":"ZhEaIsNsAaBn.Essentials"}` — same fields as the reports entries, plus `package` (the display name) and, on repo keys, `repo` + `repoName`. The hub keys carry neither. Package values may also carry `description` (one paragraph, from the repo's publish-docs `description` input) — the hub landing shows it.
- **The hub Packages list is generated from this registry.** The hub index carries a `<div id="zh-packages">` placeholder; the Documentations Worker fills it (and appends the package links to the hub sidebar nav) from the package keys on every hub page serve, grouped by repo. A package appears the moment its repo registers — no hub rebuild, no manual hub edit. Repos and entries sort by display name; the description comes from the Prod entry, else any branch's. `/Documentations/<Repo>/` renders that repo's package index from the same registry.

Legacy flat `/Documentations/<Package>/...` URLs 301 to the repo-first URL once the package's repo is registered; pre-repo keys serve flat until then.

The hub has no version snapshots — versions live on the package sites, where the
package release that triggered them is known.

## Routing rules (what the Workers do)

- **BuildReports:** `/BuildReports/<slug>/` → Prod, falling back to Dev, then the
  legacy bare key. `/dev/`, `/uat/`, `/prod/` → that branch. `/prod/<version>/`
  (version looks like `0.9.0`) → that Prod version. Anything else is a content path
  under Prod. `/BuildReports/` renders the index from all `project:*` keys.
- **Documentations:** `/Documentations/` → hub Prod docs, falling back to Dev.
  `/dev/`, `/uat/`, `/prod/` → that hub branch. `/Documentations/<Repo>/` → that
  repo's package index. `/Documentations/<Repo>/<Package>/` → that package's Prod
  API docs (case-insensitive), `/<Repo>/<Package>/dev|uat|prod/`
  → that package branch, `/<Repo>/<Package>/prod/<version>/` (version looks like `0.9.0`) →
  that package Prod version. Any other first segment is a hub guide page under Prod.
  `/versions/` renders the hub branches plus every package's branches and versions.

Both Workers only proxy to `https://*.pages.dev` origins (allowlist), and keep
Pages' own redirects inside the public prefix.

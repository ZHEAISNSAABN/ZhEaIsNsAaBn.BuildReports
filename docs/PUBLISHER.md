# Publisher — reusable BuildReports and Documentations publishing

Every ZhEaIsNsAaBn repo publishes the same two things: a **BuildReports**
site (test/coverage/Sonar/Allure reports) and a **Documentations** site.
This repo owns the shared machinery so each repo's CI only builds its own
content and calls the publisher:

- `tools/zhpublish/` — the Python tool that renders the sites and computes
  the registry facts (`python3 -m zhpublish reports|docs|facts`).
- `.github/actions/build-reports`, `build-docs`, `deploy-site` — composite
  actions wrapping the tool and the Cloudflare deploy.
- `.github/workflows/publish-reports.yml`, `publish-docs.yml` — reusable
  workflows that download a site artifact and deploy + register it.

The routing contract (Pages projects, KV keys and values, Worker routing)
lives in [REGISTRY.md](REGISTRY.md); this page is the how-to.

## Architecture

```text
repo CI (build job)                          this repo (publisher)
-------------------                          ---------------------
tests / coverage / sonar scan
        |
        v
manifest.json ----> build-reports action --> zhpublish reports
        |              (Sunset site: cards, badges,
        |               coverage, sonar/, allure/)
docs sources -----> build-docs action -----> zhpublish docs   (Markdown)
        |              or DocFX + shared Sunset template
        v
site artifact (upload-artifact)
        |
        v
publish-reports / publish-docs (reusable workflow, this repo)
        |
        v
deploy-site action --> zhpublish facts (origins, KV keys/values)
        |              wrangler pages deploy (branch + Prod version)
        |              wrangler kv key put --path --remote
        v
repo's own Pages project  +  REPORTS/DOCS KV entry
        |
        v
Workers in this repo proxy hassanragai.dev/BuildReports/<slug>/...
and /Documentations/... to the registered origins (REGISTRY.md)
```

Sonar scans stay in the caller repo (the scanner wraps its build); the
publisher only reads the finished analysis back through the SonarQube API
and renders a static copy, so the public site never links to the Sonar
server unless the manifest sets `project.sonarServerUrl`.

## Publishing policy

Cloudflare publishing is deliberately rare - per-batch Dev/UAT deploys
exceed Cloudflare's deploy limits and publish unreleased content:

- **Prod publishes automatically.** A push to `Prod` (the release merge)
  deploys the branch site, the version snapshot on a passed run, and the
  registry entries. Dispatching the caller workflow on `Prod` re-publishes
  deliberately (for example after a failed publish).
- **UAT publishes only by hand.** Dispatch the caller workflow manually
  with the `UAT` branch selected (Actions -> the workflow -> Run workflow
  -> branch `UAT`): the run builds, then publishes the UAT site and
  registry entry. A push to `UAT` builds and validates only.
- **Dev and feature branches never publish**, manual or automatic. Their
  runs still build the reports/docs sites and upload them as artifacts, so
  rendering is validated on every run; nothing is deployed or registered.

The guard lives in the `publish-reports` / `publish-docs` reusable
workflows, so every caller inherits it; a caller publish job that runs on
Dev or on a UAT push simply skips inside the publisher. Failed runs
register as failed only where publishing happens (Prod, manual UAT).
`dry-run: 'true'` always runs - it writes nothing to Cloudflare.

## Reports manifest (schema v1)

`build-reports` takes a JSON manifest. `textFile`/`htmlFile` paths are
relative to the manifest file.

```json
{
  "project": {
    "name": "ZhEaIsNsAaBn.Essentials",
    "slug": "essentials",
    "version": "0.9.0",
    "branch": "Dev",
    "commit": "abc1234...",
    "status": "passed",
    "repoUrl": "https://github.com/ZHEAISNSAABN/ZhEaIsNsAaBn.Essentials"
  },
  "reports": [
    {"slug": "unit-tests", "title": "Unit tests", "status": "pass",
     "summary": "All green", "textFile": "unit-tests.txt"},
    {"slug": "coverage-detail", "title": "Coverage detail", "status": "info",
     "href": "coverage/"}
  ],
  "coverage": {"percent": 87.5, "threshold": 80, "href": "coverage/"},
  "badges": [
    {"slug": "version", "label": "version", "message": "v0.9.0", "status": "info"}
  ]
}
```

- `project.status` is `passed`/`failed` (the run outcome); the gate badge
  follows it, or the worst report status when absent.
- Each report has `status` one of `pass`, `fail`, `skip`, `info` and one of
  `href` (link as-is), `textFile` (rendered as an escaped page) or
  `htmlFile` (wrapped in the Sunset shell).
- `coverage.percent` wins when set; otherwise the percent is parsed from
  `--coverage-file` (coverage.py JSON, Cobertura XML or OpenCover XML).
- Badges are written to `badges/<slug>.svg` + `.json` (shields
  `schemaVersion 1`): the gate badge always, the coverage badge when a
  percent is known, the Sonar badge, plus every manifest badge.

Allure: pass a pre-generated `--allure-dir`, or `--allure-results-dir` with
`--allure-version` to generate in the action. Generation downloads the
Allure CLI tarball from the GitHub release and verifies its SHA-256 before
running it (default version 2.46.2, digest pinned in the tool); a mismatch
fails the build loudly.

## Actions

### build-reports

| Input | Required | Meaning |
|---|---|---|
| `manifest` | yes | Manifest JSON path |
| `out-dir` | yes | Site output directory |
| `coverage-dir` | no | Pre-built coverage HTML copied to `coverage/` |
| `coverage-file` | no | Coverage file parsed for the percent |
| `allure-dir` | no | Pre-generated Allure report copied to `allure/` |
| `allure-results-dir` | no | Allure results to generate from |
| `allure-version` | no | Allure CLI version for generation |
| `allure-sha256` | no | Expected tarball SHA-256 |
| `extra-dirs` | no | Extra `slug=dir` copies, one per line |
| `sonar-host-url` | no | `vars.SONAR_HOST_URL` |
| `sonar-project-key` | no | `vars.SONAR_PROJECT_KEY` |
| `sonar-token` | no | `secrets.SONAR_TOKEN`; empty renders a SKIP Sonar card |
| `sonar-badge-token` | no | `secrets.SONAR_BADGE_TOKEN`; falls back to the token |

Outputs: `site-dir`, `coverage-percent`, `sonar-gate`
(`OK`/`ERROR`/`WARN`/`SKIP`/`FAIL`). A Sonar fetch failure renders a visible
FAIL card and the build still succeeds — a missing summary is never silent.

### build-docs

| Input | Required | Meaning |
|---|---|---|
| `mode` | yes | `markdown` or `docfx` |
| `src` | markdown | Markdown source directory |
| `out-dir` | yes | Site output directory (the DocFX `dest` in docfx mode) |
| `title` | markdown | Site title |
| `branch` | markdown | Branch shown in the footer |
| `commit` | markdown | Commit shown in the footer |
| `toc` | no | `toc.yml` for the sidebar (defaults to `<src>/toc.yml`) |
| `clean` | no | Clear the output first (`true` default; `false` merges) |
| `guides-prefix` | no | Source prefix grouped under a Guides nav section |
| `switcher-base` | no | Branch-switcher base URL |
| `docfx-config` | docfx | Path to `docfx.json` |
| `docfx-template` | no | `shared` (default) copies the Sunset template; `none` skips |
| `template-target-dir` | no | Template destination (default `templates/zheaisnsaabn`) |

Markdown mode renders Python-Markdown with tables, fenced code with
Pygments highlighting in the Sunset palette, GitHub alerts as admonitions,
relative `.md` links rewritten to `.html`, a sidebar from `toc.yml` or the
file tree (index first, then frontmatter `order`, then alphabetical),
per-page tables of contents, `search.json` + `search.html`, and RTL
rendering for Arabic-heavy pages. In DocFX mode the caller runs
`setup-dotnet` first; the action copies the shared template, restores
dotnet tools when `.config/dotnet-tools.json` exists, and runs DocFX.

Output: `site-dir`.

### deploy-site

| Input | Required | Meaning |
|---|---|---|
| `site-dir` | yes | Built site directory |
| `site-present` | no | `false` registers the run without deploying |
| `pages-project` | yes | Cloudflare Pages project |
| `registry` | yes | `reports`, `docs-pkg` or `docs-hub` |
| `slug` | yes | Registry slug (package short name for `docs-pkg`) |
| `name` | yes | Project display name |
| `package` | docs-pkg | Package display name |
| `repo` | docs-pkg | Owning repo slug for repo-first docs keys/URLs (e.g. `essentials`) |
| `repo-name` | docs-pkg | Owning repo display name (e.g. `ZhEaIsNsAaBn.Essentials`) |
| `version` | yes | Package version this run ships |
| `status` | yes | `passed` or `failed` |
| `branch` | no | Defaults to the run branch |
| `commit` | no | Defaults to the run SHA |
| `legacy-key` | no | Also write the legacy bare reports key on Dev |
| `dry-run` | no | Print facts + KV JSON, skip Wrangler, succeed |
| `cloudflare-api-token` | no | `secrets.CLOUDFLARE_API_TOKEN` |
| `cloudflare-account-id` | no | `vars.CLOUDFLARE_ACCOUNT_ID` |
| `kv-namespace-id` | no | REPORTS or DOCS namespace ID |

Outputs: `origin`, `version-origin`, `branch-key`. The action computes the
facts with `zhpublish facts`, drops files over the Pages size limit with a
warning, creates the Pages project if missing (Dev is the production
branch), deploys the branch site and — on a passed Prod run — the version
snapshot, then writes the KV entries from files with `--path --remote`.

## Reusable workflows

`publish-reports.yml` and `publish-docs.yml` take the deploy inputs plus:

| Input | Meaning |
|---|---|
| `artifact-name` | Site artifact to download (`reports-site` / `docs-site`) |
| `runs-on-json` | JSON `runs-on` value (default `"ubuntu-latest"`) |
| `environment` | Deployment environment (default `reports`) |
| `environment-url` | Environment URL (default empty) |
| `dry-run` | Forwarded to `deploy-site` |

Secret: `cloudflare-api-token` (required). The job runs 15 minutes max with
`actions: read`, one publish per slug at a time.

## Caller examples

Complete, pinned caller workflows live in `examples/dotnet-caller.yml` and
`examples/python-caller.yml`. The shape is always: build the site in the
build job, upload it as an artifact, then call the reusable workflow from a
publish job that runs even when the build failed (so failed Prod and
manual-UAT runs register too; see Publishing policy above). `<PUBLISHER_SHA>` below is the pinned publisher commit — copy the
exact value from the examples.

.NET caller (sketch):

```yaml
jobs:
  build:
    runs-on: [ self-hosted, home ]
    timeout-minutes: 30
    permissions:
      contents: read
    outputs:
      status: ${{ steps.status.outputs.status }}
      version: ${{ steps.version.outputs.version }}
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      # dotnet build + test + coverage + sonar scan here; write manifest.json
      - name: Build reports site
        uses: ZHEAISNSAABN/ZhEaIsNsAaBn.BuildReports/.github/actions/build-reports@<PUBLISHER_SHA>
        with:
          manifest: artifacts/manifest.json
          out-dir: artifacts/reports
          coverage-dir: artifacts/coverage
          coverage-file: artifacts/coverage.cobertura.xml
          sonar-host-url: ${{ vars.SONAR_HOST_URL }}
          sonar-project-key: ${{ vars.SONAR_PROJECT_KEY }}
          sonar-token: ${{ secrets.SONAR_TOKEN }}
          sonar-badge-token: ${{ secrets.SONAR_BADGE_TOKEN }}
      - uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: reports-site
          path: artifacts/reports

  publish-reports:
    needs: build
    if: ${{ !cancelled() && (github.event_name == 'push' || github.event_name == 'workflow_dispatch') }}
    permissions:
      actions: read
    uses: ZHEAISNSAABN/ZhEaIsNsAaBn.BuildReports/.github/workflows/publish-reports.yml@<PUBLISHER_SHA>
    with:
      pages-project: zheaisnsaabn-reports-essentials
      slug: essentials
      name: ZhEaIsNsAaBn.Essentials
      version: ${{ needs.build.outputs.version }}
      status: ${{ needs.build.outputs.status }}
      legacy-key: 'true'
      cloudflare-account-id: ${{ vars.CLOUDFLARE_ACCOUNT_ID }}
      kv-namespace-id: ${{ vars.CLOUDFLARE_KV_REPORTS_ID }}
      runs-on-json: '["self-hosted","home"]'
    secrets:
      cloudflare-api-token: ${{ secrets.CLOUDFLARE_API_TOKEN }}
```

Python caller (sketch): the build job runs pytest with coverage.py and
allure-pytest, builds the reports site with `build-reports` (coverage from
the coverage.py JSON, Allure generated from the results), builds the docs
with `build-docs` in markdown mode, uploads both sites, and publishes them
with `publish-reports` + `publish-docs`. See `examples/python-caller.yml`.

## Registry recap

Origins and keys follow [REGISTRY.md](REGISTRY.md): Dev deploys to the
Pages production origin `https://<project>.pages.dev`, UAT/Prod to
`https://<branch>.<project>.pages.dev`, and a passed Prod run also deploys
the version snapshot (`v-<version>` for reports, `v-<pkgslug>-<version>`
for package docs, dots dashified). `zhpublish facts` computes all of it;
consumers never hand-write KV JSON.

## Versioning and pin policy

- Consumers pin every publisher reference (actions and reusable workflows)
  by **full 40-hex SHA** (SG-CI-01) — never a tag or branch.
- The reusable workflows pin this repo's own `deploy-site` action by SHA;
  that self-reference is bumped on every release so a workflow and its
  action always ship together.
- Releases are tagged `vX.Y.Z` with a moving `vX` tag for humans; the tag
  is documentation, the SHA is the pin.

### Release checklist

1. Merge to `Dev` with green CI.
2. Bump the `deploy-site` self-reference in `publish-reports.yml` and
   `publish-docs.yml` (and the example pins) to the new `Dev` head SHA;
   land that as its own commit.
3. Tag the release: `vX.Y.Z` and move `vX`.
4. Bump consumer pins to the release SHA, one repo at a time, watching the
   first publish run of each.

One-time setup for cross-repo use: this repo's **Settings → Actions →
General → Access** must allow access from repositories in the
`ZHEAISNSAABN` organization, or other repos cannot call the reusable
workflows and actions.

"""Post or update the SlopThreshold gate summary comment on a pull request.

Shared renderer for the reusable pr-gate-comment workflow: one comment per
PR (updated in place, never spammed) carrying the deterministic gate
verdict, the per-check results, the SonarQube gate/measures for the
analysed commit, and the CodeQL summary when a scan ran. This script is
checked out from ZhEaIsNsAaBn.BuildReports at the pinned workflow SHA -
never from the pull request under review - so a write token never
executes PR code. Fork PRs never reach this script (callers gate the job
to same-repo pull requests, and fork tokens are read-only).

Manifest contract (the caller's build uploads it as an artifact):
- project: {name, commit, version} - name/version label the verdict line.
- reports: [{slug, title, status, summary}] - one row per check; status
  is pass | fail | skip | info. Any fail makes the gate fail.
- coverage: {percent, threshold} - optional coverage row.
Aggregate-only manifests (no reports[]) fall back to zh_status
(pass | fail) + zh_message as a single "zh gate" row.

Usage: python tools/pr_comment.py --repo OWNER/REPO --pr NUMBER
       --manifest PATH [--sarif PATH] [--reports-url URL] [--dry-run]
Sonar measures come from SONAR_TOKEN / SONAR_HOST_URL / SONAR_PROJECT_KEY
env when present. The comment is upserted through the gh CLI.
"""
import argparse
import json
import os
import pathlib
import subprocess
import sys
import urllib.parse
import urllib.request

MARKER = "<!-- slopthreshold-gate -->"

# Emoji via escapes: code files stay printable-ASCII (ST-FMT-13).
STATUS_ICON = {"pass": "\u2705", "fail": "\u274c", "skip": "\u23ed\ufe0f", "info": "\u2139\ufe0f"}

_FETCH_FAILED = object()

_SONAR_METRICS = [("bugs", "bugs", ""), ("vulnerabilities", "vulnerabilities", ""),
                  ("code smells", "code_smells", ""), ("coverage", "coverage", "%"),
                  ("new violations", "new_violations", "")]


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):  # refuse redirects
        return None


def _open_https_no_redirect(url, headers, timeout=30):
    # No-redirect opener: the default opener would copy the Authorization
    # header to a redirect target, even cross-host.
    if urllib.parse.urlparse(url).scheme != "https":
        raise ValueError(f"refusing non-HTTPS URL: {url}")
    request = urllib.request.Request(url, headers=headers)
    opener = urllib.request.build_opener(_NoRedirectHandler())
    return opener.open(request, timeout=timeout)


def _sonar_scope(env):
    if env.get("SONAR_PR"):
        # PR analyses are stored under pullRequest=<n>; fall back to the
        # base branch measures when no PR analysis exists yet.
        return f"pullRequest={urllib.parse.quote(env['SONAR_PR'], safe='')}"
    branch = env.get("SONAR_BRANCH") or "Dev"
    return f"branch={urllib.parse.quote(branch, safe='')}"


def _fetch_sonar_payload(url, token):
    headers = {"Authorization": f"Bearer {token}", "User-Agent": "slopthreshold-pr-comment"}
    try:
        with _open_https_no_redirect(url, headers=headers, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return _FETCH_FAILED


def _measures_by_metric(data):
    measures = {}
    for item in (data.get("component") or {}).get("measures") or []:
        measures[item.get("metric")] = item.get("value")
    return measures or None


def _sonar_measures(env):
    token = env.get("SONAR_TOKEN") or ""
    host = (env.get("SONAR_HOST_URL") or "").rstrip("/")
    key = env.get("SONAR_PROJECT_KEY") or ""
    if not token or not host or not key:
        return None
    metrics = ("alert_status,bugs,vulnerabilities,code_smells,coverage,"
               "new_violations,new_coverage,security_hotspots")
    url = (f"{host}/api/measures/component?component={urllib.parse.quote(key, safe='')}"
           f"&{_sonar_scope(env)}&metricKeys={metrics}")
    data = _fetch_sonar_payload(url, token)
    if data is _FETCH_FAILED:
        return None
    return _measures_by_metric(data)


def _codeql_summary(sarif_path):
    """(line, error_count) from a SARIF file, or None when absent."""
    if not sarif_path or not pathlib.Path(sarif_path).exists():
        return None
    try:
        sarif = json.loads(pathlib.Path(sarif_path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    by_level = {}
    total = 0
    for run in sarif.get("runs") or []:
        for result in run.get("results") or []:
            total += 1
            level = result.get("level") or "warning"
            by_level[level] = by_level.get(level, 0) + 1
    parts = [f"{total} result(s)"]
    for level in ("error", "warning", "note"):
        if by_level.get(level):
            parts.append(f"{by_level[level]} {level}")
    return ", ".join(parts), by_level.get("error", 0)


def _reports_of(manifest):
    reports = manifest.get("reports") or []
    if reports:
        return reports
    # Aggregate-only manifest: one zh gate row from zh_status/zh_message.
    status = (manifest.get("zh_status") or "").lower()
    if status in ("pass", "fail"):
        return [{"slug": "zh-gate", "title": "zh gate", "status": status,
                 "summary": str(manifest.get("zh_message") or "")}]
    return []


def _failed_reports(reports):
    return [r for r in reports if (r.get("status") or "").lower() == "fail"]


def _verdict_line(project, gate_pass):
    verdict = "\u2705 **Gate passing**" if gate_pass else "\u274c **Gate failing**"
    commit = str(project.get("commit") or "")[:10]
    return (f"{verdict} \u2014 commit `{commit}`"
            f" \u00b7 guide v{project.get('version') or '?'}")


def _check_row(report):
    status = (report.get("status") or "info").lower()
    icon = STATUS_ICON.get(status, STATUS_ICON["info"])
    summary = str(report.get("summary") or "").replace("|", "\\|")
    title = report.get("title") or report.get("slug")
    suffix = f" \u2014 {summary}" if summary else ""
    return f"| {title} | {icon} {status.upper()}{suffix} |"


def _checks_table(reports, coverage):
    lines = ["| Check | Result |", "|---|---|"]
    for report in reports:
        lines.append(_check_row(report))
    if coverage.get("percent") is not None:
        lines.append(f"| Coverage | {coverage['percent']}% (threshold {coverage.get('threshold', 80)}%) |")
    return lines


def _sonar_section(sonar):
    if not sonar:
        return ["**SonarQube:** not fetched for this run (scan runs on the home runner; "
                "measures appear once it completes).", ""]
    gate = {"OK": "\u2705 passing", "ERROR": "\u274c failing"}.get(
        sonar.get("alert_status"), sonar.get("alert_status") or "?")
    parts = [f"**SonarQube gate:** {gate}"]
    for label, key, suffix in _SONAR_METRICS:
        if sonar.get(key) is not None:
            parts.append(f"{label} {sonar[key]}{suffix}")
    return [" \u00b7 ".join(parts), ""]


def _codeql_section(codeql):
    if not codeql:
        return []
    line, errors = codeql
    icon = "\u274c" if errors else "\u2705"
    return [f"**CodeQL (ST-SEC-16):** {icon} {line}", ""]


def render_comment(manifest, sonar=None, codeql=None, reports_url=None):
    project = manifest.get("project") or {}
    reports = _reports_of(manifest)
    gate_pass = not _failed_reports(reports)
    lines = [MARKER, "## SlopThreshold gate", "",
             _verdict_line(project, gate_pass), ""]
    lines.extend(_checks_table(reports, manifest.get("coverage") or {}))
    lines.append("")
    lines.extend(_sonar_section(sonar))
    lines.extend(_codeql_section(codeql))
    if reports_url:
        lines.append(f"Full reports: {reports_url}")
    lines.append("")
    lines.append("_Posted by SlopThreshold CI \u2014 this comment updates in place on every push._")
    return "\n".join(lines)


def upsert_comment(repo, pr, body, runner=subprocess.run):
    listed = runner(["gh", "api", f"repos/{repo}/issues/{pr}/comments",
                     "--paginate", "--jq", ".[] | {id, body}"],
                    capture_output=True, text=True, check=True)
    existing_id = None
    for line in listed.stdout.splitlines():
        try:
            comment = json.loads(line)
        except json.JSONDecodeError:
            continue
        if MARKER in (comment.get("body") or ""):
            existing_id = comment.get("id")
            break
    if existing_id:
        runner(["gh", "api", "-X", "PATCH", f"repos/{repo}/issues/comments/{existing_id}",
                "-f", f"body={body}"], capture_output=True, text=True, check=True)
        return "updated"
    runner(["gh", "api", "-X", "POST", f"repos/{repo}/issues/{pr}/comments",
            "-f", f"body={body}"], capture_output=True, text=True, check=True)
    return "created"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--pr", required=True, type=int)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--sarif", default="")
    parser.add_argument("--reports-url", default="")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    manifest_path = pathlib.Path(args.manifest)
    if not manifest_path.exists():
        print(f"manifest not found: {manifest_path}", file=sys.stderr)
        return 2
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    body = render_comment(manifest, sonar=_sonar_measures(os.environ),
                          codeql=_codeql_summary(args.sarif),
                          reports_url=args.reports_url or None)
    if args.dry_run:
        print(body)
        return 0
    print(upsert_comment(args.repo, args.pr, body))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

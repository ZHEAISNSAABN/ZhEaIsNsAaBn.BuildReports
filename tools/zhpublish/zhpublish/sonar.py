"""SonarQube static summary for the reports site.

Fetches the quality gate, measures and project badges for the analysed branch
and renders a static copy (sonar/index.html + sonar/summary.json + badges) so
the public reports site never needs to expose the SonarQube server. Tokens
come from the environment and are never written into the output.
"""
import datetime
import html
import json
import os
import pathlib
import urllib.parse
import urllib.request

from . import badges as badges_mod
from .theme import brand_header, page, pill

BADGE_METRICS = ["alert_status", "coverage", "bugs", "vulnerabilities",
                 "code_smells", "duplicated_lines_density"]
MEASURE_KEYS = ["coverage", "bugs", "vulnerabilities", "code_smells", "security_hotspots",
                "duplicated_lines_density", "ncloc", "reliability_rating",
                "security_rating", "sqale_rating"]
RATING_LETTERS = {"1.0": "A", "2.0": "B", "3.0": "C", "4.0": "D", "5.0": "E"}
USER_AGENT = "Mozilla/5.0 (zhpublish; +https://hassanragai.dev/BuildReports)"


def rating_letter(value):
    try:
        key = f"{float(value):.1f}"
    except (TypeError, ValueError):
        return "?"
    return RATING_LETTERS.get(key, "?")


def default_fetch(url, token):
    """GET url with a browser User-Agent + Bearer token; returns raw bytes."""
    req = urllib.request.Request(url)
    req.add_header("User-Agent", USER_AGENT)
    req.add_header("Accept", "application/json, image/svg+xml")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def _get_json(fetch, url, token):
    return json.loads(fetch(url, token).decode("utf-8"))


def fetch_sonar(*, host_url, project_key, branch, token, badge_token=None, fetch=None):
    """Fetch gate + measures + badge SVGs.

    The gate fetch is strict (its failure means no analysis to show);
    measures and badges are best-effort — a branch whose newest analysis is
    still processing can 404 on individual measures, and a partial summary
    beats a "fetch failed" card. Failures land in ``warnings``.
    `fetch(url, token) -> bytes` is injectable so tests can serve fixture JSON.
    """
    fetch = fetch or default_fetch
    host = host_url.rstrip("/")
    badge_token = badge_token or token
    q_branch = urllib.parse.quote(branch, safe="")
    q_key = urllib.parse.quote(project_key, safe="")
    warnings = []

    gate_data = _get_json(fetch, f"{host}/api/qualitygates/project_status?projectKey={q_key}&branch={q_branch}", token)
    project_status = gate_data.get("projectStatus") or {}
    gate = project_status.get("status") or "NONE"

    measures = {}
    analysed_at = ""
    try:
        measures_data = _get_json(
            fetch,
            f"{host}/api/measures/component?component={q_key}&metricKeys={','.join(MEASURE_KEYS)}&branch={q_branch}",
            token)
        component = measures_data.get("component") or {}
        for item in component.get("measures") or []:
            measures[item.get("metric")] = item.get("value")
        analysed_at = component.get("analysisDate") or ""
    except Exception as exc:
        warnings.append(f"measures: {type(exc).__name__}: {exc}")

    badge_svgs = {}
    for metric in BADGE_METRICS:
        url = (f"{host}/api/project_badges/measure?project={q_key}&metric={metric}"
               f"&branch={q_branch}&token={urllib.parse.quote(badge_token or '', safe='')}")
        try:
            raw = fetch(url, badge_token)
            badge_svgs[metric] = raw.decode("utf-8", errors="replace")
        except Exception as exc:
            warnings.append(f"badge {metric}: {type(exc).__name__}: {exc}")

    return {"gate": gate, "measures": measures, "analysedAt": analysed_at,
            "badges": badge_svgs, "warnings": warnings}


def gate_status(gate):
    return {"OK": "pass", "ERROR": "fail", "WARN": "info"}.get((gate or "").upper(), "skip")


def _is_not_found(exc):
    """True when a fetch failed because SonarQube has no analysis for the
    branch yet (HTTP 404) — the publish raced ahead of the analysis."""
    return isinstance(exc, urllib.error.HTTPError) and exc.code == 404


def render_sonar_index(summary, *, project_name, sonar_server_url=None, error=None):
    if error is not None:
        body = f"""{brand_header("BuildReports")}
    <h1>SonarQube — {html.escape(project_name)}</h1>
    <p>{pill("fail", "FAIL")} The SonarQube summary could not be fetched for this run.</p>
    <pre>{html.escape(error)}</pre>
    <p class="meta">Static copy published with the build reports; the analysis itself lives in SonarQube.</p>"""
        return page(f"SonarQube — {project_name}", body,
                    description=f"SonarQube quality gate, badges and measures for {project_name}.")

    if summary.get("pending"):
        body = f"""{brand_header("BuildReports")}
    <h1>SonarQube — {html.escape(project_name)}</h1>
    <p>{pill("skip", "PENDING")} No SonarQube analysis for this branch had landed when these reports were published — the publish ran ahead of the analysis. The next publish picks the analysis up; nothing is wrong with the build itself.</p>
    <p class="meta">Static copy published with the build reports; the analysis itself lives in SonarQube.</p>"""
        return page(f"SonarQube — {project_name}", body,
                    description=f"SonarQube quality gate, badges and measures for {project_name}.")

    gate = summary.get("gate") or "NONE"
    measures = summary.get("measures") or {}
    rows = []
    labels = {
        "coverage": "Coverage (%)", "bugs": "Bugs", "vulnerabilities": "Vulnerabilities",
        "code_smells": "Code smells", "security_hotspots": "Security hotspots",
        "duplicated_lines_density": "Duplicated lines (%)", "ncloc": "Lines of code",
        "reliability_rating": "Reliability rating", "security_rating": "Security rating",
        "sqale_rating": "Maintainability rating",
    }
    for key in MEASURE_KEYS:
        if key not in measures:
            continue
        value = measures[key]
        shown = f"{value} ({rating_letter(value)})" if key.endswith("_rating") else str(value)
        rows.append(f"<tr><td>{html.escape(labels.get(key, key))}</td><td>{html.escape(shown)}</td></tr>")
    badge_imgs = "".join(
        f'<img alt="{html.escape(metric)}" src="{html.escape(metric)}.svg">'
        for metric in BADGE_METRICS if metric in (summary.get("badges") or {}))
    server_link = ""
    if sonar_server_url:
        server_link = f' <a href="{html.escape(sonar_server_url)}">Open in SonarQube</a>.'
    body = f"""{brand_header("BuildReports")}
    <h1>SonarQube — {html.escape(project_name)}</h1>
    <p>Quality gate {pill(gate_status(gate), gate)} <span class="meta">branch {html.escape(str(summary.get("branch", "")))} · commit {html.escape(str(summary.get("commit", ""))[:10])} · analysed {html.escape(str(summary.get("analysedAt", "")))}</span></p>
    <p class="badges">{badge_imgs}</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="SonarQube measures"><table><caption class="visually-hidden">SonarQube measures</caption><thead><tr><th scope="col">Measure</th><th scope="col">Value</th></tr></thead><tbody>{''.join(rows)}</tbody></table></div>
    <p class="meta">Static copy of the latest completed SonarQube analysis for this branch, published with the build reports.{server_link}</p>"""
    return page(f"SonarQube — {project_name}", body,
                    description=f"SonarQube quality gate, badges and measures for {project_name}.")


def write_sonar_site(out_dir, *, project, fetch=None, env=None):
    """Write sonar/ under out_dir. Returns (card_status, gate_label).

    No SONAR_TOKEN: SKIP card + 'not configured' badge. Fetch failure: visible
    FAIL card + explanation page (the caller still exits 0).
    """
    env = env if env is not None else os.environ
    out = pathlib.Path(out_dir)
    sonar_dir = out / "sonar"
    sonar_dir.mkdir(parents=True, exist_ok=True)
    badges_dir = out / "badges"
    token = env.get("SONAR_TOKEN") or ""
    project_name = project.get("name", "project")

    if not token:
        badges_mod.write_badge(badges_dir, "sonar", "SonarQube", "not configured", "skip")
        body = f"""{brand_header("BuildReports")}
    <h1>SonarQube — {html.escape(project_name)}</h1>
    <p>{pill("skip", "SKIP")} SONAR_TOKEN was not configured for this run, so no SonarQube summary was fetched.</p>"""
        (sonar_dir / "index.html").write_text(page(f"SonarQube — {project_name}", body), encoding="utf-8")
        (sonar_dir / "summary.json").write_text(json.dumps(
            {"gate": "SKIP", "branch": project.get("branch", ""), "commit": project.get("commit", ""),
             "analysedAt": "", "measures": {}}), encoding="utf-8")
        return "skip", "SKIP", []

    host_url = env.get("SONAR_HOST_URL") or ""
    project_key = env.get("SONAR_PROJECT_KEY") or ""
    try:
        if not host_url or not project_key:
            raise ValueError("SONAR_HOST_URL / SONAR_PROJECT_KEY not configured")
        fetched = fetch_sonar(host_url=host_url, project_key=project_key,
                              branch=project.get("branch", "Dev"), token=token,
                              badge_token=env.get("SONAR_BADGE_TOKEN") or None, fetch=fetch)
    except Exception as exc:  # visible outcome, never a silent hole
        error = f"{type(exc).__name__}: {exc}"
        if _is_not_found(exc):
            # Publish raced ahead of the analysis: not a failure.
            badges_mod.write_badge(badges_dir, "sonar", "SonarQube", "analysis pending", "skip")
            pending_summary = {"gate": "PENDING", "branch": project.get("branch", ""),
                               "commit": project.get("commit", ""), "analysedAt": "",
                               "measures": {}, "pending": True}
            (sonar_dir / "index.html").write_text(
                render_sonar_index(pending_summary, project_name=project_name), encoding="utf-8")
            (sonar_dir / "summary.json").write_text(json.dumps(
                {k: v for k, v in pending_summary.items() if k != "pending"}), encoding="utf-8")
            return "skip", "PENDING", []
        badges_mod.write_badge(badges_dir, "sonar", "SonarQube", "fetch failed", "fail")
        (sonar_dir / "index.html").write_text(
            render_sonar_index({}, project_name=project_name, error=error), encoding="utf-8")
        (sonar_dir / "summary.json").write_text(json.dumps(
            {"gate": "FAIL", "branch": project.get("branch", ""), "commit": project.get("commit", ""),
             "analysedAt": "", "measures": {}, "error": error}), encoding="utf-8")
        return "fail", "FAIL", []

    summary = {
        "gate": fetched["gate"],
        "branch": project.get("branch", ""),
        "commit": project.get("commit", ""),
        "analysedAt": fetched["analysedAt"] or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "measures": fetched["measures"],
        "badges": {metric: True for metric in fetched["badges"]},
    }
    (sonar_dir / "summary.json").write_text(json.dumps(
        {k: v for k, v in summary.items() if k != "badges"}), encoding="utf-8")
    badge_slugs = []
    for metric, svg in fetched["badges"].items():
        (sonar_dir / f"{metric}.svg").write_text(svg, encoding="utf-8")
        # The landing badge row carries the same SonarQube measure badges
        # the sonar page shows (quality gate, bugs, vulnerabilities, ...).
        (badges_dir / f"sonar-{metric}.svg").write_text(svg, encoding="utf-8")
        badge_slugs.append(f"sonar-{metric}")
    status = gate_status(fetched["gate"])
    message = {"pass": "passing", "fail": "failing"}.get(status, str(fetched["gate"]).lower())
    badges_mod.write_badge(badges_dir, "sonar", "SonarQube", message, status)
    (sonar_dir / "index.html").write_text(
        render_sonar_index(summary, project_name=project_name,
                           sonar_server_url=project.get("sonarServerUrl")),
        encoding="utf-8")
    return status, str(fetched["gate"]), badge_slugs

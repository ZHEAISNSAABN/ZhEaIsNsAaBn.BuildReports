"""Build the Sunset BuildReports site from a JSON manifest (schema v1).

Manifest:
  {"project": {"name", "slug", "version", "branch", "commit", "status", "repoUrl"},
   "reports": [{"slug", "title", "status": pass|fail|skip|info, "summary?",
                "href?" | "textFile?" | "mdFile?" | "htmlFile?"}],
   "coverage": {"percent?", "threshold": 80, "href": "coverage/"},
   "badges": [{"slug", "label", "message", "status"}]}

textFile/mdFile/htmlFile paths are relative to the manifest file; mdFile (and
a textFile ending in .md) renders as a styled HTML page instead of plain
text. Writes index.html,
per-report pages, badges/<slug>.svg|json, sonar/, 404.html, and copies the
coverage / Allure / extra directories into the site.
"""
import argparse
import html
import json
import os
import pathlib
import re
import shutil
import sys

from . import badges as badges_mod
from . import sonar as sonar_mod
from .coverage_parse import parse_coverage_percent
from .theme import brand_header, docs_url, not_found_page, page, pill, switcher

STATUSES = ("pass", "fail", "skip", "info")


def normalize_status(value, default="info"):
    value = str(value or "").strip().lower()
    mapping = {"passed": "pass", "pass": "pass", "failed": "fail", "fail": "fail",
               "skipped": "skip", "skip": "skip", "info": "info"}
    return mapping.get(value, default)


def overall_status(project, reports):
    declared = normalize_status(project.get("status"), default="")
    if declared in ("pass", "fail"):
        return declared
    if any(normalize_status(r.get("status")) == "fail" for r in reports):
        return "fail"
    return "pass"


def _copy_dir(src, dest):
    src = pathlib.Path(src)
    if not src.is_dir():
        return False
    dest = pathlib.Path(dest)
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(src, dest)
    return True


def _report_page(project_name, report, body_html):
    status = normalize_status(report.get("status"))
    title = report.get("title", report.get("slug", "Report"))
    body = f"""{brand_header("BuildReports")}
    <h1>{html.escape(title)}</h1>
    <p>{pill(status)} <span class="meta">{html.escape(project_name)}</span></p>
{body_html}
    <p><a href="../">Back to reports</a> · <a href="{docs_url(project_name)}">Documentation</a></p>"""
    description = report.get("summary") or f"{title} report for {project_name}."
    return page(f"{title} — {project_name}", body, description=description)


def _wrap_html_file(content):
    match = re.search(r"<body[^>]*>(.*)</body>", content, re.S | re.I)
    inner = match.group(1) if match else content
    return f'    <article>{inner}</article>'


def build_reports(*, manifest_path, out_dir, coverage_dir=None, coverage_file=None,
                  allure_dir=None, allure_results_dir=None, allure_version=None,
                  allure_sha256=None, extra_dirs=None, sonar_fetch=None, env=None):
    manifest_path = pathlib.Path(manifest_path)
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    base_dir = manifest_path.resolve().parent
    project = manifest.get("project") or {}
    reports = manifest.get("reports") or []
    coverage_cfg = manifest.get("coverage") or {}
    extra_badges = manifest.get("badges") or []

    name = project.get("name") or "Project"
    slug = (project.get("slug") or "project").lower()
    version = str(project.get("version") or "")
    branch = str(project.get("branch") or "Dev")
    commit = str(project.get("commit") or "")
    repo_url = project.get("repoUrl") or ""

    out = pathlib.Path(out_dir)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    badges_dir = out / "badges"
    badges_dir.mkdir()

    # Per-report pages.
    for report in reports:
        r_slug = report.get("slug") or "report"
        md_rel = report.get("mdFile") or (
            report["textFile"] if str(report.get("textFile", "")).lower().endswith(".md") else None)
        if md_rel:
            from .docsbuild import render_markdown
            text = (base_dir / md_rel).read_text(encoding="utf-8", errors="replace")
            md_html, _tokens = render_markdown(text)
            body_html = f"    <article>\n{md_html}\n    </article>"
            page_dir = out / r_slug
            page_dir.mkdir(parents=True, exist_ok=True)
            (page_dir / "index.html").write_text(_report_page(name, report, body_html), encoding="utf-8")
        elif report.get("textFile"):
            text = (base_dir / report["textFile"]).read_text(encoding="utf-8", errors="replace")
            body_html = f"    <pre>{html.escape(text)}</pre>"
            page_dir = out / r_slug
            page_dir.mkdir(parents=True, exist_ok=True)
            (page_dir / "index.html").write_text(_report_page(name, report, body_html), encoding="utf-8")
        elif report.get("htmlFile"):
            content = (base_dir / report["htmlFile"]).read_text(encoding="utf-8", errors="replace")
            page_dir = out / r_slug
            page_dir.mkdir(parents=True, exist_ok=True)
            (page_dir / "index.html").write_text(
                _report_page(name, report, _wrap_html_file(content)), encoding="utf-8")

    # Coverage: manifest percent wins, else parse the coverage file.
    threshold = float(coverage_cfg.get("threshold", 80))
    coverage_href = coverage_cfg.get("href") or "coverage/"
    percent = coverage_cfg.get("percent")
    if percent is None and coverage_file:
        percent = parse_coverage_percent(coverage_file)
    percent = float(percent) if percent is not None else None
    coverage_copied = _copy_dir(coverage_dir, out / "coverage") if coverage_dir else False

    # Allure: pre-generated dir, or generate from results.
    allure_present = False
    if allure_dir:
        allure_present = _copy_dir(allure_dir, out / "allure")
    if allure_results_dir and allure_version:
        from .allure_gen import generate_allure
        generate_allure(allure_results_dir, out / "allure",
                        version=allure_version, sha256=allure_sha256)
        allure_present = True

    # Extra directories (slug=dir).
    for item in extra_dirs or []:
        extra_slug, _, extra_path = item.partition("=")
        if extra_slug and extra_path:
            _copy_dir(extra_path, out / extra_slug)

    # Sonar static summary (SKIP without a token, visible FAIL on fetch error).
    sonar_status, sonar_gate, sonar_badge_slugs = sonar_mod.write_sonar_site(
        out, project={**project, "branch": branch, "commit": commit},
        fetch=sonar_fetch, env=env)

    # Badges: gate always, coverage when known, Sonar (written above), manifest extras.
    gate = overall_status(project, reports)
    badges_mod.write_badge(badges_dir, "gate", "gate", "passing" if gate == "pass" else "failing", gate)
    badge_slugs = ["gate"]
    if percent is not None:
        badges_mod.write_badge(badges_dir, "coverage", "coverage", f"{percent:.0f}%",
                               "pass" if percent >= threshold else "fail")
        badge_slugs.append("coverage")
    badge_slugs.append("sonar")
    badge_slugs.extend(sonar_badge_slugs)
    for badge in extra_badges:
        badges_mod.write_badge(badges_dir, badge["slug"], badge.get("label", badge["slug"]),
                               badge.get("message", ""), normalize_status(badge.get("status")),
                               icon=badge.get("icon"))
        badge_slugs.append(badge["slug"])

    # Cards.
    cards = []
    for report in reports:
        r_slug = report.get("slug") or "report"
        status = normalize_status(report.get("status"))
        href = report.get("href")
        if not href and (report.get("textFile") or report.get("mdFile") or report.get("htmlFile")):
            href = f"{r_slug}/"
        title = html.escape(report.get("title", r_slug))
        summary = report.get("summary") or ""
        summary_html = f'<span class="summary">{html.escape(summary)}</span>' if summary else ""
        inner = f"<strong>{title}</strong> {pill(status)}{summary_html}"
        if href:
            cards.append(f'      <li><a class="card" href="{html.escape(href)}">{inner}</a></li>')
        else:
            cards.append(f'      <li><div class="card">{inner}</div></li>')

    if percent is not None:
        cov_status = "pass" if percent >= threshold else "fail"
        cov_inner = (f"<strong>Coverage</strong> {pill(cov_status, f'{percent:.1f}%')}"
                     f'<span class="summary">Line coverage, threshold {threshold:.0f}%</span>')
    else:
        cov_inner = (f"<strong>Coverage</strong> {pill('skip', 'not run')}"
                     '<span class="summary">No coverage result in this run</span>')
    if coverage_copied or (percent is not None and not coverage_href.startswith("http")):
        cards.append(f'      <li><a class="card" href="{html.escape(coverage_href)}">{cov_inner}</a></li>')
    else:
        cards.append(f'      <li><div class="card">{cov_inner}</div></li>')

    sonar_label = {"skip": "not configured", "fail": "fetch failed"}.get(sonar_status, sonar_gate)
    cards.append(
        f'      <li><a class="card" href="sonar/"><strong>SonarQube</strong> {pill(sonar_status, sonar_label)}'
        '<span class="summary">Quality gate, badges and measures of the analysed commit</span></a></li>')

    if allure_present:
        cards.append(
            '      <li><a class="card" href="allure/"><strong>Allure</strong> '
            f'{pill("info", "test report")}<span class="summary">Allure test report for this run</span></a></li>')

    cards.append(
        f'      <li><a class="card" href="{docs_url(name)}"><strong>Documentation</strong> '
        f'{pill("info", "docs")}<span class="summary">Guides and API reference for {html.escape(name)}</span></a></li>')

    badge_row = "".join(f'<img alt="{html.escape(s)}" src="badges/{html.escape(s)}.svg">' for s in badge_slugs)
    meta_bits = []
    if version:
        meta_bits.append(f"Version {html.escape(version)}")
    meta_bits.append(f"branch {html.escape(branch)}")
    if commit:
        meta_bits.append(f"commit {html.escape(commit[:10])}")
    meta_bits.append(f"status {html.escape(str(project.get('status') or gate))}")
    footer = f'    <footer>Source and CI runs: <a href="{html.escape(repo_url)}">GitHub</a></footer>' if repo_url else ""
    body = f"""{brand_header("BuildReports")}
    <h1>{html.escape(name)}</h1>
    <p class="lede">Build reports from the latest <code>{html.escape(branch)}</code> run.</p>
    <p class="badges">{badge_row}</p>
{switcher(f"https://hassanragai.dev/BuildReports/{slug}", all_href="https://hassanragai.dev/BuildReports/")}
    <p class="meta">{' · '.join(meta_bits)}</p>
    <ul class="cards">
{chr(10).join(cards)}
    </ul>
{footer}"""
    (out / "index.html").write_text(page(
        f"{name} reports", body,
        description=f"Build reports for {name}: unit tests, coverage and SonarQube "
                    f"results for the latest {branch} run."), encoding="utf-8")
    (out / "404.html").write_text(not_found_page("BuildReports"), encoding="utf-8")

    result = {"site-dir": str(out),
              "coverage-percent": f"{percent:.1f}" if percent is not None else "",
              "sonar-gate": sonar_gate}
    for key, value in result.items():
        print(f"{key}={value}")
    github_output = os.environ.get("GITHUB_OUTPUT")
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            for key, value in result.items():
                fh.write(f"{key}={value}\n")
    return result


def add_arguments(parser):
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out", required=True)
    parser.add_argument("--coverage-dir", default=None)
    parser.add_argument("--coverage-file", default=None)
    parser.add_argument("--allure-dir", default=None)
    parser.add_argument("--allure-results-dir", default=None)
    parser.add_argument("--allure-version", default=None)
    parser.add_argument("--allure-sha256", default=None)
    parser.add_argument("--extra-dir", action="append", default=[], metavar="slug=DIR")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="zhpublish reports")
    add_arguments(parser)
    args = parser.parse_args(argv)
    build_reports(manifest_path=args.manifest, out_dir=args.out,
                  coverage_dir=args.coverage_dir, coverage_file=args.coverage_file,
                  allure_dir=args.allure_dir, allure_results_dir=args.allure_results_dir,
                  allure_version=args.allure_version, allure_sha256=args.allure_sha256,
                  extra_dirs=args.extra_dir)
    return 0


if __name__ == "__main__":
    sys.exit(main())

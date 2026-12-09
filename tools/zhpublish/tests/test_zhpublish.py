"""Unit tests for zhpublish (badges, coverage, facts, docs, sonar, reports)."""
import json
import pathlib
import shutil
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from zhpublish import badges, coverage_parse, docsbuild, enhance, facts, reports, sonar, theme  # noqa: E402

FIXTURES = pathlib.Path(__file__).resolve().parent / "fixtures"


class BadgeTests(unittest.TestCase):
    def test_svg_and_json(self):
        svg = badges.badge_svg("coverage", "88%", "pass")
        self.assertIn("#1a7f37", svg)
        self.assertIn("coverage: 88%", svg)
        data = badges.badge_json("coverage", "88%", "fail")
        self.assertEqual(data, {"schemaVersion": 1, "label": "coverage",
                                "message": "88%", "color": "#cf222e"})

    def test_brand_icon_and_status_glyphs(self):
        svg = badges.badge_svg("SlopThreshold", "260 rules", "info", icon="brand")
        self.assertIn("zh-sunset", svg)
        self.assertIn("#FBBF24", svg)
        self.assertIn("#FB7185", svg)
        plain = badges.badge_svg("SlopThreshold", "260 rules", "info")
        self.assertNotIn("zh-sunset", plain)
        passing = badges.badge_svg("gate", "passing", "pass")
        self.assertIn("M1.5 5.5", passing)  # check glyph
        failing = badges.badge_svg("gate", "failing", "fail")
        self.assertIn("M2 2 L8 8", failing)  # cross glyph
        info = badges.badge_svg("version", "v2.1.0", "info")
        self.assertNotIn("M1.5 5.5", info)
        self.assertNotIn("M2 2 L8 8", info)

    def test_write_badge_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            badges.write_badge(tmp, "gate", "gate", "passing", "pass")
            self.assertTrue((pathlib.Path(tmp) / "gate.svg").exists())
            written = json.loads((pathlib.Path(tmp) / "gate.json").read_text())
            self.assertEqual(written["color"], "#1a7f37")


class CoverageTests(unittest.TestCase):
    def test_coveragepy_json(self):
        self.assertEqual(coverage_parse.parse_coverage_percent(FIXTURES / "coverage-coveragepy.json"), 87.5)

    def test_cobertura_xml(self):
        self.assertEqual(coverage_parse.parse_coverage_percent(FIXTURES / "coverage-cobertura.xml"), 62.5)

    def test_opencover_xml(self):
        self.assertEqual(coverage_parse.parse_coverage_percent(FIXTURES / "coverage-opencover.xml"), 92.0)

    def test_missing_file(self):
        self.assertIsNone(coverage_parse.parse_coverage_percent(FIXTURES / "nope.json"))


class FactsTests(unittest.TestCase):
    def test_dashify(self):
        self.assertEqual(facts.dashify("0.9.0"), "0-9-0")
        self.assertEqual(facts.dashify("1.2.3"), "1-2-3")

    def test_reports_dev_origin_and_legacy(self):
        result = facts.compute_facts(
            registry="reports", slug="essentials", pages_project="zheaisnsaabn-reports-essentials",
            branch="Dev", version="0.9.0", status="passed", name="ZhEaIsNsAaBn.Essentials",
            commit="abc123", legacy_key=True, updated_at="2026-12-02T00:00:00Z")
        self.assertEqual(result["origin"], "https://zheaisnsaabn-reports-essentials.pages.dev")
        self.assertEqual(result["branch-key"], "project:essentials:dev")
        self.assertEqual(result["legacy-key"], "project:essentials")
        self.assertEqual(result["version-branch"], "v-0-9-0")
        self.assertEqual(result["has-version"], "false")
        self.assertEqual(result["_branch_value"]["branch"], "Dev")
        self.assertEqual(result["_legacy_value"], result["_branch_value"])

    def test_reports_prod_version(self):
        result = facts.compute_facts(
            registry="reports", slug="essentials", pages_project="zheaisnsaabn-reports-essentials",
            branch="Prod", version="0.9.0", status="passed", name="ZhEaIsNsAaBn.Essentials",
            commit="abc123", legacy_key=True, updated_at="2026-12-02T00:00:00Z")
        self.assertEqual(result["origin"], "https://prod.zheaisnsaabn-reports-essentials.pages.dev")
        self.assertEqual(result["version-key"], "project:essentials:prod:0.9.0")
        self.assertEqual(result["version-origin"], "https://v-0-9-0.zheaisnsaabn-reports-essentials.pages.dev")
        self.assertEqual(result["legacy-key"], "")
        self.assertEqual(result["_version_value"]["branch"], "Prod")
        self.assertEqual(result["_version_value"]["origin"], result["version-origin"])

    def test_docs_pkg(self):
        result = facts.compute_facts(
            registry="docs-pkg", slug="layerresponse", pages_project="zheaisnsaabn-docs-layerresponse",
            branch="Prod", version="0.9.0", status="passed", name="ZhEaIsNsAaBn.LayerResponse",
            package="LayerResponse", commit="abc123", updated_at="2026-12-02T00:00:00Z")
        self.assertEqual(result["branch-key"], "docs:pkg:layerresponse:prod")
        self.assertNotIn("repo", result["_branch_value"])

    def test_docs_pkg_repo_keys(self):
        result = facts.compute_facts(
            registry="docs-pkg", slug="layerresponse", pages_project="zheaisnsaabn-docs-layerresponse",
            branch="Prod", version="0.9.0", status="passed", name="ZhEaIsNsAaBn.LayerResponse",
            commit="abc", package="LayerResponse", repo="essentials", repo_name="ZhEaIsNsAaBn.Essentials")
        self.assertEqual(result["branch-key"], "docs:repo:essentials:pkg:layerresponse:prod")
        self.assertEqual(result["version-key"], "docs:repo:essentials:pkg:layerresponse:prod:0.9.0")
        self.assertEqual(result["_branch_value"]["repo"], "essentials")
        self.assertEqual(result["_branch_value"]["repoName"], "ZhEaIsNsAaBn.Essentials")
        self.assertEqual(result["version-branch"], "v-layerresponse-0-9-0")
        self.assertEqual(result["version-origin"],
                         "https://v-layerresponse-0-9-0.zheaisnsaabn-docs-layerresponse.pages.dev")
        self.assertEqual(result["_branch_value"]["package"], "LayerResponse")

    def test_docs_pkg_description(self):
        result = facts.compute_facts(
            registry="docs-pkg", slug="slopthreshold", pages_project="zheaisnsaabn-docs-slopthreshold",
            branch="Dev", version="2.1.0", status="passed", name="ZhEaIsNsAaBn.SlopThreshold",
            commit="abc123", package="SlopThreshold", description="The threshold slop doesn't cross.")
        self.assertEqual(result["_branch_value"]["description"], "The threshold slop doesn't cross.")
        result = facts.compute_facts(
            registry="docs-pkg", slug="slopthreshold", pages_project="zheaisnsaabn-docs-slopthreshold",
            branch="Prod", version="2.1.0", status="passed", name="ZhEaIsNsAaBn.SlopThreshold",
            commit="abc123", package="SlopThreshold", description="The threshold slop doesn't cross.")
        self.assertEqual(result["_version_value"]["description"], "The threshold slop doesn't cross.")
        result = facts.compute_facts(
            registry="docs-pkg", slug="slopthreshold", pages_project="zheaisnsaabn-docs-slopthreshold",
            branch="Dev", version="2.1.0", status="passed", name="ZhEaIsNsAaBn.SlopThreshold",
            commit="abc123", package="SlopThreshold")
        self.assertNotIn("description", result["_branch_value"])

    def test_docs_hub_no_version(self):
        result = facts.compute_facts(
            registry="docs-hub", slug="docs", pages_project="zheaisnsaabn-docs",
            branch="Prod", version="0.9.0", status="passed", name="Documentations",
            commit="abc123", updated_at="2026-12-02T00:00:00Z")
        self.assertEqual(result["branch-key"], "docs:prod")
        self.assertEqual(result["has-version"], "false")
        self.assertNotIn("package", result["_branch_value"])

    def test_uat_origin(self):
        result = facts.compute_facts(
            registry="reports", slug="sample", pages_project="proj", branch="UAT",
            version="1.0.0", status="failed", name="Sample", commit="abc123")
        self.assertEqual(result["origin"], "https://uat.proj.pages.dev")
        self.assertEqual(result["branch-key"], "project:sample:uat")


class DocsTests(unittest.TestCase):
    def test_rewrite_md_link(self):
        self.assertEqual(docsbuild.rewrite_md_link("guide/page.md"), "guide/page.html")
        self.assertEqual(docsbuild.rewrite_md_link("guide/page.md#sec"), "guide/page.html#sec")
        self.assertEqual(docsbuild.rewrite_md_link("../index.md"), "../index.html")
        self.assertEqual(docsbuild.rewrite_md_link("README.md"), "index.html")
        self.assertEqual(docsbuild.rewrite_md_link("https://example.com/x.md"), "https://example.com/x.md")
        self.assertEqual(docsbuild.rewrite_md_link("#anchor"), "#anchor")
        self.assertEqual(docsbuild.rewrite_md_link("image.png"), "image.png")

    def test_rtl_detection(self):
        self.assertTrue(docsbuild.is_rtl("هذه صفحة عربية للاختبار"))
        self.assertFalse(docsbuild.is_rtl("plain english text"))
        self.assertFalse(docsbuild.is_rtl("12345"))

    def test_alert_preprocess(self):
        html_text, _ = docsbuild.render_markdown("> [!WARNING]\n> Careful **now**.\n")
        self.assertIn('class="admonition warning"', html_text)
        self.assertIn("<strong>now</strong>", html_text)

    def test_enhance_html_tables_and_images(self):
        html_text, _ = docsbuild.render_markdown(
            "| A | B |\n|---|---|\n| 1 | 2 |\n\n![alt](img.png)\n")
        self.assertIn('class="table-wrap" tabindex="0" role="region"', html_text)
        self.assertIn('<th scope="col">', html_text)
        self.assertIn('loading="lazy" decoding="async"', html_text)

    def test_page_shell_accessibility(self):
        from zhpublish import theme
        page = theme.page("T", "<h1>Hi</h1>")
        self.assertIn('class="skip-link" href="#content"', page)
        self.assertIn('<main id="content" tabindex="-1">', page)
        self.assertIn("copy-btn", page)
        self.assertIn("@media print", page)
        self.assertIn("#1a7f37", page)
        self.assertNotIn("#2ea44f", page)

    def test_page_meta_description(self):
        with_desc = theme.page("T", "<h1>Hi</h1>", description="A sample page.")
        self.assertIn('<meta name="description" content="A sample page.">', with_desc)
        without = theme.page("T", "<h1>Hi</h1>")
        self.assertNotIn('name="description"', without)

    def test_brand_header_cross_navigation(self):
        reports_header = theme.brand_header("BuildReports")
        self.assertIn('class="cross-nav"', reports_header)
        self.assertIn('<a href="https://hassanragai.dev/BuildReports/" aria-current="page">Build reports</a>',
                      reports_header)
        self.assertIn('<a href="https://hassanragai.dev/Documentations/">Documentations</a>',
                      reports_header)
        docs_header = theme.brand_header("Documentations")
        self.assertIn('<a href="https://hassanragai.dev/Documentations/" aria-current="page">Documentations</a>',
                      docs_header)
        self.assertIn('<a href="https://hassanragai.dev/BuildReports/">Build reports</a>', docs_header)

    def test_docs_and_reports_urls(self):
        self.assertEqual(theme.docs_url("ZhEaIsNsAaBn.LayerResponse"),
                         "https://hassanragai.dev/Documentations/LayerResponse/")
        self.assertEqual(theme.docs_url("Something else"), theme.DOCS_HUB)
        self.assertEqual(theme.reports_url("SlopThreshold"),
                         "https://hassanragai.dev/BuildReports/slopthreshold/")
        self.assertEqual(theme.reports_url(""), theme.REPORTS_HUB)

    def test_duplicate_h1_dropped(self):
        html_text, tokens = docsbuild.render_markdown(
            "# My Title\n\nIntro paragraph that is long enough to describe.\n\n## Section\n\nBody.\n")
        html_text, tokens = docsbuild.drop_duplicate_h1(html_text, tokens, "My Title")
        self.assertNotIn("<h1", html_text)
        toc = docsbuild.toc_html(tokens)
        self.assertIn("Section", toc)
        self.assertNotIn("My Title", toc)
        kept_html, _ = docsbuild.drop_duplicate_h1(
            *docsbuild.render_markdown("# Other\n\nText.\n"), "My Title")
        self.assertIn("<h1", kept_html)

    def test_toc_yml_parse(self):
        nodes = docsbuild.parse_toc_yml((FIXTURES / "sample-docs" / "toc.yml").read_text())
        self.assertEqual(nodes[0]["name"], "Home")
        self.assertEqual(nodes[1]["items"][0]["href"], "guide/getting-started.md")

    def test_build_docs_with_toc(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / "site"
            docsbuild.build_docs(src_dir=FIXTURES / "sample-docs", out_dir=out,
                                 title="Sample docs", branch="Dev", commit="abc1234def")
            index = (out / "index.html").read_text()
            self.assertIn('href="guide/getting-started.html"', index)
            self.assertIn('class="admonition note"', index)
            self.assertIn("codehilite", index)
            # MWG pass: one H1 only, meta description, cross-navigation.
            self.assertEqual(index.count("<h1>"), 1)
            self.assertIn('<meta name="description"', index)
            self.assertIn('class="cross-nav"', index)
            self.assertIn('href="https://hassanragai.dev/BuildReports/">Build reports</a>', index)
            search = json.loads((out / "search.json").read_text())
            self.assertEqual(len(search), 4)
            self.assertTrue(all(set(e) == {"title", "url", "headings", "text"} for e in search))
            arabic = (out / "arabic.html").read_text()
            self.assertIn('lang="ar" dir="rtl"', arabic)
            self.assertIn("direction: ltr", arabic)
            self.assertTrue((out / "search.html").exists())
            self.assertTrue((out / "404.html").exists())

    def test_frontmatter_order_nav(self):
        with tempfile.TemporaryDirectory() as tmp:
            src = pathlib.Path(tmp) / "src"
            shutil.copytree(FIXTURES / "sample-docs", src)
            (src / "toc.yml").unlink()
            out = pathlib.Path(tmp) / "site"
            docsbuild.build_docs(src_dir=src, out_dir=out, title="Sample docs",
                                 branch="Dev", commit="abc1234def")
            index = (out / "index.html").read_text()
            nav = index[index.index('class="sidebar"'):]
            self.assertLess(nav.index("Advanced"), nav.index("Getting started"))


def _fixture_fetch(url, token):
    if "qualitygates" in url:
        return json.dumps({"projectStatus": {"status": "OK"}}).encode()
    if "measures/component" in url:
        return json.dumps({"component": {"analysisDate": "2026-12-02T10:00:00+0000", "measures": [
            {"metric": "coverage", "value": "87.5"}, {"metric": "bugs", "value": "0"},
            {"metric": "vulnerabilities", "value": "0"}, {"metric": "code_smells", "value": "3"},
            {"metric": "security_hotspots", "value": "0"},
            {"metric": "duplicated_lines_density", "value": "1.2"}, {"metric": "ncloc", "value": "1234"},
            {"metric": "reliability_rating", "value": "1.0"}, {"metric": "security_rating", "value": "1.0"},
            {"metric": "sqale_rating", "value": "2.0"}]}}).encode()
    return b"<svg>badge</svg>"


class SonarTests(unittest.TestCase):
    def test_rating_letter(self):
        self.assertEqual(sonar.rating_letter("1.0"), "A")
        self.assertEqual(sonar.rating_letter("5.0"), "E")
        self.assertEqual(sonar.rating_letter("x"), "?")

    def test_fetch_and_render(self):
        fetched = sonar.fetch_sonar(host_url="https://sonar.example", project_key="proj",
                                    branch="Dev", token="t", fetch=_fixture_fetch)
        self.assertEqual(fetched["gate"], "OK")
        self.assertEqual(fetched["measures"]["coverage"], "87.5")
        summary = {"gate": "OK", "branch": "Dev", "commit": "abc1234def",
                   "analysedAt": fetched["analysedAt"], "measures": fetched["measures"],
                   "badges": fetched["badges"]}
        html_text = sonar.render_sonar_index(summary, project_name="Sample")
        self.assertIn("pill pass", html_text)
        self.assertIn("1.0 (A)", html_text)
        self.assertIn("2.0 (B)", html_text)
        self.assertNotIn("sonar.example", html_text)

    def test_write_site_skip_without_token(self):
        with tempfile.TemporaryDirectory() as tmp:
            status, gate, slugs = sonar.write_sonar_site(
                tmp, project={"name": "Sample", "branch": "Dev", "commit": "abc"}, env={})
            self.assertEqual((status, gate), ("skip", "SKIP"))
            badge = json.loads((pathlib.Path(tmp) / "badges" / "sonar.json").read_text())
            self.assertEqual(badge["message"], "not configured")

    def test_write_site_fetch_failure_is_visible_fail(self):
        def boom(url, token):
            raise RuntimeError("connection refused")
        with tempfile.TemporaryDirectory() as tmp:
            status, gate, slugs = sonar.write_sonar_site(
                tmp, project={"name": "Sample", "branch": "Dev", "commit": "abc"},
                fetch=boom, env={"SONAR_TOKEN": "secret-token", "SONAR_HOST_URL": "https://sonar.example",
                                 "SONAR_PROJECT_KEY": "proj"})
            self.assertEqual((status, gate), ("fail", "FAIL"))
            page_text = (pathlib.Path(tmp) / "sonar" / "index.html").read_text()
            self.assertIn("could not be fetched", page_text)
            self.assertNotIn("secret-token", page_text)


class ReportsTests(unittest.TestCase):
    def test_sonar_measure_badges_join_the_landing_row(self):
        fake = {"gate": "OK", "measures": {"coverage": "91.0"},
                "analysedAt": "2026-12-02T00:00:00Z",
                "badges": {"alert_status": "<svg>gate</svg>", "bugs": "<svg>bugs</svg>"}}

        def fake_fetch(**kwargs):
            return fake

        original = sonar.fetch_sonar
        sonar.fetch_sonar = fake_fetch
        try:
            with tempfile.TemporaryDirectory() as tmp:
                out = pathlib.Path(tmp) / "site"
                reports.build_reports(
                    manifest_path=FIXTURES / "sample-manifest.json", out_dir=out,
                    env={"SONAR_TOKEN": "t", "SONAR_HOST_URL": "https://sonar.example",
                         "SONAR_PROJECT_KEY": "k"})
                landing = (out / "index.html").read_text(encoding="utf-8")
                self.assertIn("badges/sonar-alert_status.svg", landing)
                self.assertIn("badges/sonar-bugs.svg", landing)
                self.assertEqual((out / "badges" / "sonar-bugs.svg").read_text(encoding="utf-8"),
                                 "<svg>bugs</svg>")
        finally:
            sonar.fetch_sonar = original

    def test_build_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = pathlib.Path(tmp) / "site"
            result = reports.build_reports(
                manifest_path=FIXTURES / "sample-manifest.json", out_dir=out,
                coverage_file=FIXTURES / "coverage-coveragepy.json", env={})
            self.assertEqual(result["coverage-percent"], "87.5")
            self.assertEqual(result["sonar-gate"], "SKIP")
            index = (out / "index.html").read_text()
            self.assertIn("ZhEaIsNsAaBn.Sample", index)
            self.assertIn("https://hassanragai.dev/BuildReports/sample/dev/", index)
            self.assertIn("All versions", index)
            self.assertIn('pill pass', index)
            self.assertIn('pill fail', index)
            self.assertIn("87.5%", index)
            self.assertIn("badges/gate.svg", index)
            # MWG pass: meta description, cross-navigation, Documentation card.
            self.assertIn('<meta name="description" content="Build reports for ZhEaIsNsAaBn.Sample', index)
            self.assertIn('class="cross-nav"', index)
            self.assertIn('href="https://hassanragai.dev/Documentations/Sample/"', index)
            self.assertIn("<strong>Documentation</strong>", index)
            self.assertTrue((out / "badges" / "coverage.json").exists())
            self.assertTrue((out / "404.html").exists())
            lint = (out / "lint" / "index.html").read_text()
            self.assertIn("&lt;b&gt;not html&lt;/b&gt;", lint)
            gate = json.loads((out / "badges" / "gate.json").read_text())
            self.assertEqual(gate["message"], "passing")

    def test_md_report_renders_html(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = pathlib.Path(tmp)
            (tmp / "metrics.md").write_text((FIXTURES / "metrics.md").read_text())
            manifest = {"project": {"name": "ZhEaIsNsAaBn.Sample", "slug": "sample",
                                    "branch": "Dev", "commit": "abc1234", "status": "passed"},
                        "reports": [{"slug": "metrics", "title": "Metrics", "status": "pass",
                                     "mdFile": "metrics.md"}]}
            mpath = tmp / "manifest.json"
            mpath.write_text(json.dumps(manifest))
            out = tmp / "site"
            reports.build_reports(manifest_path=mpath, out_dir=out, env={})
            page_html = (out / "metrics" / "index.html").read_text()
            self.assertIn("<table>", page_html)
            self.assertIn("S3776", page_html)
            self.assertIn('href="guide.html"', page_html)
            self.assertNotIn("<pre>", page_html)

    def test_overall_status_from_reports(self):
        self.assertEqual(reports.overall_status({}, [{"status": "fail"}]), "fail")
        self.assertEqual(reports.overall_status({"status": "failed"}, []), "fail")
        self.assertEqual(reports.overall_status({}, [{"status": "pass"}]), "pass")


DOCFX_PAGE = """<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta http-equiv="X-UA-Compatible" content="IE=edge,chrome=1">
<title>ZhEaIsNsAaBn — Documentations | ZhEaIsNsAaBn — Documentations </title>
<meta name="viewport" content="width=device-width">
<meta name="title" content="ZhEaIsNsAaBn — Documentations | ZhEaIsNsAaBn — Documentations ">
</head>
<body data-spy="scroll" data-target="#affix" data-offset="120">
<nav id="autocollapse" class="navbar navbar-inverse ng-scope" role="navigation">
<div class="collapse navbar-collapse" id="navbar">
<form class="navbar-form navbar-right" role="search" id="search"></form>
</div>
</nav>
<article class="content wrap" id="_content" data-uid="Sample">
<h1>Sample</h1>
<p>The result of a fallible operation that returns a value: success with Result, or failure with Errors.</p>
<table class="table table-bordered table-condensed">
<thead><tr><th>Name</th><th>Description</th></tr></thead>
<tbody><tr><td>Value</td><td>The carried value.</td></tr></tbody>
</table>
<table class="table"><tr><th>Key</th></tr><tr><td>1</td></tr></table>
</article>
<footer><div class="footer">Generated by DocFX</div></footer>
</body>
</html>
"""


class EnhanceTests(unittest.TestCase):
    def test_docfx_page_enhanced(self):
        out = enhance.enhance_html_text(DOCFX_PAGE, reports_url="https://hassanragai.dev/BuildReports/sample/")
        self.assertIn('<html lang="en">', out)
        self.assertNotIn("X-UA-Compatible", out)
        self.assertIn('content="width=device-width, initial-scale=1, viewport-fit=cover"', out)
        self.assertIn('<meta name="theme-color" content="#15121A">', out)
        self.assertIn("<title>ZhEaIsNsAaBn — Documentations</title>", out)
        self.assertIn('content="ZhEaIsNsAaBn — Documentations"', out)
        self.assertIn('<meta name="description" content="The result of a fallible operation', out)
        self.assertNotIn("data-spy", out)
        self.assertIn('class="skip-link" href="#_content"', out)
        self.assertIn('id="_content" tabindex="-1" role="main"', out)
        # Plain link after the search form, never a navbar-nav list: DocFX's
        # JS skips building its level-1 navbar when a <ul> leads #navbar.
        self.assertIn('<a class="zh-cross-nav" href="https://hassanragai.dev/BuildReports/sample/">Build reports</a>', out)
        self.assertNotIn("navbar-nav zh-cross-nav", out)
        self.assertLess(out.index("</form>"), out.index("zh-cross-nav"))
        self.assertEqual(out.count('class="table-wrap"'), 2)
        self.assertIn('<th scope="col">Name</th>', out)
        self.assertIn('<th scope="col">Key</th>', out)

    def test_enhance_idempotent_and_skips_fragments(self):
        once = enhance.enhance_html_text(DOCFX_PAGE)
        twice = enhance.enhance_html_text(once)
        self.assertEqual(once, twice)
        fragment = '<div class="toc"><ul><li>Home</li></ul></div>'
        self.assertEqual(enhance.enhance_html_text(fragment), fragment)

    def test_enhance_site_styles_toc_fragment(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp)
            (root / "index.html").write_text(DOCFX_PAGE)
            (root / "toc.html").write_text("<div>toc</div>")
            api = root / "api" / "Ns"
            api.mkdir(parents=True)
            (api / "toc.html").write_text("<div>api toc</div>")
            changed = enhance.enhance_site(root)
            self.assertEqual(changed, 3)
            # Fragments gain stylesheet links (standalone visits render
            # styled) but no page enhancements.
            toc = (root / "toc.html").read_text()
            self.assertIn('href="styles/main.css"', toc)
            self.assertIn("<div>toc</div>", toc)
            self.assertNotIn("skip-link", toc)
            self.assertIn('href="../../styles/main.css"', (api / "toc.html").read_text())
            # Idempotent: a second pass changes nothing.
            self.assertEqual(enhance.enhance_site(root), 0)


if __name__ == "__main__":
    unittest.main()


class DedupTitleTests(unittest.TestCase):
    def test_dedup_em_dash_title(self):
        from zhpublish.enhance import _dedup_title
        self.assertEqual(
            _dedup_title("ZhEaIsNsAaBn — Documentations — ZhEaIsNsAaBn — Documentations"),
            "ZhEaIsNsAaBn — Documentations")
        self.assertEqual(_dedup_title("Class Error | ZhEaIsNsAaBn - LayerResponse"),
                         "Class Error | ZhEaIsNsAaBn - LayerResponse")


class TitleKeyTests(unittest.TestCase):
    def test_title_key_ignores_punctuation(self):
        from zhpublish.docsbuild import _title_key
        self.assertEqual(_title_key("ZhEaIsNsAaBn SlopThreshold"),
                         _title_key("ZhEaIsNsAaBn.SlopThreshold"))
        self.assertNotEqual(_title_key("Style Guide"),
                            _title_key("ZhEaIsNsAaBn.SlopThreshold"))


class SonarPendingTests(unittest.TestCase):
    def test_sonar_pending_on_404(self):
        import urllib.error
        def not_found(url, token):
            raise urllib.error.HTTPError(url, 404, "Not Found", None, None)
        with tempfile.TemporaryDirectory() as tmp:
            status, gate, slugs = sonar.write_sonar_site(
                tmp, project={"name": "Sample", "branch": "Dev", "commit": "abc123"},
                fetch=not_found,
                env={"SONAR_TOKEN": "t", "SONAR_HOST_URL": "https://sonar.example",
                     "SONAR_PROJECT_KEY": "proj"})
            self.assertEqual((status, gate), ("skip", "PENDING"))
            page_text = (pathlib.Path(tmp) / "sonar" / "index.html").read_text()
            self.assertIn("PENDING", page_text)
            self.assertIn("next publish picks the analysis up", page_text)
            badge = json.loads((pathlib.Path(tmp) / "badges" / "sonar.json").read_text())
            self.assertEqual(badge["message"], "analysis pending")

    def test_sonar_partial_fetch_keeps_gate(self):
        import urllib.error
        def flaky(url, token):
            if "qualitygates" in url:
                return json.dumps({"projectStatus": {"status": "OK"}}).encode()
            raise urllib.error.HTTPError(url, 404, "Not Found", None, None)
        fetched = sonar.fetch_sonar(host_url="https://sonar.example", project_key="proj",
                                    branch="Dev", token="t", fetch=flaky)
        self.assertEqual(fetched["gate"], "OK")
        self.assertEqual(fetched["measures"], {})
        self.assertTrue(fetched["warnings"])

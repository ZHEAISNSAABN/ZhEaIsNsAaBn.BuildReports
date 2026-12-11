import json
import pathlib
import tempfile
import unittest

from pr_comment import _codeql_summary, _reports_of, render_comment


class ReportsOfTests(unittest.TestCase):
    def test_reports_array_wins(self):
        manifest = {"reports": [{"slug": "a", "status": "pass"}],
                    "zh_status": "fail"}
        self.assertEqual(_reports_of(manifest), manifest["reports"])

    def test_aggregate_fallback_row(self):
        manifest = {"zh_status": "fail", "zh_message": "3 errors"}
        reports = _reports_of(manifest)
        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0]["status"], "fail")
        self.assertEqual(reports[0]["summary"], "3 errors")

    def test_no_reports_no_aggregate(self):
        self.assertEqual(_reports_of({}), [])


class RenderTests(unittest.TestCase):
    def test_failing_report_fails_gate(self):
        manifest = {"project": {"commit": "abcdef012345", "version": "2.3.3"},
                    "reports": [{"slug": "chars", "title": "Characters",
                                 "status": "fail", "summary": "1 error"}]}
        body = render_comment(manifest)
        self.assertIn("Gate failing", body)
        self.assertIn("Characters", body)

    def test_aggregate_manifest_renders(self):
        manifest = {"project": {"commit": "abcdef012345", "version": "2.3.0"},
                    "zh_status": "pass", "zh_message": "all green"}
        body = render_comment(manifest)
        self.assertIn("Gate passing", body)
        self.assertIn("zh gate", body)


class CodeqlSummaryTests(unittest.TestCase):
    def test_counts_levels(self):
        sarif = {"runs": [{"results": [{"level": "error"}, {"level": "warning"},
                                       {"level": "warning"}, {}]}]}
        p = pathlib.Path(tempfile.mkdtemp()) / "r.sarif"
        p.write_text(json.dumps(sarif), encoding="utf-8")
        line, errors = _codeql_summary(str(p))
        self.assertEqual(errors, 1)
        self.assertIn("4 result(s)", line)

    def test_missing_sarif(self):
        self.assertIsNone(_codeql_summary(""))
        self.assertIsNone(_codeql_summary("/nonexistent/r.sarif"))


if __name__ == "__main__":
    unittest.main()

"""zhpublish CLI: python3 -m zhpublish <reports|docs|facts> ..."""
import argparse
import sys

from . import docsbuild, facts, reports


def main(argv=None):
    parser = argparse.ArgumentParser(prog="zhpublish")
    sub = parser.add_subparsers(dest="command", required=True)
    reports.add_arguments(sub.add_parser("reports", help="build the BuildReports site"))
    docsbuild.add_arguments(sub.add_parser("docs", help="build a documentation site"))
    facts.add_arguments(sub.add_parser("facts", help="compute registry facts"))
    args = parser.parse_args(argv)
    if args.command == "reports":
        reports.build_reports(
            manifest_path=args.manifest, out_dir=args.out,
            coverage_dir=args.coverage_dir, coverage_file=args.coverage_file,
            allure_dir=args.allure_dir, allure_results_dir=args.allure_results_dir,
            allure_version=args.allure_version, allure_sha256=args.allure_sha256,
            extra_dirs=args.extra_dir)
    elif args.command == "docs":
        docsbuild.build_docs(
            src_dir=args.src, out_dir=args.out, title=args.title, branch=args.branch,
            commit=args.commit, toc_path=args.toc,
            clean=str(args.clean).lower() != "false",
            guides_prefix=args.guides_prefix, switcher_base=args.switcher_base)
    elif args.command == "facts":
        return facts.run_facts(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())

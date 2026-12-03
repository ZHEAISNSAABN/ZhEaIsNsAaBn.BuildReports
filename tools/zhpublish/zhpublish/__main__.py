"""zhpublish CLI: python3 -m zhpublish <reports|docs|facts|enhance> ..."""
import argparse
import sys


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    # Import only the chosen subcommand's module: facts and enhance must run
    # without the Markdown dependency installed (deploy-site only needs
    # registry facts; enhance post-processes DocFX output with the stdlib).
    command = argv[0] if argv else ""
    if command == "reports":
        from . import reports as module
    elif command == "docs":
        from . import docsbuild as module
    elif command == "facts":
        from . import facts as module
    elif command == "enhance":
        from . import enhance as module
    else:
        parser = argparse.ArgumentParser(prog="zhpublish")
        parser.add_argument("command", choices=["reports", "docs", "facts", "enhance"])
        parser.parse_args(argv)
        return 2

    parser = argparse.ArgumentParser(prog=f"zhpublish {command}")
    module.add_arguments(parser)
    args = parser.parse_args(argv[1:])
    if command == "reports":
        module.build_reports(
            manifest_path=args.manifest, out_dir=args.out,
            coverage_dir=args.coverage_dir, coverage_file=args.coverage_file,
            allure_dir=args.allure_dir, allure_results_dir=args.allure_results_dir,
            allure_version=args.allure_version, allure_sha256=args.allure_sha256,
            extra_dirs=args.extra_dir)
    elif command == "docs":
        module.build_docs(
            src_dir=args.src, out_dir=args.out, title=args.title, branch=args.branch,
            commit=args.commit, toc_path=args.toc,
            clean=str(args.clean).lower() != "false",
            guides_prefix=args.guides_prefix, switcher_base=args.switcher_base,
            reports_url=args.reports_url)
    elif command == "enhance":
        module.enhance_site(args.dir, reports_url=args.reports_url)
    else:
        return module.run_facts(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())

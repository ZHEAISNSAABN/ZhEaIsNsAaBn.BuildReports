"""Registry facts for the deploy step (docs/REGISTRY.md is the contract).

Computes the Pages origins and KV keys/values for one publish run and writes
the KV value files the deploy action uploads with `wrangler kv key put --path`.
Prints key=value lines for $GITHUB_OUTPUT.
"""
import argparse
import datetime
import json
import pathlib
import sys


def dashify(version):
    """Version dots to dashes: 0.9.0 -> 0-9-0 (Pages wildcard certificate)."""
    return str(version).strip().replace(".", "-")


def canonical_branch(branch):
    lower = str(branch).strip().lower()
    return {"dev": "Dev", "uat": "UAT", "prod": "Prod"}.get(lower, str(branch).strip())


def branch_origin(pages_project, branch):
    """Dev is the Pages production deployment; UAT/Prod are branch deployments."""
    lower = str(branch).strip().lower()
    if lower == "dev":
        return f"https://{pages_project}.pages.dev"
    return f"https://{lower}.{pages_project}.pages.dev"


def version_branch(registry, slug, version):
    dashed = dashify(version)
    if registry == "docs-pkg":
        return f"v-{slug}-{dashed}"
    return f"v-{dashed}"


def version_origin(pages_project, registry, slug, version):
    return f"https://{version_branch(registry, slug, version)}.{pages_project}.pages.dev"


def compute_facts(*, registry, slug, pages_project, branch, version, status, name,
                  commit, package=None, description="", repo="", repo_name="",
                  legacy_key=False, updated_at=None):
    branch = canonical_branch(branch)
    lower = branch.lower()
    slug = str(slug).strip().lower()
    origin = branch_origin(pages_project, branch)
    v_branch = version_branch(registry, slug, version)
    v_origin = version_origin(pages_project, registry, slug, version)
    updated_at = updated_at or datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    if registry == "reports":
        branch_key = f"project:{slug}:{lower}"
        version_key = f"project:{slug}:prod:{version}"
        legacy = f"project:{slug}" if (lower == "dev" and legacy_key) else ""
        branch_value = {"name": name, "slug": slug, "origin": origin, "branch": branch,
                        "commit": commit, "status": status, "updatedAt": updated_at}
        version_value = {"name": name, "slug": slug, "origin": v_origin, "branch": "Prod",
                         "commit": commit, "status": status, "updatedAt": updated_at}
    elif registry == "docs-pkg":
        repo_slug = str(repo).strip().lower()
        if repo_slug:
            # Repo-first registry keys (docs/REGISTRY.md): the Worker routes
            # /Documentations/<Repo>/<Package>/ from these.
            branch_key = f"docs:repo:{repo_slug}:pkg:{slug}:{lower}"
            version_key = f"docs:repo:{repo_slug}:pkg:{slug}:prod:{version}"
        else:
            # Pre-repo callers keep the flat keys; the Worker reads them as
            # fallback until the repo republishes with a repo input.
            branch_key = f"docs:pkg:{slug}:{lower}"
            version_key = f"docs:pkg:{slug}:prod:{version}"
        legacy = ""
        branch_value = {"origin": origin, "branch": branch, "commit": commit,
                        "status": status, "updatedAt": updated_at, "package": package or name}
        version_value = {"origin": v_origin, "branch": "Prod", "commit": commit,
                         "status": status, "updatedAt": updated_at, "package": package or name}
        if repo_slug:
            branch_value["repo"] = repo_slug
            version_value["repo"] = repo_slug
            branch_value["repoName"] = repo_name or repo_slug
            version_value["repoName"] = repo_name or repo_slug
        if description:
            # Shown on the Documentations hub landing, which the Worker
            # generates from the registry; absent until a repo republishes
            # with a description input.
            branch_value["description"] = description
            version_value["description"] = description
    elif registry == "docs-hub":
        branch_key = f"docs:{lower}"
        version_key = ""
        legacy = ""
        branch_value = {"origin": origin, "branch": branch, "commit": commit,
                        "status": status, "updatedAt": updated_at}
        version_value = None
    else:
        raise ValueError(f"unknown registry: {registry}")

    has_version = lower == "prod" and registry in ("reports", "docs-pkg")
    return {
        "lower": lower,
        "branch": branch,
        "origin": origin,
        "version-branch": v_branch,
        "version-origin": v_origin,
        "branch-key": branch_key,
        "version-key": version_key if has_version else "",
        "legacy-key": legacy,
        "has-version": "true" if has_version else "false",
        "has-legacy": "true" if legacy else "false",
        "updated-at": updated_at,
        "_branch_value": branch_value,
        "_version_value": version_value if has_version else None,
        "_legacy_value": branch_value if legacy else None,
    }


def run_facts(args):
    facts = compute_facts(
        registry=args.registry, slug=args.slug, pages_project=args.pages_project,
        branch=args.branch, version=args.version, status=args.status, name=args.name,
        commit=args.commit, package=args.package, description=args.description,
        repo=args.repo, repo_name=args.repo_name, legacy_key=args.legacy_key)
    out_dir = pathlib.Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "kv-branch.json").write_text(json.dumps(facts["_branch_value"]), encoding="utf-8")
    if facts["_version_value"] is not None:
        (out_dir / "kv-version.json").write_text(json.dumps(facts["_version_value"]), encoding="utf-8")
    if facts["_legacy_value"] is not None:
        (out_dir / "kv-legacy.json").write_text(json.dumps(facts["_legacy_value"]), encoding="utf-8")
    lines = [f"{k}={v}" for k, v in facts.items() if not k.startswith("_")]
    lines.append(f"kv-branch-file={out_dir / 'kv-branch.json'}")
    if facts["_version_value"] is not None:
        lines.append(f"kv-version-file={out_dir / 'kv-version.json'}")
    if facts["_legacy_value"] is not None:
        lines.append(f"kv-legacy-file={out_dir / 'kv-legacy.json'}")
    for line in lines:
        print(line)
    import os
    github_output = os.environ.get("GITHUB_OUTPUT")
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            fh.write("\n".join(lines) + "\n")
    return 0


def add_arguments(parser):
    parser.add_argument("--registry", required=True, choices=["reports", "docs-pkg", "docs-hub"])
    parser.add_argument("--slug", required=True)
    parser.add_argument("--pages-project", required=True)
    parser.add_argument("--branch", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--status", required=True, choices=["passed", "failed"])
    parser.add_argument("--name", required=True)
    parser.add_argument("--package", default=None)
    parser.add_argument("--description", default="")
    parser.add_argument("--repo", default="")
    parser.add_argument("--repo-name", default="")
    parser.add_argument("--commit", required=True)
    parser.add_argument("--legacy-key", action="store_true")
    parser.add_argument("--out-dir", required=True)


def main(argv=None):
    parser = argparse.ArgumentParser(prog="zhpublish facts")
    add_arguments(parser)
    return run_facts(parser.parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())

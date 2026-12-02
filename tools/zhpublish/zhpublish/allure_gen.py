"""Allure report generation: pinned CLI download, checksum-verified.

Default version 2.46.2; default SHA-256 is the GitHub release asset digest
for allure-2.46.2.tgz (api.github.com/repos/allure-framework/allure2/releases/
tags/2.46.2 assets[].digest, read 2026-12-02). A checksum mismatch fails
loudly — the report is never generated from an unverified download.
"""
import hashlib
import pathlib
import subprocess
import tarfile
import tempfile
import urllib.request

DEFAULT_VERSION = "2.46.2"
DEFAULT_SHA256 = "83021e2c02e9a3487df249ef7bbf51c1b9f23b722bd288c6d1785609303e0df8"


def download_url(version):
    return f"https://github.com/allure-framework/allure2/releases/download/{version}/allure-{version}.tgz"


def generate_allure(results_dir, out_dir, *, version=DEFAULT_VERSION, sha256=None):
    sha256 = sha256 or DEFAULT_SHA256
    results_dir = pathlib.Path(results_dir)
    out_dir = pathlib.Path(out_dir)
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        archive = tmp / f"allure-{version}.tgz"
        req = urllib.request.Request(download_url(version))
        req.add_header("User-Agent", "Mozilla/5.0 (zhpublish)")
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = resp.read()
        digest = hashlib.sha256(data).hexdigest()
        if digest != sha256.lower():
            raise RuntimeError(
                f"Allure {version} checksum mismatch: expected {sha256}, downloaded {digest} "
                f"from {download_url(version)} — refusing to run an unverified binary")
        archive.write_bytes(data)
        with tarfile.open(archive, "r:gz") as tar:
            tar.extractall(tmp, filter="data")
        cli = tmp / f"allure-{version}" / "bin" / "allure"
        out_dir.mkdir(parents=True, exist_ok=True)
        proc = subprocess.run(
            [str(cli), "generate", str(results_dir), "-o", str(out_dir), "--clean"],
            capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"allure generate failed (exit {proc.returncode}): {proc.stdout}{proc.stderr}")
    return out_dir

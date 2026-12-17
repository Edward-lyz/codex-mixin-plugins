#!/usr/bin/env python3
"""Build deterministic plugin bundles under dist/ and regenerate market.json."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import re
import shutil
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"
EXAMPLES_DIR = ROOT / "examples"
LEGACY_DIR = ROOT / "compat" / "legacy"
DIST_DIR = ROOT / "dist"
REPO = "Edward-lyz/codex-mixin-plugins"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/main"
PLAN_CAPABILITY = "extensions.plan@1"


def build_tar_gz(plugin_dir: Path, out_path: Path) -> str:
    tar_buf = io.BytesIO()
    # `mode="w:gz"` stamps the gzip header with the build clock, so an unchanged
    # plugin would get a new SHA-256 on every rebuild. Writing the tar first and
    # gzipping it with mtime=0 keeps bundles byte-for-byte reproducible.
    with tarfile.open(fileobj=tar_buf, mode="w", format=tarfile.PAX_FORMAT) as tar:
        files = sorted(
            p for p in plugin_dir.rglob("*")
            if p.is_file() and ".git" not in p.parts and "node_modules" not in p.parts
        )
        for file_path in files:
            rel = file_path.relative_to(plugin_dir).as_posix()
            info = tarfile.TarInfo(name=rel)
            data = file_path.read_bytes()
            info.size = len(data)
            info.mtime = 1700000000
            info.mode = 0o644
            info.uid = 0
            info.gid = 0
            info.uname = ""
            info.gname = ""
            tar.addfile(info, io.BytesIO(data))
    gzip_buf = io.BytesIO()
    with gzip.GzipFile(fileobj=gzip_buf, mode="wb", compresslevel=9, mtime=0) as compressor:
        compressor.write(tar_buf.getvalue())
    archive_bytes = gzip_buf.getvalue()
    out_path.write_bytes(archive_bytes)
    return hashlib.sha256(archive_bytes).hexdigest()


def main() -> None:
    # Build into a scratch directory first. Emptying dist/ up front would leave
    # market.json pointing at bundles that a failure partway through the loop had
    # already deleted.
    with tempfile.TemporaryDirectory(prefix="mixin-market.") as scratch:
        staging = Path(scratch)
        bundles = {}
        entries = []
        legacy = json.loads((ROOT / "compat" / "legacy-market.json").read_text(encoding="utf-8"))
        # Schema 1 compatibility packages that still keep their source in the
        # repo are rebuilt here and must match their pin byte-for-byte. Older
        # pins without a source stay frozen artifacts read from dist/.
        legacy_built = set()
        for manifest_path in sorted(LEGACY_DIR.glob("*/mixin-plugin.json")) if LEGACY_DIR.is_dir() else []:
            plugin_dir = manifest_path.parent
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            plugin_id = manifest["id"]
            version = manifest["version"]
            if plugin_id != plugin_dir.name or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", plugin_id):
                raise ValueError(f"invalid legacy package id: {manifest_path}")
            if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+-]*", version):
                raise ValueError(f"invalid legacy package version: {manifest_path}")
            if manifest["schema_version"] != 1 or "extensions" in manifest:
                raise ValueError(f"compat/legacy must hold extension-free schema 1 packages: {manifest_path}")
            record = legacy.get(plugin_id)
            if record is None:
                raise ValueError(f"{plugin_id}: legacy source has no pin in compat/legacy-market.json")
            bundle_name = f"{plugin_id}-{version}.tar.gz"
            if record["download_url"].rsplit("/", 1)[-1] != bundle_name or record["version"] != version:
                raise ValueError(f"{plugin_id}: legacy pin does not name {bundle_name}")
            sha256 = build_tar_gz(plugin_dir, staging / bundle_name)
            if sha256 != record["sha256"]:
                raise ValueError(f"{bundle_name}: rebuilt legacy bundle does not match its pin; update compat/legacy-market.json")
            bundles[bundle_name] = sha256
            legacy_built.add(bundle_name)
        plugin_dirs = sorted(PLUGINS_DIR.glob("*/mixin-plugin.json"))
        example_dirs = sorted(EXAMPLES_DIR.glob("*/mixin-plugin.json"))
        for manifest_path in plugin_dirs + example_dirs:
            plugin_dir = manifest_path.parent
            is_example = plugin_dir.parent == EXAMPLES_DIR
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            plugin_id = manifest["id"]
            version = manifest["version"]
            if plugin_id != plugin_dir.name or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", plugin_id):
                raise ValueError(f"invalid package id: {manifest_path}")
            if not re.fullmatch(r"[0-9A-Za-z][0-9A-Za-z.+-]*", version):
                raise ValueError(f"invalid package version: {manifest_path}")
            schema = manifest["schema_version"]
            if schema not in (1, 2):
                raise ValueError(f"unsupported package schema: {manifest_path}")
            if "extensions" in manifest:
                requires = manifest.get("requires")
                if schema != 2 or not isinstance(requires, list) or PLAN_CAPABILITY not in requires:
                    raise ValueError(f"extensions require schema 2 and {PLAN_CAPABILITY}: {manifest_path}")
            if is_example and schema != 2:
                raise ValueError(f"examples must use the negotiated schema: {manifest_path}")
            if not is_example and schema == 2 and plugin_id not in legacy:
                raise ValueError(f"{plugin_id}: market entries require a vetted legacy artifact; use examples/ otherwise")
            bundle_name = f"{plugin_id}-{version}.tar.gz"
            if bundle_name in bundles:
                raise ValueError(f"duplicate bundle name: {bundle_name}")
            sha256 = build_tar_gz(plugin_dir, staging / bundle_name)
            bundles[bundle_name] = sha256
            if is_example:
                continue
            row = {
                "id": plugin_id,
                "name": manifest["name"],
                "version": version,
                "description": manifest["description"],
                "description_zh": manifest.get("description_zh"),
                "author": manifest.get("author"),
                "homepage": manifest.get("homepage"),
                "kinds": manifest["kinds"],
                "runtime": manifest["runtime"]["kind"],
                "download_url": f"{RAW_BASE}/dist/{bundle_name}",
                "sha256": sha256,
            }
            if schema == 2:
                # Old clients consume the unmodified flat fields and archive. Only a
                # negotiating host selects the additive alternative.
                record = dict(legacy[plugin_id])
                pinned = record["download_url"].rsplit("/", 1)[-1]
                if pinned in bundles and pinned not in legacy_built:
                    raise ValueError(f"legacy artifact overlaps a new bundle: {pinned}")
                if pinned in legacy_built:
                    archived = staging / pinned
                else:
                    archived = DIST_DIR / pinned
                    if hashlib.sha256(archived.read_bytes()).hexdigest() != record["sha256"]:
                        raise ValueError(f"legacy artifact mismatch: {pinned}")
                with tarfile.open(archived, "r:gz") as legacy_archive:
                    with legacy_archive.extractfile("mixin-plugin.json") as legacy_manifest:
                        legacy_package = json.load(legacy_manifest)
                if legacy_package["schema_version"] != 1 or "extensions" in legacy_package:
                    raise ValueError(f"legacy artifact is not an extension-free schema 1 package: {pinned}")
                if legacy_package["id"] != plugin_id or legacy_package["version"] != record["version"]:
                    raise ValueError(f"legacy artifact identity does not match its pin: {pinned}")
                if pinned not in legacy_built:
                    shutil.copyfile(archived, staging / pinned)
                bundles[pinned] = record["sha256"]
                record["negotiated"] = {key: row[key] for key in ("version", "download_url", "sha256")}
                row = record
            entries.append(row)

        market = {
            "schema_version": 1,
            "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "repository": f"https://github.com/{REPO}",
            "plugins": entries,
        }
        market_text = json.dumps(market, indent=2, ensure_ascii=False) + "\n"

        # Every bundle built and the index rendered, so publishing is safe: swap
        # the bundles in, then replace the index last.
        DIST_DIR.mkdir(parents=True, exist_ok=True)
        for old in DIST_DIR.glob("*.tar.gz"):
            if old.name not in bundles:
                old.unlink()
        for bundle_name in bundles:
            shutil.copyfile(staging / bundle_name, DIST_DIR / bundle_name)
        (ROOT / "market.json").write_text(market_text, encoding="utf-8")
    print(f"Built {len(bundles)} bundles and updated {len(entries)} market entries")


if __name__ == "__main__":
    main()

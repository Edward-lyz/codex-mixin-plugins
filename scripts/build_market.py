#!/usr/bin/env python3
"""Build deterministic plugin bundles under dist/ and regenerate market.json."""

from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
import shutil
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"
DIST_DIR = ROOT / "dist"
REPO = "Edward-lyz/codex-mixin-plugins"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/main"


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
        legacy = json.loads((ROOT / "compat" / "legacy-market.json").read_text())
        for plugin_dir in sorted(p for p in PLUGINS_DIR.iterdir() if p.is_dir()):
            manifest_path = plugin_dir / "mixin-plugin.json"
            if not manifest_path.is_file():
                continue
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            plugin_id = manifest["id"]
            version = manifest["version"]
            bundle_name = f"{plugin_id}-{version}.tar.gz"
            sha256 = build_tar_gz(plugin_dir, staging / bundle_name)
            bundles[bundle_name] = sha256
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
            if manifest["schema_version"] == 2:
                # Old clients consume the unmodified flat fields and archive. Only a
                # negotiating host with explicit grants selects the additive alternative.
                record = dict(legacy[plugin_id])
                pinned = record["download_url"].rsplit("/", 1)[-1]
                archived = DIST_DIR / pinned
                if hashlib.sha256(archived.read_bytes()).hexdigest() != record["sha256"]:
                    raise ValueError(f"legacy artifact mismatch: {pinned}")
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
    print(f"Built {len(entries)} plugin bundles and updated market.json")


if __name__ == "__main__":
    main()

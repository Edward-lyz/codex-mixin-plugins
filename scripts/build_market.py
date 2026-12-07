#!/usr/bin/env python3
"""Build deterministic plugin bundles under dist/ and regenerate market.json."""

from __future__ import annotations

import hashlib
import io
import json
import os
import tarfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PLUGINS_DIR = ROOT / "plugins"
DIST_DIR = ROOT / "dist"
REPO = "Edward-lyz/codex-mixin-plugins"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO}/main"


def build_tar_gz(plugin_dir: Path, out_path: Path) -> str:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz", format=tarfile.PAX_FORMAT) as tar:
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
    archive_bytes = buf.getvalue()
    out_path.write_bytes(archive_bytes)
    return hashlib.sha256(archive_bytes).hexdigest()


def main() -> None:
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    for old in DIST_DIR.glob("*.tar.gz"):
        old.unlink()

    entries = []
    for plugin_dir in sorted(p for p in PLUGINS_DIR.iterdir() if p.is_dir()):
        manifest_path = plugin_dir / "mixin-plugin.json"
        if not manifest_path.is_file():
            continue
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        plugin_id = manifest["id"]
        version = manifest["version"]
        bundle_name = f"{plugin_id}-{version}.tar.gz"
        sha256 = build_tar_gz(plugin_dir, DIST_DIR / bundle_name)
        entries.append({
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
        })

    market = {
        "schema_version": 1,
        "updated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "repository": f"https://github.com/{REPO}",
        "plugins": entries,
    }
    (ROOT / "market.json").write_text(
        json.dumps(market, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"Built {len(entries)} plugin bundles and updated market.json")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Vendor the arkszept-js protocol library into this repository.

The library (Isithunzi000/arkszept-js) is the single source of truth for the
protocol core and media modules. This script:

  1. downloads the pinned tag tarball (codeload) listed in LIBRARY-PIN.json,
  2. verifies the sha256 of every file before writing anything,
  3. copies the files into the repository root (flat layout, relative imports),
  4. fails closed on any hash mismatch - nothing is written on error.

Usage:  python3 scripts/vendor_library.py
Idempotent: the same pin + the same tag always produce the same bytes.
"""
import hashlib
import io
import json
import sys
import tarfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PIN_PATH = ROOT / "LIBRARY-PIN.json"


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main() -> int:
    pin = json.loads(PIN_PATH.read_text(encoding="utf-8"))
    library = pin["library"]
    files = pin["files"]

    print(f"pobieram {library['tarball']}")
    with urllib.request.urlopen(library["tarball"], timeout=120) as response:
        tarball = response.read()
    print(f"tarball: {len(tarball)} bajtow")

    extracted: dict[str, bytes] = {}
    failures: list[str] = []
    # codeload strips the leading "v" from tag refs: <repo>-<tag-without-v>/
    prefix = f"arkszept-js-{library['tag'].lstrip('v')}"
    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as tar:
        for name, entry in files.items():
            inner = f"{prefix}/packages/{entry['package']}/src/{name}"
            try:
                member = tar.extractfile(inner)
                if member is None:
                    raise KeyError(inner)
                content = member.read()
            except KeyError:
                failures.append(f"{name}: brak w tarballu ({inner})")
                continue
            actual = sha256_bytes(content)
            if actual != entry["sha256"]:
                failures.append(f"{name}: sha256 rozni sie od pinu")
                continue
            extracted[name] = content

    if failures:
        print("BLEDY - nic nie zapisano:")
        for failure in failures:
            print(" -", failure)
        return 1

    for name, content in extracted.items():
        (ROOT / name).write_bytes(content)
        print(f"vendor: {name} ({len(content)} bajtow)")
    print(f"OK: {len(extracted)} plikow zgodnych z pinem {library['tag']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())

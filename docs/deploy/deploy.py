#!/usr/bin/env python3
"""
App-analyzer VPS deploy.

Kullanım (App-analyzer kökünden):
  python docs/deploy/deploy.py
  python docs/deploy/deploy.py --clean
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

_deploy_dir = Path(__file__).resolve().parent
if str(_deploy_dir) not in sys.path:
    sys.path.insert(0, str(_deploy_dir))

from deploy_lib import run_deploy  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="App-analyzer VPS deploy")
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Deploy oncesi VPS'te konteyner/imaj temizligi.",
    )
    args = parser.parse_args()
    return run_deploy(clean=args.clean)


if __name__ == "__main__":
    sys.exit(main())

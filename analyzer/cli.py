from __future__ import annotations

import argparse
import json
from pathlib import Path

from .pipeline import analyze_file


def _parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python -m analyzer.cli")
    sub = parser.add_subparsers(dest="cmd", required=True)

    analyze = sub.add_parser("analyze", help="Run offline song structure analysis")
    analyze.add_argument("file_path")
    analyze.add_argument("--out", required=True)
    analyze.add_argument("--preset", choices=["pop_edm", "rock_metal", "acoustic"], default="pop_edm")
    analyze.add_argument("--override", default=None, help='JSON string, e.g. {"peak_prominence":0.2}')

    return parser.parse_args()


def main() -> None:
    args = _parse_args()
    if args.cmd == "analyze":
        override = json.loads(args.override) if args.override else None
        result = analyze_file(args.file_path, preset_id=args.preset, params_override=override)
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(result.model_dump_json(indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()

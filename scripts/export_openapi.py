"""Export the shared local API contract for frontend and external callers."""

import argparse
import json
from pathlib import Path

from studio_core.api import app


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output", type=Path, default=Path(__file__).resolve().parents[1] / "docs" / "openapi.v1.json"
    )
    args = parser.parse_args()
    args.output.write_text(
        json.dumps(app.openapi(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n"
    )


if __name__ == "__main__":
    main()

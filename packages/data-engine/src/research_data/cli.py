"""CLI entrypoint placeholder for research-data."""
import sys


def main(argv: list[str] | None = None) -> int:
    _ = argv if argv is not None else sys.argv[1:]
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

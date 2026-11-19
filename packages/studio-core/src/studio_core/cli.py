"""Research Studio command line."""

import argparse
import sys

from research_data.cli import main as data_main


def main(argv: list[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments and arguments[0] == "data":
        return data_main(arguments[1:], legacy=False)
    parser = argparse.ArgumentParser(prog="studio")
    subcommands = parser.add_subparsers(dest="command", required=True)
    subcommands.add_parser("data", help="查询缓存和显式拉取市场数据")
    server = subcommands.add_parser("serve", help="启动本地数据 API")
    server.add_argument("--host", default="127.0.0.1")
    server.add_argument("--port", type=int, default=8765)
    server.add_argument("--cache-dir", "--data-home", dest="cache_dir")
    args = parser.parse_args(arguments)

    import uvicorn

    from .api import create_app

    uvicorn.run(create_app(args.cache_dir), host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

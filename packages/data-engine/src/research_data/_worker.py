"""Short-lived bridge executed with the existing provider interpreter."""

import asyncio
import contextlib
import importlib.util
import io
import json
import logging
import os
import sys
from pathlib import Path

# This script also runs under Python -I, without the engine's site-packages.
sys.path.insert(0, str(Path(__file__).parent))
from transport import DEFAULT_FTSHARE, FT_TOOLS, SourceError

logging.disable(logging.CRITICAL)


async def ftshare(operation, args):
    if operation not in FT_TOOLS.values():
        raise SourceError("operation_not_allowlisted")
    path = Path(os.getenv("RESEARCH_FTSHARE_MODULE") or DEFAULT_FTSHARE)
    if not path.is_file():
        raise SourceError("provider_runtime_missing")
    sys.path.insert(0, str(path.parent))
    spec = importlib.util.spec_from_file_location("ftshare_secure_mcp", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    async with module.authenticated_session() as (session, key):
        redacted = module.redacted_result(await session.call_tool(operation, args), key)
        if redacted.isError:
            detail = redacted.model_dump_json().casefold()
            for terms, code in (
                (("429", "rate limit"), "rate_limited"),
                (("quota", "额度"), "quota_exhausted"),
                (("401", "403", "权限", "permission"), "permission_denied"),
            ):
                if any(term in detail for term in terms):
                    raise SourceError(code)
            raise SourceError("provider_rejected")
        return json.loads(redacted.model_dump_json())


def baostock(operation, args):
    import baostock as bs

    operations = {
        "history": bs.query_history_k_data_plus,
        "calendar": bs.query_trade_dates,
        "basic": bs.query_stock_basic,
        "dividends": bs.query_dividend_data,
        "factors": bs.query_adjust_factor,
    }
    if operation not in operations:
        raise SourceError("operation_not_allowlisted")
    if bs.login().error_code != "0":
        raise SourceError("baostock_login_failed")
    try:
        result = operations[operation](**args)
        rows = []
        while result.error_code == "0" and result.next():
            rows.append(dict(zip(result.fields, result.get_row_data(), strict=True)))
        if result.error_code != "0":
            raise SourceError("baostock_query_failed")
        return {"data": rows}
    finally:
        bs.logout()


def decode_hk(encoded):
    from akshare.stock.cons import hk_js_decode
    from py_mini_racer import MiniRacer

    decoder = MiniRacer()
    decoder.eval(hk_js_decode)
    return {"data": decoder.call("d", encoded)}


def main():
    sys.stdin.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    payload = json.load(sys.stdin)
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            args = (payload["operation"], payload["args"])
            if payload["provider"] == "ftshare":
                output = asyncio.run(ftshare(*args))
            elif payload["provider"] == "baostock":
                output = baostock(*args)
            elif payload["provider"] == "sina" and payload["operation"] == "decode_hk":
                output = decode_hk(payload["args"]["encoded"])
            else:
                raise SourceError("unknown_provider")
    except SourceError as exc:
        output = {"error": exc.code}
    except Exception:  # noqa: BLE001 - SDK errors can contain authentication headers
        output = {"error": "provider_unavailable"}
    print(json.dumps(output, ensure_ascii=False, allow_nan=False))


if __name__ == "__main__":
    main()

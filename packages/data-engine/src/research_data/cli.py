"""Standalone financial-data/2 JSON entry point, shared with studio data."""

import argparse
import json
import sys
from pathlib import Path

from pydantic import ValidationError

from .contracts import DataRequest, DocumentRequest, FilingsRequest, MetricDefinition, MetricRequest
from .env import load_studio_env
from .finance import STATEMENTS
from .metrics import MetricError, MetricStore, compute
from .service import VIEWS, DataService
from .transport import SourceError

OPERATIONS = (
    "catalog",
    "search",
    "query",
    "fetch",
    "filings",
    "download-filing",
    "metric",
    "metric-list",
    "metric-save",
    "metric-compute",
)
PROFILES = ("personal_free", "free_demo", "personal_advanced")


def _legacy_company(result, request):
    periods = {}
    for row in result["rows"]:
        period = row.get("period_end") or row.get("session_date")
        if not period:
            continue
        key = (period, row.get("currency"), row.get("scope"))
        target = periods.setdefault(
            key,
            {
                "report_period": period,
                "date": period,
                "currency": row.get("currency"),
                "scope": row.get("scope"),
            },
        )
        if row.get("metric_id"):
            target.setdefault(row["metric_id"], row["value"])
        else:
            target.update(row)
    sections = list(periods.values())
    return {
        **result,
        "security_id": result["instrument_id"].replace(".", ":") if result["instrument_id"] else None,
        "section_rows": sections[request.offset : request.offset + request.limit],
        "total_rows": len(sections),
        "freshness": [result["requirement"]],
        "quality_flags": result["missing"],
    }


def dispatch(service, operation, body, argument, legacy):
    if operation == "catalog":
        return service.catalog()
    if operation == "search":
        return service.search(argument or body.get("q", ""))
    if operation == "filings":
        return service.filings(FilingsRequest.model_validate(body))
    if operation == "download-filing":
        return service.cache_filing(DocumentRequest.model_validate(body))
    if operation in {"query", "fetch"}:
        request = DataRequest.model_validate(body)
        query = request
        wide = (
            legacy
            and operation == "query"
            and (request.dataset or request.section or "facts")
            in (VIEWS | STATEMENTS.keys() | {"financial"})
        )
        if wide:
            fields = request.fields or ["revenue", "net_profit", "operating_cashflow"]
            count = min(2000, (request.limit + request.offset) * max(3, len(fields)) * 2)
            query = request.model_copy(
                update={
                    "limit": count,
                    "offset": 0,
                    "fields": fields
                    if (request.dataset or request.section) not in STATEMENTS
                    else request.fields,
                }
            )
        result = getattr(service, operation)(query)
        if legacy:
            result.update(profile=service.profile, agent_tokens=0)
            if operation == "query":
                page = request if wide else request.model_copy(update={"offset": 0})
                companies = [_legacy_company(item, page) for item in result["results"]]
                for company in companies:
                    company[result["section"] or result["dataset"]] = company["section_rows"]
                    company["rows"] = company["section_rows"]
                result.update(companies=companies, comparison=True)
            else:
                for item in result["results"]:
                    item.update(
                        total_rows=item["total"],
                        next_offset=(
                            request.offset + request.limit
                            if request.offset + request.limit < item["total"]
                            else None
                        ),
                    )
        return result
    metrics = MetricStore(service.cache.root)
    if operation == "metric-list":
        return metrics.list()
    if operation == "metric-save":
        return metrics.save(MetricDefinition.model_validate(body))
    return compute(service, MetricRequest.model_validate(body))


def main(argv: list[str] | None = None, *, legacy=True) -> int:
    load_studio_env()
    parser = argparse.ArgumentParser(prog="research-data" if legacy else "studio data")
    parser.add_argument("operation", choices=OPERATIONS)
    parser.add_argument("argument", nargs="?", help="搜索文本或指标子命令 list/save/compute")
    parser.add_argument("--cache-dir", "--data-home", dest="cache_dir")
    parser.add_argument("--profile", choices=PROFILES)
    parser.add_argument("--input", help="UTF-8 JSON 文件，- 读取 stdin")
    parser.add_argument("--output", help="UTF-8 JSON 输出文件，默认 stdout")
    parser.add_argument("--dataset")
    parser.add_argument("--instrument", "--security", dest="instrument_ids", action="append")
    parser.add_argument("--series-id")
    parser.add_argument("--start")
    parser.add_argument("--end")
    parser.add_argument("--section")
    parser.add_argument("--pit-mode", choices=("latest", "as_filed"))
    parser.add_argument("--as-of")
    parser.add_argument("--adjust", choices=("none", "forward"))
    parser.add_argument("--release-id")
    parser.add_argument("--metric-id")
    parser.add_argument("--vintage-date")
    parser.add_argument("--fields", nargs="+")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--force", action="store_true", default=None)
    parser.add_argument("--cached-only", action="store_true", default=None)
    parser.add_argument("--forms", nargs="+")
    args = parser.parse_args(argv)
    operation, argument = args.operation, args.argument
    if operation == "metric":
        if argument not in {"list", "save", "compute"}:
            parser.error("metric requires list, save or compute")
        operation, argument = f"metric-{argument}", None
    code = 0
    try:
        raw = (
            sys.stdin.read()
            if args.input == "-"
            else (Path(args.input).read_text(encoding="utf-8-sig") if args.input else "{}")
        )
        body = json.loads(raw)
        if not isinstance(body, dict):
            raise TypeError("json_object_required")
        for key in (
            "dataset",
            "instrument_ids",
            "series_id",
            "start",
            "end",
            "section",
            "pit_mode",
            "as_of",
            "adjust",
            "release_id",
            "metric_id",
            "vintage_date",
            "fields",
            "limit",
            "force",
            "cached_only",
            "forms",
        ):
            if getattr(args, key) is not None:
                body[key] = getattr(args, key)
        profile = args.profile or body.get("profile") or "personal_free"
        with DataService(args.cache_dir, profile) as service:
            if (
                operation == "download-filing"
                and not body.get("instrument_id")
                and body.get("instrument_ids")
            ):
                if len(body["instrument_ids"]) != 1:
                    raise ValueError("one_instrument_required")
                body["instrument_id"] = body["instrument_ids"][0]
            value = dispatch(service, operation, body, argument, legacy)
            result = (
                {
                    "interface": "financial-data/2",
                    "operation": operation,
                    "result": value,
                    "metadata": service.metadata,
                }
                if legacy
                else value
            )
    except (SourceError, MetricError) as exc:
        result = {"error": {"code": str(exc)}}
        code = 3
    except ValidationError as exc:
        result = {
            "error": {
                "code": "invalid_request",
                "fields": [
                    {"path": ".".join(map(str, item["loc"])), "type": item["type"]} for item in exc.errors()
                ],
            }
        }
        code = 2
    except (ValueError, KeyError, TypeError) as exc:
        message = str(exc)
        result = {
            "error": {
                "code": message if message.replace("_", "").isalnum() else "invalid_or_unavailable_request"
            }
        }
        code = 2
    except OSError:
        result = {"error": {"code": "io_error"}}
        code = 1
    rendered = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    if args.output:
        target = Path(args.output)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(rendered, encoding="utf-8")
    else:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8")
        print(rendered, end="")
    return code


if __name__ == "__main__":
    raise SystemExit(main())

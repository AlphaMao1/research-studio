"""Read and import project tables without imposing draft research semantics."""

import csv
import io
import operator
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation

from research_data.contracts import json_data
from research_data.service import DataService

from .contracts import Clause
from .workspace import WorkspaceError, identifier

NUMERIC = {"number", "float", "integer", "int", "decimal"}
OPS = {
    "eq": operator.eq,
    "ne": operator.ne,
    "lt": operator.lt,
    "lte": operator.le,
    "gt": operator.gt,
    "gte": operator.ge,
}


def decimal(value):
    try:
        number = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("invalid_number") from exc
    if not number.is_finite() or abs(number.adjusted()) > 300:
        raise ValueError("invalid_number")
    return number


def decode_cell(value, dtype):
    if value in (None, ""):
        return None
    if dtype in NUMERIC:
        return decimal(value)
    if dtype in {"bool", "boolean"}:
        if value.lower() in {"true", "1"}:
            return True
        if value.lower() in {"false", "0"}:
            return False
        raise ValueError("invalid_boolean")
    return value


@dataclass
class Table:
    asset: object
    metadata: dict
    columns: list[str]
    rows: list[dict]
    definitions: dict
    diagnostics: list[dict]

    def dimensions(self, column, row):
        result = dict(self.definitions.get(column, {}))
        scoped = self.metadata.get("row_dimension_columns")
        mappings = self.metadata.get("row_dimensions") or {}
        if isinstance(mappings, dict) and (scoped is None or column in scoped):
            for field in ("measure_kind", "currency", "unit", "qualifier", "scale"):
                source_column = mappings.get(field)
                if isinstance(source_column, str) and row.get(source_column) not in ("", None):
                    result[field] = row[source_column]
        return result


def open_table(asset):
    csv_text = asset.content["csv"]
    meta = asset.content["metadata"] or {}
    issues = []

    def issue(code, **extra):
        issues.append({"code": code, "aid": asset.aid, **extra})

    definitions = {
        d["col_id"]: d
        for d in meta.get("columns", []) or []
        if isinstance(d, dict) and isinstance(d.get("col_id"), str)
    }
    if asset.content["metadata"] is None:
        issue("table_metadata_missing")
    if csv_text is None:
        issue("table_csv_missing")
        return Table(asset, meta, [], [], definitions, issues)

    reader = csv.reader(io.StringIO(csv_text, newline=""), strict=True)
    rows = []
    columns = []
    try:
        columns = next(reader, [])
        if not columns or len(set(columns)) != len(columns) or any(not col for col in columns):
            issue("invalid_table_header")
            return Table(asset, meta, columns, rows, definitions, issues)
        col_dtypes = [(col, definitions.get(col, {}).get("dtype")) for col in columns]
        width = len(columns)
        for line, values in enumerate(reader, start=2):
            if not values:
                continue
            if len(values) != width:
                issue("table_row_width_mismatch", row=line)
                padded = values[:width] + [None] * max(0, width - len(values))
            else:
                padded = values
            row = {}
            for (col, dtype), value in zip(col_dtypes, padded, strict=True):
                try:
                    row[col] = decode_cell(value, dtype)
                except ValueError as exc:
                    issue(str(exc), row=line, column=col)
                    row[col] = None
            rows.append(row)
    except csv.Error:
        issue("invalid_csv", row=reader.line_num)

    mapping = meta.get("row_dimensions")
    if isinstance(mapping, dict):
        for field, column in mapping.items():
            if column not in columns:
                issue("unknown_row_dimension_column", field=field, column=column)
    table = Table(asset, meta, columns, rows, definitions, issues)
    for col, definition in definitions.items():
        if col not in columns:
            issue("unknown_metadata_column", column=col)
        elif definition.get("dtype") in NUMERIC and not (
            definition.get("unit")
            or definition.get("currency")
            or any(
                table.dimensions(col, r).get("unit") or table.dimensions(col, r).get("currency")
                for r in rows
            )
        ):
            issue("column_unit_missing", column=col)
    return table


def filtered(table, filters):
    if isinstance(filters, dict):
        clauses = [Clause(column=column, value=value) for column, value in filters.items()]
    else:
        clauses = [c if isinstance(c, Clause) else Clause.model_validate(c) for c in filters]
    for clause in clauses:
        if clause.column not in table.columns:
            raise ValueError(f"unknown_filter_column:{clause.column}")
        if clause.op == "in" and not isinstance(clause.value, list):
            raise ValueError("filter_list_required")

    def matches(row, clause):
        value, target = row[clause.column], clause.value
        if isinstance(value, Decimal):
            if isinstance(target, list):
                target = [decimal(item) if item is not None else None for item in target]
            elif target is not None:
                target = decimal(target)
        if clause.op == "in":
            return value in target
        if clause.op == "contains":
            return isinstance(value, str) and isinstance(target, str) and target in value
        try:
            return OPS[clause.op](value, target)
        except TypeError:
            return False

    return [row for row in table.rows if all(matches(row, c) for c in clauses)]


def query_rows(project, tid, request, *, table=None):
    if table is None:
        table = open_table(project.get(project.table_id(tid)))
    rows = filtered(table, request.filters)
    columns = table.columns if request.columns is None else request.columns
    if unknown := next((col for col in columns if col not in table.columns), None):
        raise ValueError(f"unknown_table_column:{unknown}")
    page = rows[request.offset : request.offset + request.limit]
    return {
        "aid": table.asset.aid,
        "etag": table.asset.etag,
        "metadata": table.metadata,
        "columns": columns,
        "total": len(rows),
        "offset": request.offset,
        "limit": request.limit,
        "rows": json_data([{col: row[col] for col in columns} for row in page]),
    }


def import_table(project, cache_dir, request):
    aid = f"base/tables/{identifier(request.table_id)}.csv"
    query = request.query
    with DataService(cache_dir, query.profile or "personal_free") as service:
        explicit_limit = "limit" in query.model_fields_set
        page_size = query.limit if explicit_limit else 2000
        limit = query.model_copy(update={"limit": page_size})
        first = service.query(limit)
        version = first["data_version"]
        subjects = first["results"]
        subject_versions = [(sub["subject"], sub["instrument_id"], sub["data_version"]) for sub in subjects]
        all_rows = [list(sub["rows"]) for sub in subjects]
        if not explicit_limit:
            stop = max((sub["total"] for sub in subjects), default=0)
            for offset in range(query.offset + page_size, stop, page_size):
                page = service.query(limit.model_copy(update={"offset": offset}))
                results = page["results"]
                if [
                    (sub["subject"], sub["instrument_id"], sub["data_version"]) for sub in results
                ] != subject_versions:
                    raise WorkspaceError("data_version_changed_during_import", 409)
                for target, sub in zip(all_rows, results, strict=True):
                    target.extend(sub["rows"])
        rows = [
            {
                **row,
                **(
                    {"instrument_id": sub["instrument_id"]}
                    if sub["instrument_id"] and not row.get("instrument_id")
                    else {}
                ),
            }
            for sub, records in zip(subjects, all_rows, strict=True)
            for row in records
        ]
    if not rows:
        raise WorkspaceError("data_not_cached", 404)

    columns = list(dict.fromkeys(col for row in rows for col in row))
    dimensions = {
        field: field
        for field in ("measure_kind", "unit", "currency", "scale", "qualifier")
        if field in columns
    }
    price_columns = {"open", "high", "low", "close", "amount"}
    segment_amounts = {"revenue", "cost"} if first["dataset"] == "segments" else set()
    numeric_columns = price_columns | segment_amounts | {"value", "volume", "revenue_fraction"}
    dimension_columns = [c for c in columns if c in price_columns | segment_amounts | {"value"}]
    definitions = []
    for col in columns:
        values = [row[col] for row in rows if row.get(col) is not None]
        numeric = bool(values) and all(
            isinstance(v, (int, float)) and not isinstance(v, bool) for v in values
        )
        entry = {"col_id": col, "label": col, "dtype": "number" if numeric else "string"}
        if col in numeric_columns:
            entry["dtype"] = "number"
        if col in price_columns:
            entry.update(
                unit="currency" if col == "amount" else "currency/share",
                measure_kind="session_flow" if col == "amount" else "point_price",
            )
        elif col in segment_amounts:
            entry["unit"] = "currency"
        elif col == "revenue_fraction":
            entry["unit"] = "ratio"
        elif col == "volume":
            entry["unit"] = "shares"
        elif numeric and col not in dimension_columns:
            entry["unit"] = "number"
        definitions.append(entry)

    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=columns, lineterminator="\r\n")
    writer.writeheader()
    writer.writerows(rows)
    metadata = {
        "table_id": request.table_id,
        "title": request.title or request.table_id,
        "columns": definitions,
        "source_refs": request.source_refs,
        "row_dimensions": dimensions,
        "row_dimension_columns": dimension_columns,
        "data_version": version,
        "data_query": query.model_dump(mode="json", exclude_unset=True),
        "coverage": first["coverage"],
        "missing": first["missing"],
        "total_available": sum(sub["total"] for sub in first["results"]),
    }
    return project.put(aid, {"csv": stream.getvalue(), "metadata": metadata}, request.expected_etag)

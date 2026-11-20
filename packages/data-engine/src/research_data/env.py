"""Load local Studio defaults without searching the working directory."""

import os
import re
from pathlib import Path

ASSIGNMENT = re.compile(r"^\s*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$")
QUOTED = re.compile(r"""^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')[ \t]*(?:#.*)?$""")


def _source_env_file():
    source = Path(__file__).resolve()
    if source.parts[-5:-1] == ("packages", "data-engine", "src", "research_data"):
        return source.parents[4] / ".env"
    return None


def _value(text):
    if text.startswith(('"', "'")):
        match = QUOTED.fullmatch(text)
        if not match:
            return None
        quoted = match[1]
        # Preserve Windows path separators and literal backslashes before other characters.
        return re.sub(r"\\([" + re.escape(quoted[0]) + r"\\])", r"\1", quoted[1:-1])
    return re.split(r"^#|[ \t]+#", text, maxsplit=1)[0].rstrip()


def load_studio_env():
    """Fill only missing environment variables from the selected UTF-8 file."""
    explicit = os.environ.get("RESEARCH_STUDIO_ENV_FILE")
    try:
        path = Path(explicit).expanduser() if explicit else _source_env_file()
        if path is None:
            return
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except (OSError, UnicodeError, RuntimeError, ValueError):
        return
    for line in lines:
        if match := ASSIGNMENT.fullmatch(line):
            key, text = match.groups()
            value = _value(text)
            if value is not None and "\0" not in value:
                os.environ.setdefault(key, value)

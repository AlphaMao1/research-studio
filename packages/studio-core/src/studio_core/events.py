"""Watch a project's durable assets and publish content-addressed changes."""

import asyncio
from contextlib import aclosing
from pathlib import Path
from time import monotonic

from research_data.storage import now
from watchfiles import awatch

from .workspace import asset_for_file


async def watch(project, *, heartbeat_ms=15000):
    def candidate(path):
        parts = path.parts
        return bool(
            parts
            and parts[0] in {"base", "research", "models", "ledger", "threads"}
            and not any(part.startswith(".") or part.endswith((".tmp", ".lock")) for part in parts)
        )

    def watch_filter(change, path):
        relative = Path(path).relative_to(project.root)
        return relative.as_posix() == "project.json" or candidate(relative)

    def hashes(aids):
        result = {}
        failed = set()
        for aid in sorted(aids):
            try:
                result[aid] = project.etag(aid)
            except OSError:
                # A locked or inaccessible file isn't evidence of a deletion.
                failed.add(aid)
            except ValueError:
                pass
        return result, failed

    known, retry_aids = await asyncio.to_thread(lambda: hashes(project.ids()))
    seq = 0
    first = True
    last_sent = monotonic()
    # Reconcile the initial snapshot once the watcher is subscribed.
    events = awatch(
        project.root,
        watch_filter=watch_filter,
        debounce=120,
        step=30,
        rust_timeout=min(heartbeat_ms, 500),
        yield_on_timeout=True,
    )
    async with aclosing(events):
        async for changes in events:
            aids = retry_aids.copy()
            rescan = first
            for _, path in changes:
                relative = Path(path).relative_to(project.root)
                if aid := asset_for_file(relative):
                    aids.add(aid)
                elif candidate(relative):
                    rescan = True
            if rescan:
                aids.update(known)
                aids.update(await asyncio.to_thread(project.ids))
            if first:
                first = False
                last_sent = monotonic()
                yield None
            if aids:
                current, retry_aids = await asyncio.to_thread(hashes, aids)
                changed = {aid: etag for aid, etag in current.items() if etag != known.get(aid)}
                if changed:
                    for aid, etag in changed.items():
                        if etag is None:
                            known.pop(aid, None)
                        else:
                            known[aid] = etag
                    seq += 1
                    last_sent = monotonic()
                    yield {
                        "seq": seq,
                        "changed_assets": list(changed),
                        "etags": changed,
                        "timestamp": now(),
                    }
            if (monotonic() - last_sent) * 1000 >= heartbeat_ms:
                last_sent = monotonic()
                yield None

# Studio core

The CLI and local FastAPI share the file workspace and modeling services. Run the Stage 2 helper with `python .cursor/skills/verify-research-studio/verify_studio.py --temp-parent <disposable-parent>` from the installed workspace environment.

| User flow | Live evidence |
| --- | --- |
| Start a qualitative industry project | Create it and save a Markdown-only note via CLI. Read the asset tree over HTTP before adding table/chart assets. |
| Compare industry peers | Save CSV and metadata, filter the comparisons via CLI, resolve the standalone chart and a source citation, and confirm a stale ETag produces HTTP 412 and CLI code 3. |
| Read a filing from the local library | Save a source with a content-addressed PDF reference. Verify the returned byte slice, 206 status and content range. |
| Model a company from cached facts | Seed a disposable Stage 1 Parquet cache with a representative annual filing fixture. Import it via CLI, verify the data version, and run a cash and revenue model over two forecast periods. |
| Explore and pin | Compare scenarios, check sensitivity and waterfall data, pin a prior run, edit the scenario and resolve a Markdown document containing both the snapshot and the updated live output. |
| Observe file changes | Start the event stream against the health-checked service, make a CLI edit and compare the event's SHA-256 with the persisted asset. |

The helper uses one loopback server and an isolated cache and workspace. It sends no upstream requests. The Stage 1 helper covers live providers separately.

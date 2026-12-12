# Deploying Research Studio Demo Sandbox to Google Cloud Run

Research Studio ships with a zero-secret, self-contained **Demo Sandbox** (`Dockerfile` + bundled `examples/workspace` & offline `examples/cache`). Each Cloud Run container boots into an ephemeral sandbox copy of the flagship post-IPO **Anthropic (`NASDAQ: ANT`)** workspaces (`anthropic-s1` / `anthropic-ant-zh`) plus **Duan Yongping × PDD Holdings (`NASDAQ: PDD`)** (`pdd-duan-zh`), serves the full bilingual EN/ZH SPA + REST API, disables outbound market-data fetches (`403 demo_fetch_disabled`), keeps `/mcp` locked to loopback only, and exposes a one-click **Reset** control in the UI.

## Option A — One-Command CLI Deploy (Recommended)

Prerequisites: [Google Cloud CLI (`gcloud`)](https://cloud.google.com/sdk/docs/install) authenticated to your GCP project with Cloud Run + Cloud Build enabled.

```bash
gcloud run deploy research-studio \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --memory 1Gi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --set-env-vars STUDIO_DEMO_MODE=1
```

Cloud Run automatically builds the multi-stage `Dockerfile` via Cloud Build and prints the live HTTPS URL (`https://research-studio-xxxx.a.run.app`).

## Option B — Zero-CLI Deploy via Google Cloud Console

1. Open **Cloud Run** in Google Cloud Console and click **Deploy container → Service**.
2. Choose **Continuously deploy from a repository (Cloud Build)** and connect `AlphaMao1/research-studio` (`main` branch, build type: **Dockerfile**).
3. Configure:
   - **Region**: `us-central1` (Always Free tier eligible)
   - **Authentication**: Allow unauthenticated invocations
   - **Container port**: `8080`
   - **Memory**: `1 GiB`, **Max instances**: `3`
   - **Env var**: `STUDIO_DEMO_MODE=1`
4. Click **Create**.

## Local Verification Before Deploying

```bash
# Run the exact demo sandbox locally (zero API keys required)
uv run studio serve --demo --host 127.0.0.1 --port 8765
```

Or verify the Docker image locally:

```bash
docker build -t research-studio-demo .
docker run --rm -p 8080:8080 research-studio-demo
```

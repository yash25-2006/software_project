# pgadmin-lite

A minimal Flask-based frontend to connect to a PostgreSQL server and run SQL/DDL (tables, functions, triggers).

Quick start

1. Create a virtual environment (optional):

```bash
python -m venv .venv
source .venv/bin/activate  # on Windows use `.venv\\Scripts\\activate`
```

2. Install dependencies:

```bash
pip install -r requirements.txt
```

3. Run the app:

```bash
python app.py
```

4. Open http://127.0.0.1:5000 in your browser, enter Postgres connection details, then run SQL, create tables, functions, or triggers.

New features added:

- Results grid: query results render as a tabular grid with column headers.
- CSV export: download table data or query results as CSV directly from the UI.
- Disconnect: a `/disconnect` endpoint and UI flow to clear the current connection.
- Safe identifier handling: server-side quoting helper (`quote_ident`) to avoid SQL injection when building DDL statements.
- Server-side helpers: endpoints for `drop_table` and `query_csv` for safe table operations and CSV downloads.

These improvements make the app more usable for exploration and quicker to operate like a lightweight pgAdmin.

GitHub Copilot integration

This project now includes a Copilot panel in the bottom result area and a `/api/copilot/chat` backend route for SQL help, explanation, and generation.

Requirements for the Copilot panel:

1. Python 3.11+
2. GitHub Copilot CLI installed and signed in on the same machine
3. The Copilot Python SDK importable as the `copilot` module

Install the SDK from the official repository:

```bash
pip install "github-copilot-sdk @ https://github.com/github/copilot-sdk/archive/refs/heads/main.zip#subdirectory=python"
```

Or install it from a local SDK checkout, following the reference workflow:

```bash
cd path/to/copilot-sdk-repo
cd python
pip install -e ".[telemetry,dev]"
```

Install the CLI and authenticate it:

```bash
npm install -g @github/copilot
copilot login
```

You can also start the GitHub approval flow directly from the app:

1. Open the `Copilot` tab in the result panel.
2. Click `GitHub Login`.
3. The app will show a device code and open the GitHub approval page.
4. Complete GitHub sign-in and approve the device.
5. Click `Confirm Approval` in the app, then retry your Copilot request.

On Windows, this project auto-detects the real CLI executable at `copilot.cmd` when it is installed globally.

If the SDK is not installed into the same environment as `pgadmin-lite`, point the app at the directory that contains the `copilot` package:

```bash
# PowerShell
$env:COPILOT_SDK_PATH = "C:\path\to\copilot-sdk\python"
python app.py
```

Optional environment variables:

```bash
# PowerShell
$env:COPILOT_MODEL = "gpt-5.4"
$env:COPILOT_TIMEOUT_SECONDS = "60"
```

If the requested model is unavailable for your Copilot account, the app automatically falls back to the first compatible model exposed by the CLI.

Using the Copilot panel:

1. Click `Copilot` in the top action bar or the `Copilot` tab in the result panel.
2. If GitHub approval is required, use `GitHub Login` and `Confirm Approval` first.
3. Describe the SQL you want in the Copilot chat box and send it once.
4. Copilot opens the generated result as its own editor tab beside `query.sql`.
5. Use the contextual `Insert SQL` action only when you want to copy the generated SQL into the main query editor.

Security note: This is a minimal admin prototype intended for local/trusted use only. It executes raw SQL on the connected database.

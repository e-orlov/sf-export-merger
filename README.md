# SF Export Merger

A Google Apps Script that merges Screaming Frog scheduled crawl exports from Google Drive into flat, Looker Studio-ready data sources — one file per export type, with a `crawl_date` column on every row.

---

## The Problem

Screaming Frog's scheduled crawl feature exports each run as a standalone Google Sheets file in a timestamped subfolder. There is no built-in way to consolidate those exports into a single document across multiple crawl runs. This is a deliberate design decision by the Screaming Frog team, not an oversight — but it means you can't build time-series charts in Looker Studio out of the box.

SF Export Merger fills that gap.

---

## What It Does

- Scans the timestamped subfolders in your Screaming Frog Drive project folder
- For each export type (e.g. `internal_all`, `internal_html`), appends all rows into a single output file
- Prepends `crawl_date` and `crawl_datetime` to every row, derived from the source file's Drive creation timestamp
- Tracks imported files by ID — reruns are safe and never duplicate data
- Creates and maintains a control spreadsheet (`_sf_import_control`) with settings, a file registry, an import log, and an error log
- Supports manual, daily, and weekly automated triggers

---

## Requirements

- **Screaming Frog SEO Spider** with a licensed scheduled crawl configured
- Screaming Frog output settings:
  - **Output Mode:** Create timestamped folder in output
  - **Spreadsheet Format:** Google Sheets (`.gsheet`)
- A **Google account** with access to the Drive folder where Screaming Frog exports
- A copy of the **SF Export Merger Google Sheet** (see Setup below)

No Node.js. No npm. No `clasp`. No external APIs. No Google Cloud project required.

---

## Drive Folder Structure

Screaming Frog creates this structure automatically when configured correctly:

```
Screaming Frog SEO Spider/
  Your Project Name/          ← paste this folder's URL into the sidebar
    2026.05.19.00.10.05/
      internal_all
      internal_html
      response_codes_success_(2xx)
      ...
    2026.05.20.00.10.08/
      internal_all
      internal_html
      response_codes_success_(2xx)
      ...
```

After the first import run, SF Export Merger adds the following to the same project folder:

```
    _sf_import_control              ← control spreadsheet (settings, log, registry, errors)
    looker_datasource_internal_all
    looker_datasource_internal_html
    looker_datasource_response_codes_success_(2xx)
    ...
```

The script reads only from timestamped subfolders. It never imports files that sit directly in the project folder root.

---

## Setup

### 1. Configure Screaming Frog

In your scheduled task, go to **Exports → Output Settings** and set:
- Output Mode → **Create timestamped folder in output**
- Spreadsheet Format → **Google Sheets (*.gsheet)**

Connect a Google Drive account and let at least one scheduled crawl run so there is data to import.

### 2. Copy the Google Sheet

Make a copy of the SF Export Merger template sheet. On first open, authorize the script when prompted. It needs Drive access to read your export files and create output files.

### 3. Open Setup

In the sheet, click **SF Export Merger → Open Setup**.

### 4. Enter your project folder URL

Paste the URL of your Screaming Frog task folder (the one containing the timestamped subfolders, not the parent Screaming Frog root folder).

Google Drive folder URLs look like:
```
https://drive.google.com/drive/folders/FOLDER_ID
https://drive.google.com/drive/u/0/folders/FOLDER_ID
```

### 5. Choose a trigger

| Option | Behaviour |
|--------|-----------|
| Manual | No automatic runs — use **Run Import Now** from the menu |
| Daily | Runs at approximately 3 am in the script's timezone |
| Weekly | Runs on Monday at approximately 3 am |

### 6. Save or Save & Run Import Now

- **Save** — validates the folder, stores settings, sets the trigger. No data is imported yet.
- **Save & Run Import Now** — does everything Save does, then immediately imports all existing crawl data.

---

## Output Format

Each output file has a single tab named `data`. The column layout is:

```
crawl_date | crawl_datetime | [original Screaming Frog columns...]
```

| Column | Format | Source |
|--------|--------|--------|
| `crawl_date` | `YYYY-MM-DD` | Drive file creation timestamp |
| `crawl_datetime` | `YYYY-MM-DD HH:mm:ss` | Drive file creation timestamp |

The header row is written once. Subsequent imports append data rows only.

---

## Control Spreadsheet (`_sf_import_control`)

| Tab | Contents |
|-----|----------|
| `settings` | Project folder URL, trigger frequency, last run timestamp |
| `output_registry` | Maps each source file name to its output spreadsheet ID and URL |
| `import_log` | One row per imported file: ID, name, crawl date, row count, status |
| `errors` | Per-file errors with stage, message, and stack trace |

Import deduplication is based on `source_file_id`. The same file is never imported twice regardless of how many times the script runs.

---

## Looker Studio

Connect any `looker_datasource_*` file as a Google Sheets data source in Looker Studio. Select the `data` tab. Use `crawl_date` as your date dimension.

---

## Limits

| Limit | Value | Notes |
|-------|-------|-------|
| Google Sheets max cells | 10,000,000 per file | Monitor row counts in `import_log` for large sites |
| Google Sheets max size | 100 MB per file | |
| Apps Script runtime | 6 minutes per execution | Script is idempotent — the next trigger run continues where the previous left off |

---

## Menu Reference

| Menu item | Action |
|-----------|--------|
| Open Setup | Opens the configuration sidebar |
| Run Import Now | Runs an import using saved settings |
| Remove Triggers | Deletes all scheduled triggers for this script |

---

## Files

| File | Description |
|------|-------------|
| `Code.gs` | All server-side Apps Script logic |
| `Sidebar.html` | Setup sidebar UI — HTML, CSS, and JavaScript |

---

## License

MIT

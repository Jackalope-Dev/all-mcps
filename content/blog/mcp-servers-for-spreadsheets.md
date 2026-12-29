---
title: "MCP Servers for Spreadsheets: Configs and Prompts"
description: "Compare MCP servers for spreadsheets, copy an Excel client config, and adapt task prompts for local workbooks or Google Sheets."
author: "caden-sumner"
date: 2026-12-29
slug: "mcp-servers-for-spreadsheets"
tags: ["Using MCP", "spreadsheets", "Excel", "Google Sheets"]
image: "https://app.lopebase.com/api/content/images/dcad1371-5872-4343-a2d2-6774a44ae34b/cover-2cf5b18a9a4f9140.png"
image_alt: "MCP Servers for Spreadsheets: Configs and Prompts"
image_kind: "title_card"
faq: [{"q":"Do spreadsheet MCP servers require Microsoft Excel?","a":"Haris-musa/excel-mcp-server supports editing workbook files without Microsoft Excel installed. Separately test the formulas and workbook features your task depends on."},{"q":"Which server should I choose for a workbook open in Excel?","a":"Negokaz/excel-mcp-server documents Windows live editing. Choose it when that behavior is required, and test it with a disposable workbook before using a shared working file. Its live-editing and screenshot features are Windows-only."},{"q":"Can I use these examples with CSV or older XLS files?","a":"Don't assume the same input path works. Haris-musa documents CSV import through import_csv and says legacy .xls files are unsupported. For this walkthrough, prepare an .xlsx workbook or import CSV data before applying the task template."}]
---

Choose a spreadsheet MCP server based on where the spreadsheet lives and what you need to change. For local Excel files, start with [haris-musa/excel-mcp-server](https://github.com/haris-musa/excel-mcp-server). For shared Google Sheets, consider [xing5/mcp-google-sheets](https://github.com/xing5/mcp-google-sheets). If your workflow needs Windows live editing or sheet screenshots, look at [negokaz/excel-mcp-server](https://github.com/negokaz/excel-mcp-server). Their documented differences are compared below.

Use the task template first, then copy the matching setup. The examples keep workbook identity, source ranges, formulas, and verification explicit so you can check the result cell by cell.

## Copy a Spreadsheet Task Template

Replace the bracketed fields before giving this prompt to your agent. This is a task prompt, not server configuration.

```text
Spreadsheet task

Workbook: [absolute Excel file path OR Google spreadsheet ID]
Source tab: [exact tab name]
Source range: [bounded range, such as A1:C100]
Header row: [row number]
Task: [specific calculation, cleanup, or transformation]
Destination: [exact tab and range]
Output type: [literal values OR spreadsheet formulas]

Before editing:
1. Confirm the workbook and tab exist.
2. Read the source headers and destination cells.
3. Report conflicting destination data or unexpected columns.
4. Show the proposed changes and wait for approval.

After approval:
1. Apply only the proposed changes.
2. Read back the destination values and any written formulas.
3. Report changed ranges, checks performed, and unresolved cells.
4. Do not claim a formula result was verified if it was unavailable.
```

Make the task concrete: “Calculate quantity times unit price in D2:D4” gives you a clearer acceptance test than “finish this workbook.” Choose formulas when the sheet should respond to later input changes. Choose literal values when you want a fixed output snapshot.

Treat the approval step as an instruction to the agent, not an access-control boundary. For your first run, use a disposable workbook copy and a destination you can inspect easily.

## Choose a Server for Your Spreadsheet

![Three spreadsheet server workflows: local workbook editing, desktop live editing, and cloud spreadsheet access.](https://app.lopebase.com/api/content/images/dcad1371-5872-4343-a2d2-6774a44ae34b/0-6a87ef267f00853b.png)

These are separate community projects. The two Excel servers share a repository name, so keep the maintainer name in your setup notes.

| Server | Best fit | Setup and access | Read/write scope and deployment | Main limitation to check |
| --- | --- | --- | --- | --- |
| [haris-musa/excel-mcp-server](https://github.com/haris-musa/excel-mcp-server) | Editing workbook files and creating charts or PivotTables without Excel installed | Python tooling through `uvx`; local files need no Google credentials | Reads and writes workbook files; the configuration below launches a local stdio process | Its built-in calculator cannot reproduce every Excel formula |
| [negokaz/excel-mcp-server](https://github.com/negokaz/excel-mcp-server) | Cell editing, especially Windows live-editing workflows | Node.js and an npm launcher; local file access | Reads and writes values and formulas through a locally launched server | Live editing and sheet screenshots are Windows-only; reads have a configurable paging cell limit |
| [xing5/mcp-google-sheets](https://github.com/xing5/mcp-google-sheets) | Working directly in shared Google Sheets | Google Cloud setup; service account or user OAuth credentials | Reads and modifies Google Sheets through Google APIs; can run as a local process | Requires cloud access and is subject to Google API quotas |

The capabilities in this table come from the projects' own documentation, rather than a comparative benchmark. Google documents the underlying [Sheets API quotas](https://developers.google.com/workspace/sheets/api/limits) separately.

Pick haris-musa for the Excel example below: its file-oriented workflow fits a bounded calculation in a workbook copy. Pick negokaz when Windows live editing is an explicit requirement. Pick xing5 when the shared Google spreadsheet must remain the working document; exporting it just for the agent adds another artifact to reconcile.

For a broader shortlist, AllMCPs helps you find, inspect, and install MCP servers. Start with the [Workplace & Productivity MCP server hub](https://allmcps.com/best/workplace-productivity), then check each candidate's repository against your required spreadsheet operations.

## Connect a Local Excel Workbook

For haris-musa/excel-mcp-server, install `uv` first, create a dedicated workbook folder, and put a disposable `.xlsx` file there. The project's README documents this configuration for clients that use `mcpServers`, including manual Claude Desktop setup.

```json
{
  "mcpServers": {
    "excel": {
      "command": "uvx",
      "args": [
        "excel-mcp-server",
        "stdio",
        "--allow-dir",
        "/absolute/path/to/workbooks"
      ]
    }
  }
}
```

Replace the folder path with a real absolute path. Add the block to Claude Desktop's configuration and restart the application. If the application cannot locate `uvx`, replace `command` with its absolute executable path. The launch arguments and manual setup are documented in the [server README](https://github.com/haris-musa/excel-mcp-server).

Check your installed server against that documentation before copying arguments. If a launch option is rejected, don't assume a README example applies to an older installation.

The example uses Claude Desktop's configuration format. For another client, use the matching wrapper from [MCP server configuration JSON templates](https://allmcps.com/blog/mcp-server-configuration-json).

For the first spreadsheet request, ask the agent to identify the workbook's tabs and read a small source range. Don't combine connection testing with a large cleanup operation. You want a recognizable header row before you ask for writes.

Once the example works, keep the installed server and your saved prompts reproducible with the [server version-pinning workflow](https://allmcps.com/blog/pin-mcp-server-version-claude-cursor).

## Fill In the Template for an Excel Calculation

Create `orders-demo.xlsx` in the configured workbook folder. Name a tab `Orders`, then paste this tab-separated fixture into A1. This is invented sample data for the walkthrough.

```text
Item	Quantity	Unit price	Line total
Widget	2	12.50	
Cable	3	4.00	
Stand	1	18.00	
```

Use this filled-in task:

```text
Workbook: orders-demo.xlsx in the configured workbook folder
Source tab: Orders
Source range: A1:C4
Header row: 1
Task: Calculate Quantity multiplied by Unit price for each data row.
Destination: Orders!D2:D4
Output type: Spreadsheet formulas

Read A1:D4 first. Confirm that D1 is "Line total" and D2:D4
are empty. Propose the formulas and wait for approval.

After approval, write only D2:D4. Read back both the formulas
and their values. Expected values are 25, 12, and 18.
Do not change source data or formatting.
```

For this fixture, the proposed formulas should be `=B2*C2`, `=B3*C3`, and `=B4*C4`. Their expected values are 25, 12, and 18; the three line totals sum to 55. Those are acceptance checks for this example, not reported test results.

The linked [tool reference](https://github.com/haris-musa/excel-mcp-server/blob/main/TOOLS.md) documents `write_range` with `path`, `sheet`, `at`, and `rows`. It defines `at` as the top-left destination cell and permits a path relative to the allowed folder. After approval, the corresponding tool arguments are:

```json
{
  "path": "orders-demo.xlsx",
  "sheet": "Orders",
  "at": "D2",
  "rows": [
    ["=B2*C2"],
    ["=B3*C3"],
    ["=B4*C4"]
  ]
}
```

For verification, that reference documents `read_range` with `mode: "formulas"` or `mode: "values"`. Read D2:D4 in both modes. If a response includes `next_range`, use it as the next read's `range` before declaring the read complete.

These are server-specific tool arguments, not a complete protocol request. MCP tool discovery and invocation are defined in the official [MCP tools specification](https://modelcontextprotocol.io/specification/latest/server/tools). Check the installed server's `tools/list` response before using the example: each tool's `inputSchema` defines its accepted arguments. Don't translate these names to another spreadsheet server by guesswork.

## Adapt the Example for Google Sheets

Use xing5/mcp-google-sheets when your source is already a Google spreadsheet. Its repository documents service account and user OAuth authentication. For the service account workflow, follow its Google Cloud preparation steps and share the intended Drive folder with the service account's email address.

The documented service account client configuration uses the following environment variables. The example below omits the README's optional `@latest` package selector; use a deliberately pinned installation for repeatable work.

```json
{
  "mcpServers": {
    "google-sheets": {
      "command": "uvx",
      "args": ["mcp-google-sheets"],
      "env": {
        "SERVICE_ACCOUNT_PATH": "/absolute/path/to/service-account.json",
        "DRIVE_FOLDER_ID": "YOUR_SHARED_FOLDER_ID"
      }
    }
  }
}
```

Replace both placeholders. `SERVICE_ACCOUNT_PATH` points to the credential file; `DRIVE_FOLDER_ID` identifies the shared folder. Neither placeholder is the spreadsheet ID that belongs in your task. See the [project setup instructions](https://github.com/xing5/mcp-google-sheets) for credential preparation and its ID reference.

For a useful variant of the Excel task, request fixed values in a prepared output tab. First create `Orders` with the sample fixture and an empty `Review` tab in your test spreadsheet.

```text
Use Google spreadsheet ID [YOUR_SPREADSHEET_ID].
Read Orders!A1:C4 and confirm the headers.
Calculate quantity times unit price.
Propose writing the literal values 25, 12, and 18 to the
existing Review tab at A2:A4, then wait for approval.
Stop if the destination contains data.
After writing, read Review!A2:A4 back and compare every value.
```

Have the client discover the installed server's tools and inspect their advertised schemas before constructing calls. The Excel argument block above is not compatible merely because both servers edit cells; use the Google Sheets server's [documented tools](https://github.com/xing5/mcp-google-sheets) and the schemas returned by your installation.

Keep initial reads bounded. For larger recurring tasks, account for the underlying [Google Sheets API usage limits](https://developers.google.com/workspace/sheets/api/limits); a successful small example doesn't establish that an unrestricted workbook scan will fit your workload.

## Catch Spreadsheet Mistakes Before Expanding the Task

Test the behavior your workbook actually needs. A successful numeric write is a narrow check. Before using a server on an important workbook, run this acceptance sequence on a copy:

1. Read a text identifier with leading zeros, a date, a blank cell, and a formula.
2. Write into a small empty destination and read it back.
3. Inspect the formula text separately from its displayed result.
4. Open the saved workbook in its usual spreadsheet application.
5. Check any charts, validation rules, merged cells, or other workbook features you depend on.

Be precise about formulas. Haris-musa's [README](https://github.com/haris-musa/excel-mcp-server) documents a built-in calculator with limitations. If a formula result is unavailable, report it as unresolved. Don't replace it with zero or describe it as verified.

Avoid “clean up the sheet” as the first real task. Instead, specify which columns may change, how blanks should be handled, and where rejected rows should go. For deduplication, define the key: identical product names and identical order IDs are different rules.

Also avoid rerunning a write blindly after an unclear response. Read the destination first and compare it with the proposed change. For this example, matching formulas in D2:D4 mean you should verify the result before attempting another edit.

If a particular workbook feature fails, reduce it to a small spreadsheet that still reproduces the problem. Include the affected range, original cell types, requested operation, and observed output in a [reproducible MCP error report](https://allmcps.com/blog/mcp-error-reports-maintainers-can-reproduce).

## FAQ

### Do spreadsheet MCP servers require Microsoft Excel?

Haris-musa/excel-mcp-server supports editing workbook files without Microsoft Excel installed. Separately test the formulas and workbook features your task depends on.

### Which server should I choose for a workbook open in Excel?

Negokaz/excel-mcp-server documents Windows live editing. Choose it when that behavior is required, and test it with a disposable workbook before using a shared working file. Its live-editing and screenshot features are Windows-only.

### Can I use these examples with CSV or older XLS files?

Don't assume the same input path works. Haris-musa documents CSV import through `import_csv` and says legacy `.xls` files are unsupported. For this walkthrough, prepare an `.xlsx` workbook or import CSV data before applying the task template.

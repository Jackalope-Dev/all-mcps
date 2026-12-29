---
title: "4 MCP Servers for Calendars, Compared"
description: "Compare four MCP servers for calendars across Google, Microsoft 365, Apple Calendar, and CalDAV, with setup details and a working client config."
author: "caden-sumner"
date: 2026-12-29
slug: "mcp-servers-for-calendars"
tags: ["Using MCP", "calendars", "scheduling", "Google Calendar"]
image: "https://app.lopebase.com/api/content/images/2c77d5fd-25e0-4be3-b162-31723b4b0a06/cover-e4012a3346e28261.png"
image_alt: "4 MCP Servers for Calendars, Compared"
image_kind: "title_card"
faq: [{"q":"Which MCP server should I choose for Google Calendar?","a":"Start with nspady/google-calendar-mcp for direct Google Calendar integration. Its repository documents availability queries and event management. Test the operations you need on a dedicated calendar first."},{"q":"Can an Apple Calendar MCP server send invitations?","a":"Check the implementation rather than assuming invitation support from event creation. Puhavik's README lists attendees and organizers as read-only. Verify an invitation-specific workflow before choosing it for meeting scheduling."},{"q":"Can a calendar MCP server run remotely?","a":"Yes. Softeria's README and wyattjoh's CalDAV repository document HTTP operation. Choose a connection method your client supports and follow the server's authentication instructions."},{"q":"How should I check whether a server handles recurring events?","a":"Use a disposable series. Move one occurrence, inspect the unaffected occurrences, and then test a series-wide change separately. Require the agent to state the intended scope before each write."}]
---

Choose a calendar MCP server by where your calendars live and what your agent must do: summarize events, compare availability, change recurring appointments, or send invitations. Use the comparison below to narrow your options, then connect one server and test it before booking real meetings.

These four picks cover Google Calendar, Microsoft 365, calendars synced to a Mac, and CalDAV. Selection is based on each project's published setup instructions and documented calendar operations, rather than a hands-on benchmark. Projects without enough documentation to explain their setup and tradeoffs are outside this comparison.

## Quick picks for your calendar accounts

| Server | Best for | What sets it apart | Setup and connection |
|---|---|---|---|
| [nspady/google-calendar-mcp](https://github.com/nspady/google-calendar-mcp) | Google Calendar scheduling | Dedicated Google Calendar event and availability tools | Google Cloud OAuth credentials; local process option |
| [Softeria/ms-365-mcp-server](https://github.com/Softeria/ms-365-mcp-server/blob/main/README.md) | Outlook and Microsoft 365 calendars | A documented calendar tool preset | Microsoft sign-in through MSAL; local or self-hosted HTTP |
| [Puhavik/apple-calendar-mcp](https://github.com/Puhavik/apple-calendar-mcp) | Calendars synced to a Mac | EventKit access and recurring-occurrence edits | Build a local Swift binary; grant macOS access |
| [wyattjoh/caldav-mcp](https://github.com/wyattjoh/caldav-mcp) | Fastmail-tested CalDAV access | A CalDAV-focused integration over stdio or HTTP | Follow the repository's setup for the selected connection |

Treat invitation delivery, recurrence scope, and provider compatibility as separate requirements. Don't choose a scheduler from its provider name alone; use the operation-level checks below.

## Four calendar servers and their practical limits

### nspady/google-calendar-mcp

This is a Google Calendar integration. Its documented tools include `get-freebusy`, `create-event`, and `respond-to-event`. The repository's installation example uses `@cocal/google-calendar-mcp`; use that package name rather than deriving one from the repository name. Check the [server repository](https://github.com/nspady/google-calendar-mcp) for its setup and tool documentation.

The setup cost is a Google Cloud project and desktop OAuth credentials. Choose it for Google-centered scheduling rather than as a general calendar-provider adapter. Follow its [authentication guide](https://github.com/nspady/google-calendar-mcp/blob/main/docs/authentication.md) for account connection.

**Best for:** An agent that checks availability and manages events directly in Google Calendar.

### Softeria/ms-365-mcp-server

This server connects to Microsoft 365 through Microsoft Graph. Its [README](https://github.com/Softeria/ms-365-mcp-server/blob/main/README.md) documents `calendar` as a supported preset, so a calendar-focused launch is:

```bash
npx @softeria/ms-365-mcp-server --preset calendar
```

The same README documents MSAL authentication, `--read-only` to disable write operations, and local stdio or self-hosted HTTP operation. It also documents `--default-timezone`: this controls returned times for supported tools when a call omits its timezone. It doesn't set the timezone of every event you create.

Its tradeoff is breadth. Inspect the [calendar preset contents](https://github.com/Softeria/ms-365-mcp-server/blob/main/PRESETS.md) rather than assuming every exposed utility is calendar-specific. The preset includes concrete scheduling tools such as `get-schedule`, `find-meeting-times`, and `create-calendar-event`, alongside supporting utilities.

**Best for:** Outlook or Microsoft 365 scheduling through Graph without a desktop Outlook dependency.

### Puhavik/apple-calendar-mcp

This server accesses calendars through EventKit on macOS. Build it with the repository's `./build.sh`, configure your client to launch the binary, and grant macOS calendar access. The [README](https://github.com/Puhavik/apple-calendar-mcp) documents the build and permission steps.

Its recurring-event controls are documented under the README's conventions: `list_events` returns `occurrence_start`; pass that value to `get_event`, `update_event`, or `delete_event` to target an occurrence. The documented `span: "future"` option extends an operation to later occurrences. These are this server's parameters, so don't copy them into another server's calls.

Its limits include macOS-only operation and read-only attendees and organizers, as listed in the same README. Don't select it for an invitation workflow without verifying that workflow separately.

**Best for:** A Mac-based assistant that manages appointments in calendars already available through EventKit.

### wyattjoh/caldav-mcp

This is a calendar-focused CalDAV server whose [repository](https://github.com/wyattjoh/caldav-mcp) identifies Fastmail as its tested provider and documents stdio and HTTP operation. It is the pick here for evaluating a CalDAV connection rather than a Google- or Microsoft-specific integration.

Start with the repository's installation and authentication instructions for your selected connection. Before granting access to a real calendar, inspect the tools your client receives and confirm the reads and writes your workflow needs. Don't assume a free/busy tool, a particular update parameter, or a concurrency guarantee without checking the implementation's documentation.

The important limit is provider confidence: Fastmail-tested doesn't establish compatibility with every CalDAV service. Treat another provider's discovery, recurring events, and availability behavior as acceptance tests.

**Best for:** A Fastmail calendar workflow, or another CalDAV installation you can verify against a dedicated test calendar.

## Choose by the scheduling task you need to finish

![Four integration paths connect an AI assistant to Google Calendar, Microsoft 365, calendars on a Mac, or a CalDAV server.](https://app.lopebase.com/api/content/images/2c77d5fd-25e0-4be3-b162-31723b4b0a06/0-9cda6792d566db2c.png)

For Google-only accounts, start with nspady's server. For Microsoft 365, choose Softeria's server with the calendar preset. These recommendations follow the provider-specific setup documented in the [Google Calendar repository](https://github.com/nspady/google-calendar-mcp) and [Microsoft 365 README](https://github.com/Softeria/ms-365-mcp-server/blob/main/README.md).

On a Mac, choose the EventKit server for synced-calendar appointments. Its [documented read-only attendee fields](https://github.com/Puhavik/apple-calendar-mcp) are a reason to verify invitation requirements before committing to it.

For CalDAV, begin with Fastmail, the provider explicitly identified as tested in [wyattjoh's repository](https://github.com/wyattjoh/caldav-mcp), and validate other providers separately. Don't use “supports CalDAV” as your sole acceptance criterion.

Write down the operation you need to complete before installing anything. For “show my week,” require a bounded event query. For “find a meeting time,” specify the relevant calendars and working hours. For “move our weekly meeting,” require an explicit choice between one occurrence and the recurring series. Use those tasks to reject unsuitable options early.

To find alternatives beyond these picks, AllMCPs helps you find, inspect, and install MCP servers. Start with its [calendar server catalog](https://allmcps.com/tags/calendar), or its [Google Workspace MCP server hub](https://allmcps.com/best/google-workspace) if scheduling belongs alongside Gmail and Drive access. Return to each server's own documentation before selecting it.

## Connect Google Calendar with a working client config

For a concrete starting point, use Claude Desktop with nspady's server. First complete the repository's Google Cloud setup: enable the Calendar API, create desktop OAuth credentials, and download the credentials JSON file. Its [authentication documentation](https://github.com/nspady/google-calendar-mcp/blob/main/docs/authentication.md) covers the account connection process.

Add this entry to Claude Desktop's `claude_desktop_config.json`. Replace the credentials path with an absolute path on your machine. The package name and environment variable follow the [repository's client configuration](https://github.com/nspady/google-calendar-mcp).

```json
{
  "mcpServers": {
    "google-calendar": {
      "command": "npx",
      "args": ["-y", "@cocal/google-calendar-mcp"],
      "env": {
        "GOOGLE_OAUTH_CREDENTIALS": "/absolute/path/to/gcp-oauth.keys.json"
      }
    }
  }
}
```

Restart Claude Desktop and complete the server's [documented authentication flow](https://github.com/nspady/google-calendar-mcp/blob/main/docs/authentication.md) before requesting calendar operations.

If you already have other entries, merge `google-calendar` into the existing object rather than replacing the file. The [MCP server configuration JSON guide](https://allmcps.com/blog/mcp-server-configuration-json) covers the surrounding client configuration format.

Use a discovery request before a scheduling request:

> List the calendars available through Google Calendar. Show their names and IDs. Don't create, update, or delete anything.

Then choose the calendars explicitly:

> Check these calendar IDs for January 12, 2027, between 9:00 a.m. and 5:00 p.m. America/New_York. Suggest a 30-minute opening. Identify which calendars you checked, and don't create an event.

Supply the returned IDs in place of “these calendar IDs.” Treat these as example prompts, not guaranteed outputs. Require the agent to identify its inputs and propose a time before making a booking.

## Test calendar behavior before booking real meetings

Use a dedicated test calendar and events without attendees. Run the same acceptance sequence against whichever server you select. The following are proposed tests, not claims that every pick implements every operation.

1. **Confirm calendar identity.** Create two test calendars with distinguishable names. Ask the agent to list them, select one, and report the identifier it will use. Stop if it cannot distinguish the destination from your primary calendar.
2. **Check a timed appointment.** Ask it to create a 30-minute event with an explicit date and named timezone. Retrieve the event and compare its start, end, and destination calendar with the calendar application's display. Don't accept a prose confirmation alone.
3. **Check an all-day event.** Create a one-day test event and inspect it in the calendar application. Verify that it occupies the intended date and has no unwanted timed appointment alongside it.
4. **Check recurring-event scope.** Create a short test series. Ask the agent to move only the second occurrence, then inspect the first and third. Repeat separately for “this and future” only if the selected server documents that operation.
5. **Check availability across calendars.** Put overlapping test appointments on two calendars. Ask for a free slot in a window that includes both. Require the answer to name every calendar checked and its assumed timezone.
6. **Check a second edit.** Change a test event in the calendar application, then ask the agent to retrieve it again before another update. Confirm that the agent sees the external change and preserves fields you didn't ask it to modify.

Record the requested operation, calendar identifier, event identifier, supplied dates, returned dates, and what appeared in the calendar application. Keep the expected result beside the actual result. Use this record to isolate timezone mismatches or recurring-series mistakes.

Test invitation delivery separately, with a consenting test recipient, only after ordinary event creation works and the server documents the required operation. Require confirmation of the recipient, calendar, timezone, and recurrence scope before sending. Check the recipient's inbox or calendar directly rather than treating the event's appearance on your own calendar as proof of delivery.

If a test fails, use the [guide to reproducible MCP error reports](https://allmcps.com/blog/mcp-error-reports-maintainers-can-reproduce) to turn those details into a maintainer report. Remove credentials and private event details before sharing it.

## FAQ

### Which MCP server should I choose for Google Calendar?

Start with nspady/google-calendar-mcp for direct Google Calendar integration. Its [repository](https://github.com/nspady/google-calendar-mcp) documents availability queries and event management. Test the operations you need on a dedicated calendar first.

### Can an Apple Calendar MCP server send invitations?

Check the implementation rather than assuming invitation support from event creation. [Puhavik's README](https://github.com/Puhavik/apple-calendar-mcp) lists attendees and organizers as read-only. Verify an invitation-specific workflow before choosing it for meeting scheduling.

### Can a calendar MCP server run remotely?

Yes. [Softeria's README](https://github.com/Softeria/ms-365-mcp-server/blob/main/README.md) and [wyattjoh's CalDAV repository](https://github.com/wyattjoh/caldav-mcp) document HTTP operation. Choose a connection method your client supports and follow the server's authentication instructions.

### How should I check whether a server handles recurring events?

Use a disposable series. Move one occurrence, inspect the unaffected occurrences, and then test a series-wide change separately. Require the agent to state the intended scope before each write.

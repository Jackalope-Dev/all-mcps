---
title: "MCP Error Reports Maintainers Can Reproduce"
description: "Build MCP error reports with matched requests, sanitized responses, environment details, and a minimal reproduction maintainers can test."
author: "caden-sumner"
date: 2026-12-10
slug: "mcp-error-reports-maintainers-can-reproduce"
tags: ["Using MCP", "Building Servers", "bug reports", "debugging", "JSON-RPC"]
image: "https://app.lopebase.com/api/content/images/ed5bfcce-7dd8-4e9d-9593-e3575ea31124/cover-e924daa0a5d271ce.png"
image_alt: "MCP Error Reports Maintainers Can Reproduce"
image_kind: "title_card"
faq: [{"q":"Should I include the whole conversation?","a":"Start with the minimal failing exchange and necessary setup. Add preceding messages only when they affect reproduction. Review every attachment for sensitive data before sharing it."},{"q":"What if I only have an error code and a screenshot?","a":"Include them, but identify them as UI evidence. Add exact client and server versions, reproduction steps, and the time of failure. Don't reconstruct an alleged wire response from the screenshot."},{"q":"Should I remove request IDs from a public report?","a":"Keep a safe ID or replace it consistently across the request and response. Preserve its JSON type. The matching requirement is documented in the MCP base message definitions."},{"q":"Can I replay a captured request to confirm the bug?","a":"Only when you understand its effects and have a safe test environment. Check the outcome of an earlier state-changing operation first. A useful report can explicitly say that replay was withheld because the original outcome was unknown."}]
---

A useful MCP error report includes the failing request, its matching response or local exception, and the setup needed to reproduce it. A screenshot of an error code leaves too much unresolved. Capture one attempt, preserve the relevant types and message structure, and remove secrets before sharing it.

This workflow turns a failed call into a small support bundle. For the meanings of individual codes and the choice between JSON-RPC errors and tool errors, use [MCP server error handling: protocol versus tool errors](https://allmcps.com/blog/mcp-server-error-handling-protocol-tool-errors). Here, the goal is to give a maintainer enough evidence to reproduce your specific failure.

## Capture a Report a Maintainer Can Use

Before restarting the client or changing configuration, collect these items:

1. **Expected and actual behavior:** Name the operation and describe the observed failure without guessing its cause.
2. **One failing exchange:** Save the request and matching response, or explicitly state that no response was observed.
3. **Failure location:** Record whether the evidence came from a received message, an HTTP response, or a local exception.
4. **Reproduction environment:** Include client, server, SDK if known, transport, and exact installed versions.
5. **Minimal steps:** Describe the smallest safe sequence that reproduces the failure.
6. **Sanitization notes:** Explain which values you replaced and whether the sanitized example still reproduces it.

Keep originals in a restricted local location. Prepare a separate copy for the issue tracker. Treat raw responses, tool arguments, and logs as potentially sensitive; review them under the practices in the [MCP security guide](https://allmcps.com/mcp-security).

Don't delay a report because you lack server access. Mark unavailable evidence as unavailable. A precise client-side report is more useful than an invented account of what happened inside the server.

## Extract the Actual Error Code Before Changing Anything

For a saved JSON-RPC error response, this command prints the fields you need:

```bash
jq '{id, code: .error.code, message: .error.message, data: .error.data}' response.json
```

Run it locally. It extracts information; it doesn't redact it. Review the output before pasting it anywhere.

The [MCP base message definitions](https://modelcontextprotocol.io/specification/2025-11-25/basic) define an error object with an integer `code`, a string `message`, and optional `data`. Preserve the complete response in your private capture. The short extraction is useful for an issue's description, but it can omit context needed for reproduction.

If `.error.code` is absent, don't assign one yourself. A tool failure can arrive in a result with `isError: true`, as described in the [official tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools). Save that result instead. For a local exception, record its class or name, structured fields exposed by the client, message, and relevant stack frames.

Use explicit wording in the report:

> The client displayed a timeout. No matching JSON-RPC response appears in the captured interval. Server execution status is unknown.

That wording separates observation from inference. Avoid “the server returned a timeout” unless your evidence actually contains such a response.

## Match the Request to the Right Response

Save both sides of the exchange. Under the [MCP base protocol](https://modelcontextprotocol.io/specification/2025-11-25/basic), responses carry the corresponding request ID, except for error cases where a malformed request prevents the ID from being read. Preserve its JSON type: the string `"7"` and the number `7` are different values.

For a capture already stored as one JSON message per line, this command selects messages with numeric ID `7`:

```bash
jq -c 'select(.id == 7)' capture.jsonl
```

For string ID `"7"`, use:

```bash
jq -c 'select(.id == "7")' capture.jsonl
```

These commands assume valid JSON messages, without timestamp prefixes or HTTP framing. Don't run them against an unprocessed SSE stream or a mixed application log. For a parse failure, preserve the original malformed bytes privately; converting the capture into valid JSON would remove the evidence.

Also record the connection or process boundary. Treat the ID as one part of the match. Include the direction, timestamp with timezone, and surrounding request method so the maintainer can distinguish separate captures.

If your current logs don't expose that relationship, the [MCP server logging and observability guide](https://allmcps.com/blog/mcp-server-logging-observability) explains the surrounding logging work. Keep the issue attachment limited to the relevant interval rather than exporting the whole session.

## Sanitize the Capture Without Removing the Failure

Make replacements that preserve the property under investigation. If an argument is accidentally encoded as a string, keep it a string. If a field is missing, leave it missing. Don't repair a request while preparing evidence.

For example, this synthetic request preserves a string-valued `arguments` field:

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "method": "tools/call",
  "params": {
    "name": "lookup_document",
    "arguments": "{\"document_id\":\"DOC-42\"}"
  }
}
```

The tool name and document ID are placeholders. The example illustrates a capture shape, not an installed server. The [official tool-call definition](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) places the tool name in `params.name` and arguments in an object. Replacing the string above with an object would erase the defect you're trying to demonstrate.

Review each shared file for authorization headers, cookies, credentials in URLs, environment variable values, document contents, and private paths. Error messages and stack traces need the same review as requests. The [MCP security guide](https://allmcps.com/mcp-security) provides the broader handling guidance.

Use consistent substitutions across files: replace the same private repository with the same placeholder every time. Preserve capitalization, punctuation, or length only when they're relevant to the failure and safe to disclose.

A generic search-and-replace script shouldn't be your final review. Prefer synthetic test data that reproduces the failure. If sanitization prevents reproduction, say so and explain which property changed without publishing the sensitive value.

## Record the Environment That Changes the Reproduction

Report exact installed client and server versions, even when the article or documentation you're following avoids version-specific instructions. In a bug report, these identify the affected implementation. Include the SDK version only if you can establish it; don't infer it from the server's language.

Keep implementation versions separate from the protocol revision. For connections using the `2025-11-25` lifecycle, the initialization exchange contains protocol-version and capability information, as well as client and server implementation details. Capture those fields from the actual exchange when available; the [versioned lifecycle specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle) documents their placement. Don't label that revision as universal or substitute a value from an unrelated example.

For local servers, include the executable, arguments, operating system, and relevant working directory, with private values removed. List required environment variable names without their values. For remote servers, include the endpoint path, transport, and whether a proxy sits between the client and server.

Keep HTTP evidence separate from MCP message evidence. Record the HTTP status and content type alongside any decoded JSON-RPC message. Streamable HTTP can return JSON or an SSE stream for a request, according to the [versioned transport specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). State whether `response.json` contains a decoded message or the original HTTP body.

## Assemble the Smallest Useful Support Bundle

Use a directory like this for the reviewed, shareable copy:

```text
mcp-repro/
  README.md
  request.json
  response.json
  context.txt
```

Omit `response.json` when no response was captured. Describe the missing evidence in `README.md`; don't create a synthetic response to fill the gap. For malformed input, use a file such as `request.txt` that doesn't imply valid JSON.

Use this issue template:

```text
Expected behavior:
Actual behavior:

Client and exact version:
Server package/image/build and exact version:
SDK and version, if known:
Operating system:
Transport:
Observed protocol revision, if available:

Reproduction steps:
1.
2.

Failure source: received message / HTTP / local exception
Request ID and JSON type:
Capture timestamp and timezone:

Sanitization performed:
Does the sanitized reproduction still fail?
Was this operation capable of changing state?
Known outcome of that operation:
```

Reduce the reproduction to the fewest necessary actions. Preserve setup dependencies: if a failure occurs only after a preceding call, include that call. If a tool's schema is relevant, attach the sanitized definition returned by the server rather than reconstructing it from memory. Tool definitions and discovery are documented in the [official tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools).

## Verify That Your Code-Specific Fix Worked

Save the failing exchange as a regression fixture. Change one relevant field or behavior, rerun the safe reproduction, and compare the new evidence with the original.

Validate that the sanitized reproduction still demonstrates the reported failure before submitting it. If it doesn't, label it as a structural example rather than a working reproduction. For server-maintained regression tests, the [MCP testing and debugging guide](https://allmcps.com/blog/testing-and-debugging-mcp-servers) covers the path from inspection to automated checks.

Treat this as a diagnostic sequence, not an automatic retry policy. For a state-changing request with an unknown outcome, check the affected system before replaying it. Reproduce against test data when possible, and state any safety constraints directly in the report.

Submit the reviewed bundle with a short observation: what failed, where you observed it, and which exact steps reproduce it. Keep hypotheses in a separate paragraph so a maintainer can test them independently.

## FAQ

### Should I include the whole conversation?

Start with the minimal failing exchange and necessary setup. Add preceding messages only when they affect reproduction. Review every attachment for sensitive data before sharing it.

### What if I only have an error code and a screenshot?

Include them, but identify them as UI evidence. Add exact client and server versions, reproduction steps, and the time of failure. Don't reconstruct an alleged wire response from the screenshot.

### Should I remove request IDs from a public report?

Keep a safe ID or replace it consistently across the request and response. Preserve its JSON type. The matching requirement is documented in the [MCP base message definitions](https://modelcontextprotocol.io/specification/2025-11-25/basic).

### Can I replay a captured request to confirm the bug?

Only when you understand its effects and have a safe test environment. Check the outcome of an earlier state-changing operation first. A useful report can explicitly say that replay was withheld because the original outcome was unknown.

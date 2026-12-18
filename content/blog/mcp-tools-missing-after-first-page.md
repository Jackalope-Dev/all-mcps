---
title: "MCP Tools Missing After Page One? Fix Pagination"
description: "MCP tools missing after the first page? Trace tools/list cursors, fix incomplete discovery, and verify that your client retrieves every page."
author: "caden-sumner"
date: 2026-12-18
slug: "mcp-tools-missing-after-first-page"
tags: ["Using MCP", "Building Servers", "tool discovery", "tools/list", "pagination"]
image: "https://app.lopebase.com/api/content/images/654aa300-bf6b-458e-bd5f-f1a22c388a3d/cover-6e34569441e95298.png"
image_alt: "MCP Tools Missing After Page One? Fix Pagination"
image_kind: "title_card"
faq: [{"q":"Does a short first page mean there are no more tools?","a":"No. The server chooses page size. Check nextCursor rather than the number of tools returned, as described in the pagination specification."},{"q":"Should I increase the server's page size?","a":"Use that only as a controlled diagnostic experiment. If a larger page makes the missing tool appear, restore pagination and fix incomplete traversal. Otherwise, the problem can return when the collection grows."},{"q":"Does every SDK list method retrieve all pages?","a":"Don't assume so. The Ruby SDK documents separate single-page and whole-collection methods. Check the exact method and installed SDK you use."},{"q":"Do I need to call the missing tool to verify discovery?","a":"No. First establish that a complete discovery result contains its name and that the affected client exposes it. Don't invoke a write-capable production tool merely to confirm that pagination works."}]
---

If your MCP server connects but only the first batch of tools appears, check whether discovery stops after one page. A `tools/list` response can include `nextCursor`; the client uses that value to request the next page. The [official tools specification](https://modelcontextprotocol.io/specification/latest/server/tools) documents paginated discovery.

This walkthrough isolates incomplete tool lists: missing continuation requests, mishandled cursors, broken server pagination, and inconsistent comparisons. If the server entry itself is absent, startup fails, or the connection drops, use the [MCP server not connecting troubleshooting guide](https://allmcps.com/blog/mcp-server-not-connecting-troubleshooting-guide) instead.

## Find where the tool list stops

| Symptom | Likely cause | Fix |
|---|---|---|
| The first response has `nextCursor`, but no continuation request follows | Client treats one page as the complete list | Use a whole-collection SDK method or iterate through the remaining pages. |
| Discovery stops when `nextCursor` is an empty string | Client tests cursor truthiness | Continue whenever the cursor is non-null. |
| Continuation returns the same page, repeats a cursor, or reports `-32602` | Server cursor handling or client cursor forwarding is wrong | Compare the returned cursor with the next request, then check the server handler. |
| Two complete discovery runs return different tool names | Identity, deployment, or registration changed between tests | Repeat against the same artifact and authorization with registrations held steady. |

MCP uses opaque cursors rather than numbered pages. The server chooses page size, so a short first page doesn't establish that discovery is complete. See the [pagination specification](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination).

Pick one expected tool name and use it throughout the investigation. In the examples below, `search_orders` is a placeholder. Record which page contains it, whether the affected client requests that page, and whether the client's tool controls display it. Those are separate observations.

## Retrieve the pages after the first tool list

![A client follows continuation cursors to collect every page of tools from an MCP server.](https://app.lopebase.com/api/content/images/654aa300-bf6b-458e-bd5f-f1a22c388a3d/0-957c312b88c76111.png)

Confirm this branch by finding `nextCursor` in a response and checking whether the affected client sends another `tools/list` request with that cursor. Inspect protocol messages rather than assuming the client's displayed list represents every page.

1. Request the first page without a cursor.
2. Save its tool names and `nextCursor`, if present.
3. Request the next page with that exact cursor.
4. Continue until no non-null continuation cursor remains.
5. Compare the combined names with the client's available tools.

The continuation parameter has this shape. This is a parameter fragment, not a complete protocol request:

```json
{
  "cursor": "the-exact-nextCursor-from-the-response"
}
```

Don't decode the cursor, increment it, or substitute a page number. The [pagination specification](https://modelcontextprotocol.io/specification/2025-11-25/server/utilities/pagination) requires clients to treat cursors as opaque tokens.

If you maintain the client, check whether its SDK method returns one page or the complete collection. The official [Ruby SDK pagination documentation](https://ruby.sdk.modelcontextprotocol.io/client/pagination/) distinguishes `client.list_tools(cursor:)`, which returns one page, from `client.tools`, which retrieves the collection across pages.

For a diagnostic trace, the following Ruby example assumes `client` is already connected. The repeated-cursor check and 100-page ceiling are application safeguards chosen for this example, not protocol limits:

```ruby
all_tools = []
seen_cursors = {}
cursor = nil
pages = 0

loop do
  raise "Diagnostic page limit reached" if pages >= 100

  page = client.list_tools(cursor: cursor)
  pages += 1
  all_tools.concat(page.tools)

  next_cursor = page.next_cursor
  break if next_cursor.nil?

  if seen_cursors.key?(next_cursor)
    raise "Repeated continuation cursor"
  end

  seen_cursors[next_cursor] = true
  cursor = next_cursor
end

puts "Retrieved #{all_tools.length} tools across #{pages} pages"
```

Don't publish a partial collection as complete when a guard fires. Preserve the failure and investigate it.

Success means the complete collection contains the expected tool and the affected client exposes it. If every page reaches the client but its controls still omit the tool, stop changing pagination. Investigate the client's filtering, enablement, or presentation behavior.

## Preserve empty continuation cursors

Confirm this cause when the server returns `"nextCursor": ""` and the client stops without sending a continuation request. The [current pagination specification](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination) explicitly allows an empty string as a cursor.

A JavaScript condition such as `if (!nextCursor) break` conflates an empty string with the absence of a cursor. Review the condition that terminates discovery, not just the request-building code.

1. Capture the response immediately before discovery stops.
2. Check whether `nextCursor` is absent, null, or an empty string.
3. Replace truthiness-based termination with an explicit null-or-undefined check.
4. Repeat discovery against a development fixture that returns an empty continuation cursor.

For a JavaScript cursor variable, the termination condition can be:

```javascript
if (nextCursor === undefined || nextCursor === null) {
  break;
}
```

The [C# SDK pagination documentation](https://csharp.sdk.modelcontextprotocol.io/v2/concepts/pagination/pagination.html) shows the same distinction with `cursor is not null`. It also separates convenience methods that retrieve all pages from raw methods that expose individual responses.

Success means the next request carries the empty string unchanged and discovery proceeds. If the server intended the empty string to mean “finished,” fix the server to omit `nextCursor` on the final page. Don't add a client exception that breaks valid empty cursors elsewhere.

## Repair repeated pages and rejected cursors

Use this branch when the client sends continuation requests but receives duplicate pages, a repeated cursor, or an invalid-parameter error. The [pagination specification](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination) recommends error code `-32602` for invalid cursors.

Start with the boundary between the response and the next request. A server bug and a client that modifies cursors can produce similar symptoms.

1. Compare the returned `nextCursor` with the next request's `cursor` exactly.
2. If they differ, fix the client or middleware that transforms the value.
3. If they match, trace how the server validates the cursor and selects the next slice of tools.
4. Verify that each continuation advances through the intended collection.
5. Confirm that the final page omits `nextCursor`.

Don't infer the server's cursor format from how a token looks. Numeric-looking tokens still belong to the server's implementation.

If your server uses SDK-provided pagination, first check whether custom code bypasses it. For example, the official [Ruby SDK server pagination documentation](https://ruby.sdk.modelcontextprotocol.io/server/pagination/) documents the `page_size:` constructor option and its handling of list responses. Use the documented mechanism for your installed SDK before adding a second pagination layer.

Success means a complete traversal terminates without repeated cursors or unintended duplicate tool names. Keep an explicit failure for a repeated cursor; silently stopping would conceal an incomplete collection.

## Keep identity and registration steady during comparison

Confirm this branch when both clients finish pagination but return different collections. First compare the launch command or endpoint, deployed artifact, authorization, and timing of registration changes.

The [tools specification](https://modelcontextprotocol.io/specification/latest/server/tools) permits the available tool set to vary with authorization and recommends deterministic ordering when the underlying set hasn't changed. An administrator's discovery result isn't sufficient evidence of what a restricted client should receive.

1. Match the artifact, endpoint, arguments, and required environment.
2. Use the same intended authorization for both tests.
3. Pause runtime registration changes in a development environment.
4. Start a new traversal without a cursor and collect every page.
5. Compare the complete tool-name sets and their order.

If you're unsure which integration you installed, AllMCPs helps you find, inspect, and install MCP servers. Use it to check that you're investigating the intended server, then verify pagination behavior against that server's own documentation and captured responses. A catalog description doesn't prove what a particular deployment returns.

Don't broaden permissions just to make two lists equal. Follow the [MCP security guide](https://allmcps.com/mcp-security) for least-privilege credentials and safe handling of diagnostic evidence.

Success means repeated discovery under matched conditions returns the expected collection. If a static collection still skips tools between pages, give the server maintainer the ordered page trace rather than only the final count.

## Collect evidence when discovery still disagrees

Build the report around the first boundary that fails. Save the expected tool name, each page's tool names, whether a continuation cursor was present, and the next request's cursor. Preserve exact cursor values privately; sanitize them before sharing if they contain sensitive data.

Include the client, server, SDK if known, exact installed versions, protocol revision, transport, tested artifact or deployment, and a sanitized description of the authorization used. State whether the expected tool appears during a complete independent traversal.

Route the report to the client maintainer when the server supplies a continuation cursor but the client never follows it. Start with the server maintainer when an unchanged cursor produces repeated pages or an invalid-cursor response. If all pages reach the client and the tool remains hidden, report the display or filtering discrepancy to the client maintainer.

For a regression test, create a development collection that spans multiple pages and assert that a tool on the final page appears in the collected result. Add cases for an empty cursor, a repeated cursor, and a final page without a cursor. The [testing and debugging MCP servers guide](https://allmcps.com/blog/testing-and-debugging-mcp-servers) covers the broader integration harness; keep these assertions focused on complete discovery.

## FAQ

### Does a short first page mean there are no more tools?

No. The server chooses page size. Check `nextCursor` rather than the number of tools returned, as described in the [pagination specification](https://modelcontextprotocol.io/specification/latest/server/utilities/pagination).

### Should I increase the server's page size?

Use that only as a controlled diagnostic experiment. If a larger page makes the missing tool appear, restore pagination and fix incomplete traversal. Otherwise, the problem can return when the collection grows.

### Does every SDK list method retrieve all pages?

Don't assume so. The [Ruby SDK](https://ruby.sdk.modelcontextprotocol.io/client/pagination/) documents separate single-page and whole-collection methods. Check the exact method and installed SDK you use.

### Do I need to call the missing tool to verify discovery?

No. First establish that a complete discovery result contains its name and that the affected client exposes it. Don't invoke a write-capable production tool merely to confirm that pagination works.

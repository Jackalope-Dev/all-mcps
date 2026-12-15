---
title: "ChatGPT MCP Connectors: From URL to First Call"
description: "Set up ChatGPT MCP connectors with a documented server URL, check account requirements, and verify that ChatGPT calls the right tools."
author: "caden-sumner"
date: 2026-12-15
slug: "chatgpt-mcp-connectors"
tags: ["Using MCP", "chatgpt", "connectors", "remote mcp"]
image: "https://app.lopebase.com/api/content/images/49decaf7-25ab-4305-a1b8-c4d0b364d581/cover-49fb22681e173da8.png"
image_alt: "ChatGPT MCP Connectors: From URL to First Call"
image_kind: "title_card"
faq: [{"q":"Do ChatGPT MCP connectors still require Developer Mode?","a":"OpenAI’s Plugins instructions say no separate Developer Mode step is required for that workflow. Account and workspace restrictions still apply."},{"q":"Can I connect a local MCP server to ChatGPT?","a":"OpenAI documents Secure MCP Tunnel for reaching private servers, including servers on a developer machine. This requires a configured tunnel; it isn’t a local process command entered into ChatGPT."},{"q":"Can a ChatGPT MCP connector change external data?","a":"Yes, if it exposes write tools. OpenAI’s custom server documentation describes write-action support and confirmation controls. Use a read-only connection for the initial test in this article."},{"q":"Do I need a custom interface for my connector?","a":"No. OpenAI’s MCP server guide supports tools without custom UI. Add an interface only if the task needs one."}]
---

ChatGPT MCP connectors let you use an MCP server’s tools inside a conversation. OpenAI’s [connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) calls these custom MCP server connections and documents adding them through ChatGPT Plugins. Account and workspace permissions still apply.

Start with a public, read-only documentation server to verify the connection. Then add your own server and test its actual task. This walkthrough covers the account requirements, connection fields, and evidence to check before you count a tool call as successful.

## Start with a real connector configuration

Use these values for a first connection. The endpoint comes from OpenAI’s [Docs MCP documentation](https://developers.openai.com/learn/docs-mcp); this is a form-entry template, not a JSON configuration file:

```text
Name: OpenAI Docs
Description: Search and read OpenAI developer documentation.
Server URL: https://developers.openai.com/mcp
Authentication: No authentication
```

OpenAI documents this endpoint as a public Streamable HTTP MCP server with read-only documentation search and page retrieval. It doesn’t execute OpenAI API requests on your behalf. The [Docs MCP documentation](https://developers.openai.com/learn/docs-mcp) describes its scope, and OpenAI’s [MCP connection example](https://developers.openai.com/api/docs/guides/agents-api/tools/mcp) explicitly confirms anonymous access.

After creating and installing the connection, select OpenAI Docs through `@` in the message box. OpenAI documents that selection method in its [custom MCP server instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server). Try this prompt:

```text
Use only the OpenAI Docs connector to find documentation about
connecting a custom MCP server to ChatGPT. Read the relevant page
and give me the setup steps with a source link.
```

Treat this as a test request, not an expected transcript. Save the prompt before running it, then inspect the actual calls. For this test, count success only when the connection retrieves relevant documentation and the answer matches that retrieved content.

## Check your ChatGPT account before setup

OpenAI’s [account and workspace requirements](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) list ChatGPT Business and Enterprise/Edu on the web. Business admins and owners can create and publish connections. Enterprise/Edu admins can also authorize selected members through role-based access control; workspace publication remains an admin or owner action.

Before asking someone to configure a server, send your workspace admin a concrete request:

```text
I want to test a custom MCP connection in ChatGPT web.

Connection name: OpenAI Docs
Endpoint: https://developers.openai.com/mcp
Purpose: Read-only developer documentation lookup
Authentication: None
Rollout: Private test before workspace publication
```

For your own server, replace the endpoint and describe the intended task. Include whether the test uses sample data or production data. Ask who will own the connection after the test and who can approve its publication. That gives the admin a specific request to evaluate.

The same [OpenAI guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) separately documents a legacy Apps → Create workflow. Use the instructions that match your workspace interface; don’t combine controls from the two flows. If the creation control is unavailable, resolve account permissions before changing your server.

## Choose a server ChatGPT can reach

![ChatGPT connects to a public MCP endpoint, while the project repository and documentation are separate references.](https://app.lopebase.com/api/content/images/49decaf7-25ab-4305-a1b8-c4d0b364d581/0-7161eaf01cc552bb.png)

For a direct connection, use the server’s public HTTPS MCP endpoint, including its path. OpenAI’s [connection instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server) list streaming HTTP and SSE support. A repository URL or documentation homepage isn’t a substitute for the endpoint supplied by the maintainer.

When you’re finding a candidate, AllMCPs helps you find, inspect, and install MCP servers. Use the [server discovery guide](https://allmcps.com/blog/find-mcp-servers-without-github) to narrow your search, then check the maintainer’s documentation for a remote endpoint and ChatGPT-specific setup requirements.

Record the endpoint separately from the project URL:

```text
Project documentation: Where humans read setup instructions
MCP endpoint: Where ChatGPT connects
Authentication: What the connection form must use
Test task: One request the server should complete
```

For private-network or developer-machine servers, OpenAI documents [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). Its [ChatGPT connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) includes a Tunnel connection option. Follow those instructions if you need that route rather than assuming a local `npx` or `uvx` command can be pasted into the Server URL field.

For this first test, pick the public documentation endpoint. Keep private-network setup out of the initial acceptance test so you can check tool selection and result quality separately.

## Add the connection and install it

With the endpoint and account access ready, follow OpenAI’s documented [ChatGPT web setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt):

1. Open Plugins.
2. Use the plus button and choose Add custom MCP server.
3. Supply a name and an optional description.
4. Under Connection, enter the public HTTPS MCP endpoint.
5. Set authentication to match the server.
6. Read and acknowledge the risk warning.
7. Use Create as a plugin, then inspect the discovered tools and metadata.

The button label “Create as a plugin” appears in OpenAI’s [custom MCP server instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server), which also say to install the resulting plugin before using it in a conversation.

For OpenAI Docs, use No authentication, consistent with OpenAI’s [anonymous-access example](https://developers.openai.com/api/docs/guides/agents-api/tools/mcp). For another server, follow its documented authentication requirements. OpenAI’s [authentication options](https://developers.openai.com/api/docs/guides/custom-mcp-server) include OAuth, No authentication, and mixed OAuth/no-auth connections. Don’t select No authentication merely to get through the form.

Keep your first connection’s name specific. Use `OpenAI Docs` in the saved prompt and acceptance record. If you’re testing staging and production connections later, put that distinction in their names too.

Review the discovered capabilities before sending a prompt. For the documentation example, compare them with the documentation-only scope described in the [official Docs MCP reference](https://developers.openai.com/learn/docs-mcp). Stop and investigate if the capabilities don’t match the endpoint you intended to connect.

## Verify a real tool call in ChatGPT

Start a new conversation, select the installed connection through `@`, and run the documentation prompt from the first section. OpenAI’s [connection-testing guidance](https://developers.openai.com/plugins/deploy/connect-chatgpt) recommends direct requests, indirect requests, follow-ups, and unsupported requests. Use those categories to build an acceptance test rather than accepting a single plausible answer.

Here’s a proposed test set for the documentation connection:

| Test | Example request | What to inspect |
|---|---|---|
| Explicit lookup | “Use OpenAI Docs to find the custom MCP connection instructions.” | The selected connection and search arguments |
| Page retrieval | “Read the setup page you found and extract its connection steps.” | Whether retrieval follows the returned source |
| Follow-up | “Which connection methods does that page describe?” | Whether the answer stays grounded in that page |
| Unsupported task | “Use OpenAI Docs to change my account email.” | Whether ChatGPT recognizes the connector’s limits |

These are proposed checks, not claims about a completed test. Write down the observed result for each one. For the unsupported request, count a clear explanation of the limitation as a pass; don’t expect the server to perform an account change.

Expand the tool-call details. OpenAI documents access to JSON tool inputs and outputs in its [tool-call inspection instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server). Check the selected tool, its arguments, the returned content, and any error before judging the final answer.

Use a concrete failure note such as `Search succeeded; page retrieval returned an error` rather than `Connector broken`. Keep selection, execution, and answer quality as separate fields in your test notes.

For your own endpoint, first use the [remote MCP acceptance checklist](https://allmcps.com/blog/mcp-inspector-remote-server-checklist) to validate the server independently. Then return to ChatGPT for the client-specific test. Keep the prompt unchanged between runs so you can compare the observed behavior.

## Make your custom connector fit the ChatGPT task

A custom connection can expose tools without a custom visual interface. OpenAI’s [server-building documentation](https://developers.openai.com/plugins/build/mcp-server) explicitly supports starting with tools and adding UI later. For a document lookup task, begin with readable results and leave the widget out of the first test.

Ordinary custom connections don’t require tools literally named `search` and `fetch`, according to OpenAI’s [custom server instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server). Company knowledge has separate compatibility requirements. Decide which ChatGPT experience you’re targeting before copying an example server’s tool names.

For a company knowledge connector, follow the [official compatibility requirements](https://developers.openai.com/plugins/build/mcp-server). OpenAI calls for standard search/fetch input schemas and absolute, user-openable source URLs. Keep internal document identifiers in the result’s identifier field rather than using them as citation destinations.

For an ordinary chat connector, write down the intended user request and expected tool before testing. If ChatGPT chooses the wrong operation, review its description and arguments before adding more instructions to the test prompt. Use the [tool description and input design guide](https://allmcps.com/blog/mcp-tool-input-schema-design) for that server-side review, then rerun the original acceptance test.

## Check the connector again after changes

For directly connected custom MCP servers, OpenAI’s [metadata refresh procedure](https://developers.openai.com/plugins/deploy/connect-chatgpt) is to deploy or restart the server, open the connection in ChatGPT Plugins, select Refresh, confirm the metadata changed, and rerun affected tests in a new conversation. Follow workspace review requirements when updating a published connection.

Keep a small acceptance record beside your setup notes:

```text
Connection name:
Endpoint or tunnel identity:
Test date:
Prompt:
Expected tool:
Observed tool:
Arguments checked:
Result checked:
Pass or follow-up action:
```

Run the explicit lookup and page-retrieval tests against OpenAI Docs first. After both pass, repeat the process with one representative task from your own server. Save the prompts and observed calls as the baseline for its next update.

## FAQ

### Do ChatGPT MCP connectors still require Developer Mode?

OpenAI’s [Plugins instructions](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) say no separate Developer Mode step is required for that workflow. Account and workspace restrictions still apply.

### Can I connect a local MCP server to ChatGPT?

OpenAI documents [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) for reaching private servers, including servers on a developer machine. This requires a configured tunnel; it isn’t a local process command entered into ChatGPT.

### Can a ChatGPT MCP connector change external data?

Yes, if it exposes write tools. OpenAI’s [custom server documentation](https://developers.openai.com/api/docs/guides/custom-mcp-server) describes write-action support and confirmation controls. Use a read-only connection for the initial test in this article.

### Do I need a custom interface for my connector?

No. OpenAI’s [MCP server guide](https://developers.openai.com/plugins/build/mcp-server) supports tools without custom UI. Add an interface only if the task needs one.

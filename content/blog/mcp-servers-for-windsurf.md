---
title: "MCP Servers for Windsurf That Fit Your Workflow"
description: "Choose MCP servers for Windsurf with a practical comparison of Context7, GitHub, and Playwright, plus a working config and verification prompts."
author: "caden-sumner"
date: 2026-12-11
slug: "mcp-servers-for-windsurf"
tags: ["Using MCP", "Windsurf", "Cascade", "MCP servers"]
image: "https://app.lopebase.com/api/content/images/f9f6ee3a-f97a-4d47-9e95-6c9e16ee0c7c/cover-05f9559f0a342cff.png"
image_alt: "MCP Servers for Windsurf That Fit Your Workflow"
image_kind: "title_card"
faq: [{"q":"Which MCP server should I install first in Windsurf?","a":"Pick the one that supplies your missing evidence. Choose Context7 for library documentation, GitHub for remote repository and review context, or Playwright for browser behavior. Those capabilities are documented by their respective maintainers."},{"q":"Can Windsurf use remote MCP servers?","a":"Yes. GitHub documents a hosted connection specifically for Windsurf. The current successor documentation also lists Streamable HTTP support. Use the server’s client-specific configuration rather than copying a local launch command into a remote entry."},{"q":"Do these Windsurf MCP servers require API keys?","a":"GitHub’s Windsurf guide uses a personal access token. Context7 documents optional API keys. Playwright’s standard local configuration contains no service API key, though the website you test may require its own login."},{"q":"Why do newer setup instructions mention Devin Desktop?","a":"The former Windsurf Cascade MCP documentation now redirects to Devin Local documentation. Match the instructions to the interface installed on your machine, especially when choosing a configuration-file location."}]
---

Start with the MCP server that supplies information or actions your Windsurf task actually needs: Context7 for library documentation, GitHub’s official server for repository and pull-request context, or Microsoft’s Playwright server for browser interaction. These cover different gaps, so choose by task rather than installing all three immediately. Their official repositories document these capabilities. [Context7](https://github.com/upstash/context7), [GitHub](https://github.com/github/github-mcp-server), and [Playwright](https://github.com/microsoft/playwright-mcp) are the implementations compared here.

One setup detail matters before you copy a configuration: the former Windsurf Cascade documentation now redirects to Devin Desktop’s Devin Local documentation. The steps below distinguish that interface from older Windsurf installations instead of assuming they use the same configuration location.

## Pick a Server by the Work You Need Done

| Server | Choose it for | Setup and authentication | Local or remote | Read/write behavior and main limit |
| --- | --- | --- | --- | --- |
| Context7 | Checking library APIs before changing code | Local npm package or hosted endpoint; an API key is optional for basic use | Both | Documentation retrieval; usefulness depends on available library coverage |
| GitHub MCP Server | Reading repository content, pull-request changes, and reviews | GitHub’s Windsurf guide documents a personal access token; local Docker setup is also available | Both | Read and write tools; a read-only mode is available |
| Playwright MCP | Inspecting and interacting with your running web app | Local npm package and browser; no service API key in the standard configuration | Local process in the example below | Browser reads and interactions; browser state needs deliberate handling |

The setup and capability details come from the [Context7 MCP README](https://github.com/upstash/context7/blob/master/packages/mcp/README.md), [GitHub’s Windsurf installation guide](https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-windsurf.md), and [Microsoft’s Playwright MCP documentation](https://github.com/microsoft/playwright-mcp). GitHub documents its read-only option separately in its repository.

For a frontend change, start with Playwright if the missing evidence is what the app actually does. Start with Context7 if you’re uncertain about a framework API. Add GitHub when a review or upstream implementation lives outside the files you’re currently working with.

## Compare the Servers Through Concrete Windsurf Tasks

### Context7 for Library Documentation

Context7 retrieves library documentation and code examples. Its documented tools include `resolve-library-id` and `query-docs`. It fits tasks where Cascade needs a source for an API decision before editing your code.

**Best for:** Framework migrations, unfamiliar packages, and checking an API against the dependency your project uses.

Try this prompt:

```text
Use Context7 to look up the routing library used in this project.
First inspect package.json and identify its installed version.
Retrieve documentation relevant to nested routes.
Explain which documented API applies before proposing an edit.
Include the documentation references in your answer.
```

The tradeoff is coverage. Treat a plausible example as something to check against your dependency and task. Ask Cascade to identify the library and relevant version explicitly; don’t accept a generic framework answer as evidence that the lookup matched your project.

Context7 offers a local process and a hosted endpoint. Choose the hosted connection if you want to avoid managing a local Node process. Choose the local process when that fits your development environment, but remember that the documentation backend remains a separate service. The repository states that its backend and crawling components aren’t included in the open-source server.

### GitHub MCP Server for Repository and Review Context

GitHub’s official MCP server exposes repository operations and pull-request workflows. It has a GitHub-hosted endpoint and a local implementation. GitHub’s Windsurf-specific guide documents personal access token authentication and a Docker prerequisite for its local setup.

**Best for:** Understanding a pull request, comparing an upstream file, or bringing review context into an implementation task.

Use a narrowly defined reading task first:

```text
Use the GitHub MCP server to inspect pull request 123 in OWNER/REPO.
Read its description, changed files, and review comments.
Identify which comments affect the code in this workspace.
Return file paths and relevant review references.
Do not post comments or modify the repository.
```

Replace the repository and pull-request number with real values. A useful result should connect a review comment to a specific file or change. A broad summary of the repository doesn’t prove that Cascade read the requested review.

Choose the hosted server if you don’t need to operate a local process. Choose the local server if you need its documented startup controls. GitHub supports selecting toolsets or individual tools, and its `--read-only` option excludes write tools. That gives you a concrete way to configure a review-focused installation.

### Playwright MCP for Running Web Applications

Microsoft’s Playwright MCP server lets an agent interact with web pages through structured accessibility snapshots. Its standard client configuration supports Windsurf. Browser interaction is the reason to choose it: you can ask Cascade to inspect a rendered page, follow a flow, and report what happened.

**Best for:** Reproducing UI defects and checking a local frontend change against an actual browser.

After starting your development server, try:

```text
Use Playwright to open http://localhost:3000.
Inspect the navigation and find the search input.
Enter a query that should return no results.
Report the empty-state text and any visible error.
Do not edit code yet.
```

Substitute your app’s address and a flow that exists in it. Separating observation from editing makes the result easier to judge. You should see an account of actual page elements and interactions before Cascade proposes a patch.

The tradeoff is browser state. Playwright’s default persistent profile can retain login state, while `--isolated` starts a separate session whose storage is discarded when that browser session closes. Use an isolated session for a repeatable unauthenticated check; use a deliberate persistent profile when the task requires a continuing login.

## Add a Working Server Configuration to Windsurf

Playwright is a useful first connection because its standard setup doesn’t require an API key. Microsoft documents the following npm-based configuration for MCP clients, including Windsurf. Install a Node.js runtime supported by the package before using it.

```json
{
  "mcpServers": {
    "playwright": {
      "command": "npx",
      "args": [
        "-y",
        "@playwright/mcp@latest"
      ]
    }
  }
}
```

If you already have configured servers, merge the `playwright` entry into your existing `mcpServers` object. Don’t replace the entire file or add a second top-level object.

For an older Windsurf installation, the documented global configuration location is `~/.codeium/windsurf/mcp_config.json`. You can also manage the configuration through Cascade’s MCPs panel. A server author’s [Windsurf client setup documentation](https://npgamedev.github.io/godot-mcp-server/mcp-clients/) confirms that location and the `mcpServers` structure.

If your installation has the newer Devin Local interface, open **Customize → MCPs** and use the configuration file shown for your selected scope. The official documentation lists `.devin/mcp_config.json` for project configuration and `~/.config/devin/mcp_config.json` for user configuration. Opening the file through that interface avoids guessing which location your installation reads.

Save the configuration, refresh the server list through your installation’s MCP interface, and inspect the Playwright entry before starting a browser task. The newer interface explicitly provides server toggles, configuration-file access, and refresh controls.

The example follows Microsoft’s documented `@latest` installation command for an initial trial. Record the resolved package release before turning the trial into a shared team setup; a moving package reference is a poor baseline for comparing behavior over time.

## Verify the Server With a Task You Can Check

Use a small acceptance task before asking Cascade to solve a larger problem. Make the expected evidence clear enough that you can distinguish a real tool result from a reasonable-sounding answer.

| Server | Acceptance task | Evidence to inspect |
| --- | --- | --- |
| Context7 | Retrieve documentation for one API your project uses | Identified library, relevant documentation, and a reference |
| GitHub | Read one known pull request | Correct repository, changed file, and review detail |
| Playwright | Open your local app and inspect one control | Correct page, observed element, and interaction result |

These are suggested acceptance tasks, not benchmark results. Run them against information you already know. For example, choose a pull request with a distinctive review comment or a page with an unmistakable empty state.

Check the tool activity as well as the final answer. If you asked for a browser inspection, an answer based only on source files doesn’t satisfy the test. If you asked for current library documentation, a remembered API explanation doesn’t satisfy it either.

Then try one bounded implementation task:

```text
Use the connected server to gather the evidence needed for this change.
State what you observed and which source it came from.
Propose the smallest relevant code change.
After the edit, repeat the same check and report the difference.
```

Keep the target fixed between checks. Changing the page, repository, or dependency midway makes it harder to tell whether the server helped complete the original task.

## Choose What to Keep in Your Windsurf Setup

Keep a server when you can name a recurring task that needs it. For a UI-heavy project, that may be Playwright. For work across unfamiliar libraries, it may be Context7. For review-driven changes, GitHub may be the first addition. Don’t make installing every option a prerequisite for trying one useful workflow.

When you need another option, AllMCPs helps you find, inspect, and install MCP servers. Use the [Windsurf server guide](https://allmcps.com/mcp-for-windsurf) for client-focused discovery and the [developer-tools category hub](https://allmcps.com/best/developer-tools) to compare candidates for development tasks. Check the chosen server’s own documentation before copying its command or authentication settings.

Your next step is to install one server, run its acceptance task above, and keep the successful prompt alongside your project notes. Add the next server only when a concrete task needs a capability the first one doesn’t provide.

## FAQ

### Which MCP server should I install first in Windsurf?

Pick the one that supplies your missing evidence. Choose Context7 for library documentation, GitHub for remote repository and review context, or Playwright for browser behavior. Those capabilities are documented by their respective maintainers.

### Can Windsurf use remote MCP servers?

Yes. GitHub documents a hosted connection specifically for Windsurf. The current successor documentation also lists Streamable HTTP support. Use the server’s client-specific configuration rather than copying a local launch command into a remote entry.

### Do these Windsurf MCP servers require API keys?

GitHub’s Windsurf guide uses a personal access token. Context7 documents optional API keys. Playwright’s standard local configuration contains no service API key, though the website you test may require its own login.

### Why do newer setup instructions mention Devin Desktop?

The former Windsurf Cascade MCP documentation now redirects to Devin Local documentation. Match the instructions to the interface installed on your machine, especially when choosing a configuration-file location.

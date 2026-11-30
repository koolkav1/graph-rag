---
name: jira-fetch
description: Gets every Jira issue in scope into jira/issues.json, trying the Atlassian MCP server, then the REST API, then an export file, as capabilities.config.yaml allows. Use in the Phase 0 history prompt.
---

# Fetch Jira issues

The goal is `jira/issues.json`, matching `schemas/issues.schema.json`, holding
every issue the JQL in `capabilities.config.yaml` selects, including rejected
and won't-do tickets. Read `jira.access` in the config: `auto` tries the three
routes in order; `mcp`, `rest` or `export` uses only that one.

## Route 1: Atlassian MCP server

Use it when your harness lists Atlassian MCP tools.

1. Search with the config's `jira.jql`, asking for these fields: summary,
   issuetype, status, resolution, fixVersions, versions, description,
   assignee, created, resolutiondate, issuelinks, comment, and the custom
   fields named in `jira.fields`.
2. Page through every result. Save each page's raw JSON response, unchanged,
   as `inputs/jira/mcp/page-001.json`, `page-002.json`, ...
3. Normalise: `node tools/kit/kit-tools.mjs jira-import --input inputs/jira/mcp --source mcp`.
4. Compare the issue count with the total the search reported. If they differ,
   say so.

If the MCP tools fail or are missing, and `access` is `auto`, go to route 2.
Unattended runs often cannot use MCP sign-in; that is expected.

## Route 2: REST API

Needs `JIRA_API_TOKEN` (and `JIRA_EMAIL` for Jira Cloud) in the environment.

    node tools/kit/kit-tools.mjs jira-fetch

## Route 3: export file

When neither works, ask the person to export the issues as CSV into
`inputs/jira/`, then:

    node tools/kit/kit-tools.mjs jira-import --input inputs/jira --source export

## Rules

- Never type issue data yourself, and never summarise issues into the file.
- Never commit API tokens or MCP credentials.
- Say in the pull request which route produced the file and how many issues it
  holds.

## Done when

`jira/issues.json` exists and `node tools/kit/kit-tools.mjs validate` passes.

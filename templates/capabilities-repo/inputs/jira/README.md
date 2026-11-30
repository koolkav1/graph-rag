# Jira export drop folder

Put a Jira CSV export here, or JSON pages saved from the Atlassian MCP server
or the REST API, when the pipeline cannot reach Jira directly. Then run:

    node tools/kit/kit-tools.mjs jira-import --input inputs/jira --source export

Keep rejected and won't-do tickets in the export: the gap analysis needs them.

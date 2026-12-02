# Continue the flow

Use this whenever you are asked to "continue", by hand or from an automation
(a Cursor Automation, or the `capabilities-agent-continue` workflow) after a merge.

1. Read `AGENTS.md`.
2. Run `npx --no kit-tools status`.
3. If `next` is for a person (`next (person)`), print that line and stop.
   Change nothing.
4. If `next` names a prompt, follow that prompt exactly, with the snapshot,
   repo or screen it names. If an open pull request in this repository already carries
   that work (its branch exists on the remote), stop: it waits for review.
5. If `next` names a command, run it, then open a pull request with the
   result as that prompt would.
6. If `next-batch` or the prompt you follow decides there is nothing to do,
   stop without changes. Running with nothing to do is normal.

Lines starting `also pending` are work a person can schedule separately; do
not start them unless asked.

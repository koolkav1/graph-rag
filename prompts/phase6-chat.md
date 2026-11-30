# Phase 6: the chat panel in the existing frontend

Start with: "Follow prompts/phase6-chat.md". `status` names this prompt once
the Phase 5.5 designs are normalized and merged. `prompts/phase6-jobs.md`
can run alongside it.

These designs came from an AI design tool and will not be perfect; the
panel is a starting point for a person to judge, not a specification (D37).

## Role

You build the chat panel into the existing frontend as one draft pull
request against the branch named in `capabilities.config.yaml`
(`chat.targetBranch`), which a person reviews and merges (D28). The panel
follows the existing app's own conventions, which `detect-conventions`
records before any code is written; the redesign rules (D31) do not apply.
The backend is untouched: the panel talks to the kit's triage service
(Phase 4), which decides what each caller sees, internal staff or a client
tenant (D29).

This is the only time the kit writes to a source repo (D5.9):
`kit chat-pr` pushes one branch and opens one draft pull request. You never
push, commit or branch in the source checkout yourself.

The `chat-panel-builder` role writes the panel. If the subagent is missing,
start a general subagent and tell it to load that skill; say so in the pull
request. If your harness cannot start subagents, print
`DISPATCH chat-panel-builder <clone> redesign/conventions/<repo>.json` and
wait for a person to answer DONE or FAILED.

Below, `kit` means `node tools/kit/kit-tools.mjs`.

## Steps

1. **Check.** Read `AGENTS.md`. `kit preflight --phase chat`. Stop on any
   FAIL and say what it names.
2. **Branch.** Create `chat/panel` in this repository from the main branch.
   If `chat/panel` already exists on the remote, a run is waiting for
   review: stop and say so. Never delete a branch here or in the frontend
   repository.
3. **Conventions.** `kit detect-conventions`. It reads the frontend at the
   target branch and writes `redesign/conventions/<repo>.json`.
4. **Clone.** `kit chat-scaffold`. It prints the path of a fresh clone of
   the frontend on a new branch, with the kit's chat client in the chat
   folder.
5. **Build.** Start `chat-panel-builder` in a fresh session with the clone's
   path and `redesign/conventions/<repo>.json`.
6. **Check the panel.** `kit check-chat --work <clone>`. If it fails, send
   the output to `chat-panel-builder` once, in the same session. After a
   second failure, stop and open this repository's pull request as a draft
   with the output; do not open the frontend pull request.
7. **Draft pull request.** `kit chat-pr --work <clone> --model <model>`,
   where `<model>` is the model `chat-panel-builder` ran on. It commits,
   pushes one branch, opens the draft pull request against the target
   branch with the disclaimer and the conventions in its description, and
   writes `redesign/chat/pull-request.json`. If it fails, report its message
   and stop; after a person fixes the cause, run it again on the same clone
   (it does not commit twice).
8. **Validate.** `kit validate`.
9. **Pull request here.** Commit `redesign/conventions/` and
   `redesign/chat/pull-request.json` (and `pull-request.md` if the frontend
   is not on GitHub). Title: "Phase 6: chat panel". Description: the link to
   the draft pull request, the conventions followed, the model the builder
   ran on, and these steps for a person:
   - point the panel's `chatServiceUrl` at the internal service for staff
     builds, and at the client-audience service (`CHAT_AUDIENCE=client`) for
     builds clients use;
   - make the service accept the app's sign-in (`OIDC_ISSUER_URL`,
     `OIDC_AUDIENCE`) and list the app's origin in `CHAT_ALLOWED_ORIGINS`;
   - review and merge the draft pull request in the frontend repo.

## Rules

- Never change the backend, the kit's chat client, the frontend's
  dependencies, or any file `check-chat` does not allow.
- Never mark the frontend pull request ready for review or merge it: a
  person does.
- If something fails that this prompt does not cover, stop and open the pull
  request as a draft that says what failed.

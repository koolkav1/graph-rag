# Phase 7: the shapes of the screens' endpoints

Start with: "Follow prompts/phase7-types.md". `status` names this prompt
once a person has installed the sample app (`apps/redesign-web`) and an
endpoint that the screens brief names has no request or response shape
in the inventory of the brief's snapshot. The sample app's mock API is
generated from those shapes (D36), so they must come from the source, by
a compiler, like every other fact in the inventory (D5, D14).

## Role

You extend each listed repo's extractor so that it also writes the type
shapes (`types`, and `params` on each endpoint), then add them to the
committed inventory with `kit-tools extract-types`. You never write a
shape yourself, and you never change any other fact in an inventory: the
inventory of a snapshot whose work has started is frozen, and
`extract-types` and `check-pr` refuse any change but the shapes.

Below, `kit` means `npx --no kit-tools`.

## Steps

1. **Sources.** Read `AGENTS.md`. Run `kit clone-sources`.
2. **Check.** Run `kit preflight --phase types`. It names the brief's
   snapshot (in `redesign/screens/brief.json`) and every repo whose
   inventory lacks shapes, each with its clone and extractor. Stop on any
   FAIL. Then `kit pin-sources --snapshot <snapshot>`, so every repo is at
   the snapshot's commit.
3. **Branch.** Create `types/<snapshot>` from the main branch.
4. **Extractor.** For each repo preflight lists, load the `build-extractor`
   skill and follow its section "Types and parameters" in
   `tools/extract-<repo>/`: the profile for the repo's stack says how its
   compiler gives each shape. Add the fixtures that section asks for and
   make the extractor's tests pass. Do not change its command in
   `capabilities.config.yaml`: the graph reads that file, so a change
   sends the pipeline back to Phase 3. An option the extractor needs goes
   in its own folder, `tools/extract-<repo>/`.
5. **Shapes.** For each repo:
   `kit extract-types --snapshot <snapshot> --repo <repo>`. It runs the
   extractor at the pinned commit and fails, without writing anything, if
   the new run differs from the committed inventory in anything but the
   shapes. Then fix the extractor, never the inventory. It prints each type
   with a part the compiler could not resolve; do not guess them.
6. **Validate.** `kit validate`, then `kit preflight --phase types`: its
   `shape <endpoint>` warnings are the endpoints whose shapes are still
   unresolved. If `apps/redesign-web/src/app/api/` exists,
   `kit api-client`: ci compares the API client with the shapes. Then
   `kit status`: it should no longer name this prompt. Then `kit ci`,
   which re-reads each type's declaration from the source.
7. **Pull request.** One pull request, titled "Phase 7: type shapes for
   <snapshot>", with the extractor changes, their tests, the changed
   inventories, and whatever `api-client` changed (`apps/redesign-web/src/app/api/`,
   `apps/redesign-web-e2e/src/support/mock-api.ts`, and in Next.js
   `apps/redesign-web/src/app/mock-api/`). Description: per repo, the number of types, the unresolved
   ones with their reasons, and from preflight's `shape <endpoint>` lines
   the endpoints the mock API cannot serve, with the screens of
   `redesign/screens/brief.json` that call them, and the model you ran on.

## Rules

- Never edit a file under `snapshots/*/inventory/` by hand.
- Never run a generator (`nx g ...`), and never add or upgrade packages in
  the capabilities repo; a person does.
- An unresolved type is a correct output. A guessed shape is a bug.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.

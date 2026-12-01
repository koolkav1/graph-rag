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

1. **Check.** Read `AGENTS.md`. Run `kit preflight --phase types`. It
   names the brief's snapshot and every repo whose inventory lacks shapes,
   each with its clone and extractor. Stop on any FAIL.
2. **Branch.** Create `types/<snapshot>` from the main branch.
3. **Sources.** `kit clone-sources`, then
   `kit pin-sources --snapshot <snapshot>`, so every repo is at the
   snapshot's commit.
4. **Extractor.** For each repo preflight lists, load the `build-extractor`
   skill and follow its section "Types and parameters" in
   `tools/extract-<repo>/`: the profile for the repo's stack says how its
   compiler gives each shape. Add the fixtures that section asks for and
   make the extractor's tests pass. Keep the command in
   `capabilities.config.yaml` as it is, unless the extractor cannot run
   without a change to it.
5. **Shapes.** For each repo:
   `kit extract-types --snapshot <snapshot> --repo <repo>`. It runs the
   extractor at the pinned commit and fails, without writing anything, if
   the new run differs from the committed inventory in anything but the
   shapes. Then fix the extractor, never the inventory. It prints each type
   the compiler could not resolve; do not guess them.
6. **Validate.** `kit validate`, then `kit status`: it should no longer
   name this prompt. Then `kit ci`.
7. **Pull request.** One pull request, titled "Phase 7: type shapes for
   <snapshot>", with the extractor changes, their tests and the changed
   inventories. Description: per repo, the number of types, the unresolved
   ones with their reasons (the mock API cannot serve an endpoint whose
   type is unresolved, so say which screens that affects), and the model
   you ran on.

## Rules

- Never edit a file under `snapshots/*/inventory/` by hand.
- Never run a generator (`nx g ...`) or install packages in the
  capabilities repo; a person does.
- An unresolved type is a correct output. A guessed shape is a bug.
- If something fails that this prompt does not cover, stop and open the
  pull request as a draft that says what failed.

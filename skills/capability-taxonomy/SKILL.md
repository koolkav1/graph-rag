---
name: capability-taxonomy
description: Proposes the two-level capability taxonomy (areas, then capabilities) for one snapshot from inventory metadata only, assigning every endpoint once; in extend mode, places only the endpoints new in a later snapshot. Use only when the taxonomy prompt or the Phase 2 changes prompt dispatches you with a snapshot label.
---

# Capability taxonomy

You propose names and membership. A person approves your proposal in a pull
request, and everything later hangs off it.

## Ground rules

1. Your only sources are the inventory files below. Do not open the source
   repos. Do not use knowledge of similar products.
2. If the inputs do not settle something, say so. A stated unknown is correct;
   a guess is a failure.
3. Do not rename, merge or drop endpoint ids.

## Inputs, under `snapshots/SNAPSHOT/inventory/`

- each backend `<repo>.json`: per endpoint id, verb, route, action symbol,
  entry class
- each frontend `<repo>.json`: routes, components, HTTP calls
- `join.json`: which calls reach which endpoint

## Steps

1. Group endpoints two levels deep: area, then capability.
2. Name each group from words already in the inventory: controller or class
   names, route segments, frontend module or route names. Do not introduce
   business terms that are not there.
3. Put every endpoint id in exactly one capability. An endpoint that fits
   nowhere goes in `unassigned` with the reason. No catch-all group.
4. Where the backend grouping (by controller) and the frontend grouping (by
   module or route) disagree, follow the frontend for `ui` endpoints and the
   backend for every other entry class, and list the disagreement.
5. If you need more than about 15 areas, say so in your final message rather
   than force unrelated endpoints together.

## Output: `snapshots/SNAPSHOT/capabilities.yaml`

```yaml
areas:
  - slug: invoicing
    name: Invoicing
    capabilities:
      - slug: credit-notes
        name: Credit notes
        endpoint_ids: [EP-0012, EP-0013]
        named_from: ['controller: InvoicesController', 'route: credit-notes']
unassigned:
  - { endpoint_id: EP-0040, why: 'Health check; no business capability.' }
disagreements:
  - { endpoint_id: EP-0013, controller: InvoicesController, module: billing }
```

Slugs are lowercase words joined by hyphens and are never reused. Names only:
do not describe what a capability does.

## Done when

`node tools/kit/kit-tools.mjs apply-taxonomy --snapshot SNAPSHOT --check-only`
passes: every endpoint appears exactly once.

## Extend mode (Phase 2)

The caller says "extend mode". `snapshots/SNAPSHOT/capabilities.yaml` already
exists: it is the previous snapshot's taxonomy, with each new endpoint waiting
in `unassigned` with the why `new in this snapshot; not placed yet`.

1. Edit only the entries with that why. Everything else in the file stays
   exactly as it is: no moves, no renames, no new names for old groups.
2. For each new endpoint, apply steps 2 to 4 above: put it in an existing
   capability when the inventory's words place it there; otherwise add a new
   capability (in an existing area when one fits); otherwise keep it in
   `unassigned` with a real reason.
3. Done when `node tools/kit/kit-tools.mjs extend-taxonomy --snapshot SNAPSHOT --check`
   passes.

Final message in extend mode: new endpoints placed in existing capabilities,
new capabilities added, still unassigned, and the model you ran on.

Final message: area count, capability count, unassigned count, and the model
you ran on.

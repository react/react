# Architecture Proposal: Recovering from External DOM Mutations

## Goal and invariant

React keeps host-node references in Fibers. A translator or extension can remove a referenced Text node, move a managed element, or change a parent's child order. React can then update an invisible node, use a missing `insertBefore` anchor, or leave visible DOM out of sync with the current Fiber tree.

The recovery invariant is:

> Every current host child has one live representative in its React-owned parent, in Fiber order. A narrowly recognized Google Translate wrapper may represent a HostText child while its translated output is being preserved. If React cannot prove a safe representative and position, it reports an error instead of claiming the DOM is repaired.

The wrapper is not React state. A WeakMap associates the original Text instance with its translated wrapper. The wrapper remains visible when React commits the same source string. When React changes or deletes the text, the wrapper is replaced or removed at that exact slot.

## Designs considered

Let `N` be the root's host-node count, `p` the observed host-parent count, `r` the external mutation records for one parent, `n` its direct DOM children, `f` the relevant HostText Fibers, `k` the DOM moves/removals required to repair the parent, `m` React host mutations, `h` the host-parent depth, and `t` active translated-text stand-ins.

| Design | Normal path | Recovery path | Additional space | Trade-off |
| --- | --- | --- | --- | --- |
| Catch or retry `NotFoundError` | O(1) until failure | O(1), but may leave the wrong DOM | O(1) | Rejected: it does not recover missing anchors, visible text, or order. |
| Validate and scan Fibers at the next React commit | O(1) when no scan is needed; O(h + f + n + k) when checking an affected parent | O(h + f + n + k) on the next relevant commit | O(1) temporary | Avoids observers and persistent indexes, but cannot react to a mutation when React does not render. |
| Observe, then restore React's source text and child order | O(1) observer setup per newly tracked parent plus constant bookkeeping per React write | O(r + n + k) plus observer scheduling | O(p) observer state and O(r + n) transient records/snapshots | Can repair visible consistency, but restoring source-language text discards translated output. |
| Observe, use a strict Translate stand-in, and reconcile from Fibers (implemented proposal) | O(1) setup per newly tracked parent and constant bookkeeping per host mutation | O(r + n + f + k) for a dirty parent; O(1) lookup for an existing stand-in | O(p + t) persistent weakly keyed state plus O(r + n + f) temporary recovery state | Preserves recognized translated output and Fiber order without a second ownership index. Requires reliable records and stable anchors for adoption. |
| Keep a persistent host-child ownership index beside Fibers | O(1) owner lookup and O(m) index maintenance | O(r + k) after ownership is known | O(N) strong entries/references | Could reduce recovery scans, but creates a second ownership source to synchronize through alternates, hydration, Portals, hidden trees, and deletion. |

The implemented approach uses MutationObserver records to detect external edits even when no React update follows. It uses current Fibers as the expected child sequence when a parent must be repaired. It does not create a permanent node-to-Fiber index for the whole tree.

## How the implementation works

1. **Track only host parents that participate in host mutations.** A WeakMap keeps one controller per observed parent. Each controller observes `childList`, descendant child changes, and character data. Attributes are not watched. Root and Portal lifecycles release their observer controllers on unmount.
2. **Separate React writes from outside writes.** Commit-time bookkeeping drains records before dependent host mutations and classifies React's own writes. A pending external edit can therefore be handled in the same task as a synchronous React commit; an idle-page edit is handled by the observer callback.
3. **Use the Fiber child sequence for order.** Recovery compares the current Fiber children with the parent's live children and restores missing/moved managed nodes at recorded or verified anchors. It does not silently skip a failed removal or append a node at the end as a fallback.
4. **Adopt only the observed Translate shape.** The observer must see the nested `<font>` wrapper inserted next to the original Text and the original Text removed in the same collected batch. The wrapper remains the visible representative for that HostText slot. A React text change replaces it at its current position; a React deletion removes it.
5. **Resolve text remounts conservatively.** For a same-commit HostText replacement, React builds a temporary candidate index from the finished Fiber children. A stand-in transfers only when the source text, Suspense boundary, and surviving sibling anchors identify one unique slot. Duplicate/ambiguous candidates do not receive another child's translation.
6. **Keep Suspense and hydration ranges bounded.** Hydrated Suspense start/end comments are paired and restored only within their recorded range. Recovery does not move children across a boundary marker. Portal targets use their own parent controllers.
7. **Keep non-DOM renderers optional.** Reconciler host hooks are guarded. Custom and Noop renderers do not need to provide DOM-specific recovery hooks.

## Correctness contract and limits

| Situation | Expected result |
| --- | --- |
| Nested Translate `<font>` insertion/removal is observed as one batch | Keep translated descendants visible and associate the wrapper with the original HostText slot. |
| React commits the same text | Keep the translated wrapper. |
| React changes or deletes that text | Replace/remove the wrapper at the matching Fiber slot. |
| React inserts, deletes, or reorders managed siblings after an external move/removal | Restore the live child sequence from the current Fibers and verified anchors. |
| Supported mutation occurs with no React commit | Repair through the MutationObserver callback in browsers that provide MutationObserver. The callback is asynchronous with respect to the external write. |
| External edit and synchronous React commit occur in one task | Drain pending records and repair before the dependent host mutation. |
| A custom-element callback removes multiple adjacent managed nodes | Restore them in stable reverse-record order while their recorded anchors remain valid. |
| A hydrated Suspense end marker is removed | Restore it within its matching start/end range when the recorded anchors are still available. |
| Ownership or anchors are ambiguous, or external code keeps mutating during repair | Report an explicit error after bounded recovery attempts; do not claim a consistent DOM. |
| No MutationObserver exists | Commit-time hooks can repair relevant host operations, but there is no asynchronous recovery guarantee when React does not render. |
| Translate uses different markup or splits its insert/remove sequence across separately consumed record batches | Strict wrapper adoption is not guaranteed. The implementation falls back to supported Fiber reconciliation or reports an explicit error if it cannot prove ownership. |

The change does not reconstruct arbitrary extension-injected children, attributes, form properties, or Shadow DOM. It does not promise general ownership recovery inside `dangerouslySetInnerHTML`, `contentEditable`, `textarea`, `noscript`, a comment-range root, or a still-dehydrated Suspense range. User edits in contentEditable are intentionally preserved. Existing hydration mismatch handling remains responsible for unsupported hydration mutations.

## Why the architectural change is necessary

Ignoring a failed host call can leave Fiber state and visible DOM different. Retrying with an arbitrary sibling can produce the wrong order. A commit-only scan cannot recover a page that receives no React render, and restoring source text erases the translator's output. The observer gives React evidence about the mutation; Fiber remains the ownership and order source; the strict stand-in preserves the translated view only when its slot is unambiguous. The extra observer/WeakMap state and measured runtime cost are documented in `REPORT.md` and `SUMMARY.json`.

## Test coverage

`ReactDOMExternalMutation-test.js` covers Translate adoption and text update/removal, same-task commits, external text removal and character-data changes, sibling moves/order, conditional and concurrent rendering, Portals, Suspense and hydrated markers, focus/node identity/events, contentEditable preservation, cleanup, and ordinary DOM updates. These Jest tests simulate mutation records with JSDOM; they do not exercise a live Google Translate service or browser paint.

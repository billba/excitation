# Citation and passage navigation

These rules govern how the document viewer scrolls when a user navigates to a
citation or passage. [Page navigation](#page-navigation) is simpler.

## The rules

Each rule gives way to those above it.

0. **Only navigation moves the view.** Review and editing are not navigation, so
   they never scroll. The one exception: while you draw or resize a citation,
   the view moves if needed to show the draft's controls.
1. **Show the destination:** its controls, then the passage, starting from its
   top.
2. **Keep your place.** If the whole destination fits on one screen with where
   you came from, show both.
3. **Otherwise, start fresh.** Center the destination if it is completely
   off-screen, or if there is no place to keep because nothing was selected or
   it is in a different document.
4. **Leave breathing room** beyond the destination.
5. **Move as little as possible.**

## Definitions

- **Navigation:** choosing a citation, passage, page, or document to go to.
  Deleting a citation also navigates when it selects the next unreviewed one for
  you. Approving, rejecting, saving, cancelling, reverting, and failed or
  retried saves are not navigation.
- **Destination:** the passage you are going to. When you select a citation, it
  is the **whole citation**. If that is too tall, it is the chosen passage plus
  as much of the next one as fits, or of the previous one if there is no next.
- **Where you came from:** the citation you are leaving or, when moving between
  passages, the passage you are leaving. Only its nearest line needs to show:
  moving up, the first line (of its first passage); moving down, the last line
  (of its last passage). Choosing the selected citation again leaves nothing
  behind.
- **Breathing room:** 16 pixels beyond the destination in the direction of
  travel, or else on the side that was cut off. Use less if 16 do not fit.
- **Direction of travel:** page order. Between citations on the same page, it
  is the vertical order of their passages.
- **Screen:** the visible document area below the sticky navigation bar.

Rule 2 applies wherever you have scrolled, even if the destination is already
showing.

## Page navigation

Navigating by page, or switching documents without choosing a citation, always
shows the **top of the page**. Rules 1 to 5 do not apply, even if this leaves
the selected citation or its passage partly or completely off-screen. The
citation stays selected.

## Scope and limits

- The same rules apply whether navigation starts in the sidebar, the document,
  or the keyboard. The chosen passage can differ: clicking an outline chooses
  that passage, while choosing a citation in the sidebar always goes to its
  first passage, even if it is already selected.
- Scrolling cannot go beyond the document's scrollable bounds. If the controls
  alone are taller than the screen, align their top.
- **Sidebar keyboard focus follows selection.** Tabbing to a citation selects
  it, so it is navigation, and `a` or `r` only reviews the selected citation.
  Focus alone does not select while there is an unsaved draft or a failed save.
- **Review never changes the selection.** Neither approval nor rejection does.
- The first reveal when a form loads is not covered by these rules.
- Going to an unsaved draft follows the rules.

Implementation: [viewer](./src/Viewer.tsx),
[scroll geometry](./src/viewerGeometry.ts), and
[navigation state](./src/state/navigation.ts).

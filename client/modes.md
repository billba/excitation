# Excitation user modes

[Excitation](../README.md)'s user experience can be described as a heirarchy of modes, which correspond to the state machine in the code. Some modes are explicit high level modes, some (like review status) are derived from the values of fields available in those modes. The following explains the modes, and attempts to make clear the various transitions between said modes in terms of the user experience.

The key concepts are:

* a user fills out a *Form*, which is an instance of a *Template*, which is mostly just a list of *Questions*. So for example, an insurance company may have separate applications for individuals and businesses. Each would have its own template.
* a (potentially different) user creates a form (e.g. for an individual insurance application) attaches a set of *Documents* (provided by e.g. the individuals's insurance broker) to said form, and initiates an automated process which generates *Citations* for each question using the documents as inputs.
* the user filling out the form looks at each question, one at a time, and *Reviews* the suggested citations as *Approved* or *Rejected*. They can also *Resize* the citation (adjusting the start and/or end of the excerpt to make it more relevent), *Edit* the excerpt text (in the case of incorrect OCR), or peruse or *Search* the documents for additional relevent excerpts which they may manually add as citations.
* once all citations have been reviewed, the user may *Answer* the question based solely on the approved citations. There may also be a suggested answer provided by the app.
* the current state of the form is always persisted to the backend

As currently implemented, _Excitation_ is invoked with a reference to a specific form, and loads that form from the backend on launch.

## Form mode

url:/:formId

The user sees all the questions in the form, along with any answers that have been entered

The user can:

* peruse the questions, along with any entered answers
* click on a question or a blank answer, which takes them to [Form Question Review mode](#review-mode)
* click on an entered answer, which takes them to [Form Question Answer mode](#answer-mode)
* submit the form (which may include unanswered questions)

## Form Question modes

url/:formId/:questionId

In all these submodes, the user sees a given question. In general the user can return to [Form mode](#form-mode) at any time to pick a different question.

### Review mode

The user sees all citations for the given question, and the document viewer, which is either empty or continuously scrolls through a given document.

The various submodes allow the user to view, review, edit, and resize citations, peruse the documents, and create new citations.

#### Idle mode

A user can end up in a state where they are not looking at a current document, for instance if a question has no citations.

Since every citation is associated with a page in a document, it is always true that no citation is selected in this mode.

Also, since there is no document, and thus no current page, no citation can be created.

The user can:
* [select a given document](#document-viewing-mode) to peruse or search
* [select a citation](#a-citation-is-being-viewed) (if there are any)

#### Document modes

All these modes involve viewing a current document, and a current page on that document.

##### Document Viewing mode

The user is perusing or searching a given document, but no citation is selected. The user can:

* enter [Add Citation mode](#add-citation-mode)
* [select a citation](#a-citation-is-being-viewed) (if there are any)

##### Add Citation mode

A user enters this mode by mousing down in the document and dragging, or by pressing and holding on a word for 200ms, which selects that word. This is akin to selecting text in a word processor. The in-process citation is outlined using a distinct style. There are resize handles but no accept/reject buttons.

If the user mouses up without having selected any text, we return to [Document Viewing mode](#document-viewing-mode). Otherwise they are now in [Pending Citation mode](#pending-citation).

##### Pending Citation

In this mode, the pending citation is highlighted on the document but is not yet added to the list. It exists only on the client until accepted; leaving the document or question, or refreshing, discards the unsaved draft. The outline is the same as in [Add Citation](#add-citation-mode), with resize handles, and the user is shown "accept" and "delete" buttons. They can:

* Accept the citation (it is added to the list of citations and is now the [selected citation](#a-citation-is-being-viewed))
* Delete the citation (reverts to [document viewing mode](#document-viewing-mode))
* Resize the draft citation. The buttons go away. Logically it is as if the user has returned to their [original drag](#add-citation-mode) of the citation.

The sidebar shows a separate, clearly labeled pending citation entry for navigation. Clicking it scrolls the viewer back to the draft highlight without accepting or changing the draft. The entry is distinct from the citation list and disappears when the draft is accepted or canceled.

Hovering over Accept previews the approved green outline and hides the resize handles. Hovering over Delete hides the outline and resize handles. Moving away restores the draft appearance without changing or saving it.

If the user clicks in the document outside the pending citation, we discard it (reverts to [document viewing mode](#document-viewing-mode)). If they drag, or press and hold on a word, anywhere in the document other than the resize handles, we discard it and return to [Add Citation mode](#add-citation-mode).

Similarly, if the user selects a different citation the pending citation is canceled.

##### Citation modes

Whenever a citation is selected in the list we are in one of the citation modes

###### A Citation is being viewed

The user has selected a citation from the citation list. Every located citation has a document and a page range. Its portion on each cited page is a passage, derived from its bounds rather than stored separately. The viewer highlights all its passages, with controls on the current passage. The viewport page and current passage can differ while browsing.

Focusing a passage directly navigates to it. Choosing a sidebar citation with Enter moves focus to its first passage as part of that same navigation, without requesting another scroll.

From here a user could choose to edit the text of the current citation, [resize its bounds](#resize-citation-modes), select a different citation, or enter [Add Citation mode](#add-citation-mode).

Selecting an unreviewed citation with valid bounds shows resize handles at its start and end, without requiring the mouse to hover over it. For multi-page citations, these handles appear only on the first and last passages, respectively, when that passage is current. A reviewed citation must first be unreviewed before it can be resized.

If the citation has already been accepted or rejected, the current review status is shown. The user can "unreview" the citation. Hovering over its Accept or Reject status button previews the unreviewed blue outline; moving away restores the current review color without changing review status.

If the citation is unreviewed, the user can accept or reject the citation. Hovering over Accept previews the approved green outline; hovering over Reject previews the rejected red outline. Both hide any resize handles. Moving away restores the unreviewed appearance without changing review status.

User-added citations show Delete instead of Reject when unreviewed, including after approval is undone. Hovering over Delete hides the outline and resize handles until the pointer moves away, just as for a pending citation.

If an accepted resize of a loaded citation is unreviewed and differs from its session baseline, Revert replaces Reject. Revert saves the baseline bounds and excerpt and leaves the citation unreviewed; Reject then returns. The baseline is the citation as loaded in this session; reloading establishes a new baseline. User-added citations have no baseline and retain Delete after resizing. A failed revert leaves the saved citation unchanged and offers retry or cancellation.

###### Resize citation modes

These modes apply to existing saved, unreviewed citations. An unsaved Pending Citation instead returns to Add Citation mode when resized.

**Resizing Citation** is the active drag of either endpoint handle. Only the proposed bounds are outlined, and controls are hidden during the drag. The opposite endpoint stays fixed for each drag, and selection snaps to words on the cited page. Anchors use the first and last covered words in reading order, not bounding-box corners, so multiline citations retain the opposite endpoint. For multi-page citations, resizing replaces only the first or last passage's bounds, keeping the other passages unchanged.

For a loaded citation, the selection must retain at least one document word covered by its session baseline. Dragging beyond that limit stops at the nearest valid word, even across multiple accepted resizes. The word is identified by its position in the document, not by matching excerpt text. Reloading establishes a new baseline. Citations added during the current session have no such restriction.

**Resize Pending** is the separate mode entered when a changed drag is released. It shows the proposed outline and an accept (checkmark) button. A loaded citation also shows Revert; hovering over it previews the session baseline and hides the resize handles. A user-added citation shows Delete instead. Dragging either handle again returns to Resizing Citation. Releasing at the original word selection returns to [citation viewing mode](#a-citation-is-being-viewed), preserving the original excerpt even if it was manually edited.

Hovering over the enabled Accept button previews the proposed outline in approved green and hides the resize handles. Moving away restores the unreviewed outline without saving the proposal.

Only unreviewed citations can be resized, so starting or canceling a resize does not change review status. The citation remains unreviewed and its original bounds and excerpt remain unchanged until approval; no review-status snapshot or rollback is needed.

The user can:

* continue to resize the citation by moving either resize handle. They can do this indefinitely.
* approve the newly resized bounds, which saves the citation bounds, excerpt, and approved review status together and returns the user to [citation viewing mode](#a-citation-is-being-viewed) with the newly resized citation selected
* revert a loaded citation to its session baseline, saving it if necessary and leaving it unreviewed
* delete a user-added citation, discarding the proposal and deleting the saved citation

Choosing another citation, document, or question, or beginning a new citation discards the proposal without a request. A multi-page resize draft is retained while browsing pages or moving between its passages; a single-page draft is discarded when navigating away from its page. Passage navigation is disabled during an active resize drag. Reverting a loaded citation also requires no request if the saved citation already matches its baseline. Staying on the cited page or clicking inside the original/proposed citation does not discard the proposal.

Approval and baseline revert each send one combined update when needed; deletion sends a delete request. These operations block conflicting actions until they finish, and the saved citation changes only on success. A failure displays the server's reason and retains Resize Pending; Retry resends the same request, while the error Revert restores the editable proposal.

### Answer mode

Once all citations for a given question have been reviewed, the user can answer the question.

Only approved citations for that question are shown, and the document viewer is either hidden or made so small that the user can't "cheat" by referring to unapproved excerpts.

The user can:

* answer the question
* edit an answered question
* return to [Review mode](#review-mode)

When a question is newly answered, or is being edited, the app is in a modal state. The user must confirm or cancel their answer/change before they can leave Answer mode.

# Excitation sidebar

The sidebar is shown alongside the document viewer in [Review mode](./modes.md#review-mode). It lists the documents attached to the form and the citations for the current question.

## Layout

The sidebar starts with the **Review Citations** heading and a disclaimer that AI-generated highlights may be incomplete or incorrect and should be reviewed.

Each attached document has a header. The document name is shown when available; otherwise its PDF URL is used. Under each document, the sidebar lists that document's citations for the current question. Citations are ordered by their page-range endpoints.

Each citation appears as one entry beneath a page header:

* A citation on one page shows a single-page icon and **Page N**.
* A citation spanning pages shows a multiple-page icon and **Pages N-M**.
* A citation without page bounds shows an add-page icon and **Unable to locate citation**.

The citation excerpt appears beside an icon showing its review status: unreviewed, approved, or rejected.

## Selection and navigation

The current document and selected citation are shown with active styling. The selected citation's page header and entry are highlighted together; connector styling links them to the selected document section.

The user can:

* select another document by clicking its header
* select a citation by clicking its entry, which displays that citation in the document viewer

Clicking the already-selected citation entry goes to its first passage; it does not clear the selection. See the [citation and passage navigation rules](./citation-navigation.md) for scrolling behavior.

## Pending citations

While a citation is pending, the sidebar shows a separate **Pending citation** entry under its document, before that document's saved citations. The entry shows the draft's page number and excerpt. Clicking it scrolls the viewer to the draft highlight; it does not accept or save the citation. The entry is removed when the draft is accepted or canceled.

## Save errors

When an asynchronous operation fails, the sidebar shows **Retry** and **Revert** controls. If saving a newly added citation failed, it also warns that the server may have saved the citation despite the error and advises checking the backend before retrying to avoid duplicates.

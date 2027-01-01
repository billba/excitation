import { useAppState, useDispatchAppState } from "./State";
import { sortBy } from "./Utility";
import {
  ReactNode,
  useMemo,
} from "react";
import { ApplicationMode, LoadedState, Citation, Review } from "./Types";
import { CitationUX } from "./Citation";
import { getDocumentId, hasCitationContext, isResizeMode } from "./StateUtils";
import {
  DocumentRegular,
  DocumentOnePageRegular,
  DocumentOnePageMultipleRegular,
  DocumentOnePageAddRegular,
} from "@fluentui/react-icons";
import { useAsyncHelper, useDispatchHandler } from "./Hooks";

const maxPageNumber = 1000;
const unlocatedPage = maxPageNumber;

interface PageGroup {
  firstPage: number;
  lastPage: number;
  citation: Citation;
}

interface SidebarPageGroup extends PageGroup {
  pageGroupSelected: boolean;
  prevPageGroupSelected: boolean;
  nextPageGroupSelected: boolean;
}

interface DocumentGroup {
  doc: LoadedState["docs"][number];
  docSelected: boolean;
  pageGroups: SidebarPageGroup[];
  firstPageGroupSelected: boolean;
  lastPageGroupSelected: boolean;
  noCitations: boolean;
}

const sortIndex = sortBy(
  ({ firstPage, lastPage }: PageGroup) => firstPage * maxPageNumber + lastPage
);

export function Sidebar() {
  const [state] = useAppState();
  const { questions, ux, docs, asyncState } = state as LoadedState;
  const { questionIndex } = ux;
  const question = questions[questionIndex];

  const documentId = getDocumentId(ux);
  const selectedCitationId = hasCitationContext(ux) ? ux.citationId : undefined;
  const { citations } = question;

  const { isError } = useAsyncHelper();

  const groupedCitations = useMemo(
    (): DocumentGroup[] =>
      docs.map((doc) => {
        const docSelected = doc.documentId == documentId;

        const pageGroups = citations
          // one document at a time
          .filter((citation) => citation.documentId === doc.documentId)
          // some citations span pages, so we gather first and last pages
          .map((citation) => {
            const pageNumbers = (
              citation.bounds ?? [{ pageNumber: unlocatedPage }]
            )
              .map(({ pageNumber }) => pageNumber)
              .sort((a, b) => a - b);
            return {
              firstPage: pageNumbers[0],
              lastPage: pageNumbers[pageNumbers.length - 1],
              citation,
            };
          })
          .sort(sortIndex)
          // note whether a given page group is selected
          .map(({ firstPage, lastPage, citation }) => {
            const pageGroupSelected =
              docSelected &&
              selectedCitationId === citation.citationId;
            return {
              firstPage,
              lastPage,
              citation,
              pageGroupSelected,
            };
          });
        return {
          doc,
          docSelected,
          pageGroups: pageGroups.map((pageGroup, pageGroupIndex) => ({
            ...pageGroup,
            prevPageGroupSelected: !!pageGroups[pageGroupIndex - 1]?.pageGroupSelected,
            nextPageGroupSelected: !!pageGroups[pageGroupIndex + 1]?.pageGroupSelected,
          })),
          firstPageGroupSelected:
            docSelected && !!pageGroups[0]?.pageGroupSelected,
          lastPageGroupSelected:
            docSelected && !!pageGroups[pageGroups.length - 1]?.pageGroupSelected,
          noCitations: docSelected && !pageGroups.length,
        };
      }),
    [citations, documentId, selectedCitationId, docs]
  );

  const { dispatchUnlessError } = useDispatchHandler();

  return (
    <div id="sidebar" className="unselectable" onClick={dispatchUnlessError({ type: "selectCitation" })}>
      <h3 id="citations-label">Review Citations</h3>
      <div className="sidebar-divider" />
      <div id="disclaimer-section">
        Citation Tool is for demo purposes only. AI generated highlights
        may be incomplete or factually incorrect and should be reviewed.
      </div>
      <div className="sidebar-divider" />
      <div id="docs">
        {groupedCitations.map((group) => (
          <SidebarDocument
            key={group.doc.documentId}
            group={group}
            ux={ux}
            selectedCitationId={selectedCitationId}
          />
        ))}
        <div className="answer-epilogue" key="answer-epilogue">
          {isError && (
            <AsyncErrorActions asyncState={asyncState} />
          )}
          <div id="answer">
            <div className="answer-section">
            </div>
          </div>
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
          <br />
        </div>
        <div className="sidebar-divider" />
      </div>
    </div>
  );
}

const SidebarDocument = ({
  group: {
    doc: { documentId, pdfUrl, name },
    docSelected,
    pageGroups,
    firstPageGroupSelected,
    lastPageGroupSelected,
    noCitations,
  },
  ux,
  selectedCitationId,
}: {
  group: DocumentGroup;
  ux: LoadedState["ux"];
  selectedCitationId: string | undefined;
}) => {
  const { dispatchHandler, dispatchUnlessError } = useDispatchHandler();
  const { isAsyncing, isError } = useAsyncHelper();
  const dispatch = useDispatchAppState();

  return (
    <div className="doc">
      <DocSpacer docSelected={docSelected} className="prefix" />
      <div className={`doc-main ${docSelected ? "selected" : "unselected"}`}>
        <DocHeader
          firstPageGroupSelected={firstPageGroupSelected}
          docSelected={docSelected}
          noCitations={noCitations}
          documentId={documentId}
          name={name ?? pdfUrl}
        />
        {ux.mode === ApplicationMode.PendingCitation && ux.documentId === documentId && (
          <button
            type="button"
            className="pending-citation"
            onClick={dispatchHandler({ type: "revealPendingCitation" })}
          >
            <strong>Pending citation</strong>
            <span>Page {ux.pageNumber}: {ux.excerpt}</span>
          </button>
        )}
        {pageGroups.map(
          (
            {
              firstPage,
              lastPage,
              citation: { citationId, excerpt, review },
              pageGroupSelected,
              prevPageGroupSelected,
              nextPageGroupSelected,
            },
            key
          ) => (
            <PageGroupHeader
              firstPage={firstPage}
              lastPage={lastPage}
              pageGroupSelected={pageGroupSelected}
              prevPageGroupSelected={prevPageGroupSelected}
              nextPageGroupSelected={nextPageGroupSelected}
              key={key}
              onClick={dispatchUnlessError({
                type: "selectCitation",
                citationId,
                pageNumber: firstPage,
              })}
              onHover={hovered => dispatch({
                type: "previewCitation",
                citationId: hovered ? citationId : undefined,
              })}
              citationId={citationId}
              onKeyboardFocus={() => {
                // Focus follows selection, except where that would discard a draft.
                if (!isError && selectedCitationId !== citationId && !isResizeMode(ux) &&
                  ux.mode !== ApplicationMode.PendingCitation) {
                  dispatch({ type: "selectCitation", citationId });
                }
              }}
              onKeyDown={event => {
                if (event.altKey || event.ctrlKey || event.metaKey) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  dispatch({
                    type: "selectCitation",
                    citationId,
                    pageNumber: firstPage,
                    focusPassage: true,
                  });
                } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                  event.preventDefault();
                  const direction = event.key === "ArrowUp" ? -1 : 1;
                  const target = pageGroups[key + direction];
                  if (target) {
                    dispatch({
                      type: "selectCitation",
                      citationId: target.citation.citationId,
                    });
                    window.requestAnimationFrame(() => {
                      window.document
                        .querySelector<HTMLElement>(
                          `[data-citation-sidebar-id="${target.citation.citationId}"]`
                        )
                        ?.focus();
                    });
                  }
                } else if (
                  !isAsyncing &&
                  !event.altKey &&
                  !event.ctrlKey &&
                  !event.metaKey &&
                  (event.key.toLowerCase() === "a" ||
                    event.key.toLowerCase() === "r")
                ) {
                  event.preventDefault();
                  if (isResizeMode(ux)) {
                    if (ux.mode === ApplicationMode.ResizePending &&
                      event.key.toLowerCase() === "a") {
                      dispatch({ type: "completeResize" });
                    }
                    return;
                  }
                  // Never review a citation other than the selected one.
                  if (selectedCitationId !== citationId) return;
                  dispatch({
                    type: "reviewCitation",
                    citationId,
                    review: event.key.toLowerCase() === "a"
                      ? Review.Approved
                      : Review.Rejected,
                  });
                }
              }}
            >
              <CitationUX
                key={citationId}
                citationId={citationId}
                review={review}
                excerpt={excerpt}
                selected={selectedCitationId === citationId}
              />
            </PageGroupHeader>
          )
        )}
        <div className="doc-footer">
          <div
            className={
              docSelected
                ? lastPageGroupSelected
                  ? "last-page-group-selected"
                  : "selected"
                : "unselected"
            }
          />
        </div>
      </div>
      {!docSelected && <div className="sidebar-divider" />}
      <DocSpacer docSelected={docSelected} className="suffix" />
    </div>
  );
};

const AsyncErrorActions = ({
  asyncState,
}: {
  asyncState: LoadedState["asyncState"];
}) => {
  const { dispatchHandler } = useDispatchHandler();

  return (
    <div>
      {asyncState.status === "error" && asyncState.event.type === "addCitation" && (
        <p role="alert">
          Citation save failed: {asyncState.error}. The server may have saved it
          despite the error. Check the backend before retrying to avoid duplicates.
        </p>
      )}
      {asyncState.status === "error" && asyncState.event.type === "updateBounds" &&
        asyncState.event.excerpt !== undefined && (
          <p role="alert">
            {asyncState.event.review === Review.Unreviewed ? "Citation revert save failed: " : "Citation resize save failed: "}
            {asyncState.error}. {asyncState.event.review === Review.Unreviewed ? "Retry or cancel the revert." : "Retry or revert to the editable resize."}
          </p>
        )}
      {asyncState.status === "error" && asyncState.event.type === "deleteCitation" && (
        <p role="alert">Citation delete failed: {asyncState.error}. Retry or revert to keep it.</p>
      )}
      &nbsp;
      <button onClick={dispatchHandler({ type: "asyncRetry" })}>
        Retry
      </button>
      &nbsp;
      <button onClick={dispatchHandler({ type: "asyncRevert" })}>
        Revert
      </button>
    </div>
  );
};

const DocSpacer = ({
  docSelected,
  className,
}: {
  docSelected: boolean;
  className: string;
}) => (
  <div className="doc-spacer">
    <div className={docSelected ? className : ""} />
  </div>
);

const DocHeader = ({
  firstPageGroupSelected,
  docSelected,
  noCitations,
  documentId,
  name,
}: {
  firstPageGroupSelected: boolean;
  docSelected: boolean;
  noCitations: boolean;
  documentId: number;
  name: string;
}) => {
  const { dispatchUnlessError } = useDispatchHandler();

  return (
    <>
      <div
        className="doc-header"
        onClick={
          docSelected
            ? undefined
            : dispatchUnlessError({ type: "goto", documentId })
        }
      >
        <DocumentRegular className="icon" />
        {name}
      </div>
      {firstPageGroupSelected && (
        <div className="bottom-right">
          <div />
        </div>
      )}
      {noCitations && <div className="sidebar-divider" />}
    </>
  );
};

const PageGroupHeader = ({
  firstPage,
  lastPage,
  pageGroupSelected,
  prevPageGroupSelected,
  nextPageGroupSelected,
  onClick,
  onHover,
  citationId,
  onKeyboardFocus,
  onKeyDown,
  children,
}: {
  firstPage: number;
  lastPage: number;
  pageGroupSelected: boolean;
  prevPageGroupSelected: boolean;
  nextPageGroupSelected: boolean;
  onClick?: (event: React.MouseEvent) => void;
  onHover: (hovered: boolean) => void;
  citationId: string;
  onKeyboardFocus: () => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) => (
  <div
    className={`page-group ${pageGroupSelected ? "selected" : "unselected"}`}
    key={firstPage * maxPageNumber + lastPage}
    onClick={onClick}
    role="button"
    tabIndex={0}
    data-citation-sidebar-id={citationId}
    // A click also focuses, but selects through onClick.
    onFocus={event => {
      if (event.currentTarget.matches(":focus-visible")) onKeyboardFocus();
    }}
    onKeyDown={onKeyDown}
    onMouseEnter={() => onHover(true)}
    onMouseLeave={() => onHover(false)}
  >
    <div
      className={`page-header ${pageGroupSelected ? "selected" : "unselected"}`}
    >
      {firstPage == lastPage ? (
        firstPage == unlocatedPage ? (
          <>
            <DocumentOnePageAddRegular className="icon" />
            Unable to locate citation
          </>
        ) : (
          <>
            <DocumentOnePageRegular className="icon" />
            Page {firstPage}
          </>
        )
      ) : (
        <>
          <DocumentOnePageMultipleRegular className="icon" />
          Pages {firstPage}-{lastPage}
        </>
      )}
    </div>
    {prevPageGroupSelected && (
      <div className="top-right">
        <div />
      </div>
    )}
    {children}
    {nextPageGroupSelected && (
      <div className="bottom-right">
        <div />
      </div>
    )}
  </div>
);

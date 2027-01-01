import { getCitation, getDocument, hasCitationContext, hasDocumentContext, getDocumentId, getPageNumber, isResizeMode } from "../StateUtils";
import {
  ApplicationMode,
  BaseDocumentModeState,
  CitationHighlight,
  LoadedState,
  ViewerState,
} from "../Types";
import { citationVerticalBounds, validCitationPolygonsForPage } from "../viewerGeometry";
import {
  citationHighlightsFor,
  findNextUnreviewedCitation,
} from "./citations";

function firstCitedPage(state: LoadedState, documentId: number): number | undefined {
  return state.questions[state.ux.questionIndex].citations
    .filter(
      (citation) =>
        citation.documentId === documentId && citation.bounds
    )
    .flatMap(({ bounds }) =>
      bounds!.map(({ pageNumber }) => pageNumber)
    )
    .sort((a, b) => a - b)[0];
}

function requestSourceReveal(
  state: LoadedState,
  documentId: number,
  pageNumber: number,
  {
    citationId,
    polygons,
    focusPassageId,
    passageOnly,
    passageDirection,
    centerOnReveal,
    citationSelection,
    origin,
  }: Omit<NonNullable<ViewerState["sourceReveal"]>, "revision" | "documentId" | "pageNumber" | "controlsOnly"> = {}
) {
  if (state.viewer.documentId !== documentId) {
    state.viewer.pdfPageCount = undefined;
    state.viewer.documentError = undefined;
    state.viewer.pageGeometry = [];
    state.viewer.visiblePageRange = undefined;
  }
  state.viewer.documentId = documentId;
  if (
    citationId !== undefined &&
    state.viewer.pdfPageCount !== undefined &&
    state.viewer.pdfPageCount !== getDocument(state, documentId).pages
  ) {
    return;
  }
  if (
    passageOnly &&
    (state.viewer.previewCitationId !== citationId ||
      (state.viewer.previewPassagePage !== undefined &&
        state.viewer.previewPassagePage !== pageNumber))
  ) {
    state.viewer.previewCitationId = undefined;
    state.viewer.previewPassagePage = undefined;
  }
  const visibleRange = state.viewer.visiblePageRange;
  if (
    visibleRange &&
    (pageNumber < visibleRange.firstPage || pageNumber > visibleRange.lastPage)
  ) {
    state.viewer.visiblePageRange = undefined;
  }
  state.viewer.activePage = pageNumber;
  state.viewer.sourceReveal = {
    revision: (state.viewer.sourceReveal?.revision ?? 0) + 1,
    documentId,
    pageNumber,
    citationId,
    polygons,
    focusPassageId,
    passageOnly,
    passageDirection,
    centerOnReveal,
    citationSelection,
    origin,
  };
}

function currentPassage(state: LoadedState, documentId: number): CitationHighlight | undefined {
  const { ux } = state;
  if (!hasCitationContext(ux) || ux.documentId !== documentId) return undefined;
  const pageNumber = ux.currentPassagePage;
  const polygons = isResizeMode(ux)
    ? validCitationPolygonsForPage(ux.currentBounds, pageNumber)
    : ux.citationHighlights.find(highlight => highlight.pageNumber === pageNumber)?.polygons ?? [];
  return { pageNumber, polygons };
}

function currentCitation(state: LoadedState, documentId: number): CitationHighlight[] | undefined {
  const { ux } = state;
  if (!hasCitationContext(ux) || ux.documentId !== documentId) return undefined;
  return isResizeMode(ux)
    ? [...new Set(ux.currentBounds.map(bound => bound.pageNumber))].map(pageNumber => ({
        pageNumber,
        polygons: validCitationPolygonsForPage(ux.currentBounds, pageNumber),
      }))
    : ux.citationHighlights;
}

function passageDirection(from: number, to: number): -1 | 1 | undefined {
  return to > from ? 1 : to < from ? -1 : undefined;
}

function citationDirection(
  state: LoadedState,
  documentId: number,
  target: CitationHighlight
): -1 | 1 | undefined {
  const current = currentPassage(state, documentId);
  if (!current) return undefined;
  const pageDirection = passageDirection(current.pageNumber, target.pageNumber);
  if (pageDirection !== undefined) return pageDirection;

  const positions = new Map([[target.pageNumber, { top: 0, scaleY: 1 }]]);
  const top = (polygons: number[][]) =>
    citationVerticalBounds([{ pageNumber: target.pageNumber, polygons }], positions)?.top;
  const currentTop = top(current.polygons);
  const targetTop = top(target.polygons);
  return currentTop === undefined || targetTop === undefined
    ? undefined
    : passageDirection(currentTop, targetTop);
}

export function requestControlsReveal(
  state: LoadedState,
  documentId: number,
  pageNumber: number,
  citationId: string
) {
  const previousRevision = state.viewer.sourceReveal?.revision;
  requestSourceReveal(state, documentId, pageNumber, { citationId });
  if (state.viewer.sourceReveal && state.viewer.sourceReveal.revision !== previousRevision) {
    state.viewer.sourceReveal.controlsOnly = true;
  }
}

function pageCountFor(state: LoadedState, documentId: number): number {
  return state.viewer.documentId === documentId && state.viewer.pdfPageCount
    ? state.viewer.pdfPageCount
    : getDocument(state, documentId).pages;
}

function activePageFor(state: LoadedState, documentId: number): number | undefined {
  return state.viewer.documentId === documentId
    ? state.viewer.activePage ?? getPageNumber(state.ux)
    : getPageNumber(state.ux);
}

export function isValidQuestionIndex(questionIndex: number, questionCount: number): boolean {
  return Number.isInteger(questionIndex) && questionIndex >= 0 && questionIndex < questionCount;
}

function goto(state: LoadedState, pageNumber?: number, documentId?: number) {
  const currentDocId = getDocumentId(state.ux);
  const currentPageNumber = currentDocId !== undefined &&
    state.viewer.documentId === currentDocId
    ? state.viewer.activePage ?? getPageNumber(state.ux)
    : getPageNumber(state.ux);
  const newDocId = documentId ?? currentDocId;

  if (newDocId === undefined) {
    console.error("Cannot go to page without document ID");
    return;
  }

  const changingDocument = newDocId !== currentDocId;
  const newPageNumber = changingDocument
    ? firstCitedPage(state, newDocId) ?? 1
    : pageNumber ?? currentPageNumber ?? 1;
  const pageCount = pageCountFor(state, newDocId);
  if (!Number.isInteger(newPageNumber) || newPageNumber < 1 || newPageNumber > pageCount) {
    console.error(`Cannot navigate to page ${newPageNumber} of ${pageCount}`);
    return;
  }

  const keepResizeDraft =
    !changingDocument &&
    isResizeMode(state.ux) &&
    (newPageNumber === state.ux.pageNumber ||
      (state.ux.mode === ApplicationMode.ResizePending &&
        state.ux.citationHighlights.length > 1));
  if (!changingDocument && isResizeMode(state.ux) && !keepResizeDraft) {
    selectCitation(state, state.ux.citationId);
  }

  if (!changingDocument && hasCitationContext(state.ux)) {
    if (state.ux.citationHighlights.some(highlight => highlight.pageNumber === newPageNumber)) {
      state.ux.pageNumber = newPageNumber;
      state.ux.currentPassagePage = newPageNumber;
    }
  } else {
    state.ux = {
      mode: ApplicationMode.ViewingDocument,
      questionIndex: state.ux.questionIndex,
      documentId: newDocId,
      pageNumber: newPageNumber,
      largeAnswerPanel: state.ux.largeAnswerPanel,
    };
  }

  // Without a citation, the viewer shows the top of the page.
  requestSourceReveal(state, newDocId, newPageNumber);
}

function navigateCitationPage(state: LoadedState, direction: -1 | 1, fromPageNumber?: number) {
  if (!hasCitationContext(state.ux)) {
    console.error("Cannot navigate citation pages without a selected citation");
    return;
  }
  const citation = getCitation(state, state.ux.citationId);
  const currentPage = fromPageNumber ?? state.ux.currentPassagePage;
  if (!citation || currentPage === undefined) {
    console.error("Cannot navigate citation pages without citation and viewport context");
    return;
  }
  const highlights = citationHighlightsFor(citation);
  const target = direction > 0
    ? highlights.find(highlight => highlight.pageNumber > currentPage)
    : [...highlights].reverse().find(highlight => highlight.pageNumber < currentPage);
  if (!target) {
    console.warn("No additional citation page in that direction");
    return;
  }

  const citationId = citation.citationId;
  const documentId = citation.documentId;
  if (state.ux.mode === ApplicationMode.ResizingCitation) {
    console.warn("Cannot navigate passages during a resize drag");
    return;
  }
  const revealDirection = passageDirection(state.ux.currentPassagePage, target.pageNumber);
  const passage = currentPassage(state, documentId);
  const origin = passage && [passage];
  if (hasCitationContext(state.ux)) {
    state.ux.pageNumber = target.pageNumber;
    state.ux.currentPassagePage = target.pageNumber;
  }
  requestSourceReveal(
    state,
    documentId,
    target.pageNumber,
    {
      citationId,
      polygons: target.polygons,
      passageOnly: true,
      passageDirection: revealDirection,
      origin,
    }
  );
}

export function selectCitation(
  state: LoadedState,
  citationId?: string,
  reviewCitations?: true,
  pageNumber?: number,
  reveal = true,
  focusPassage = false,
  navigation = false
) {
  if (citationId == undefined) {
    if (hasDocumentContext(state.ux)) {
      state.ux = {
        mode: ApplicationMode.ViewingDocument,
        questionIndex: state.ux.questionIndex,
        documentId: state.ux.documentId,
        pageNumber: state.ux.pageNumber ?? 1,
        largeAnswerPanel: state.ux.largeAnswerPanel,
      };
    } else {
      state.ux = {
        mode: ApplicationMode.Idle,
        questionIndex: state.ux.questionIndex,
        largeAnswerPanel: state.ux.largeAnswerPanel,
      };
    }
    return;
  }

  const citation = getCitation(state, citationId)!;
  const citationHighlights = citationHighlightsFor(citation);

  if (citationHighlights.length === 0) {
    if (hasDocumentContext(state.ux)) {
      state.ux = {
        mode: ApplicationMode.ViewingDocument,
        questionIndex: state.ux.questionIndex,
        documentId: state.ux.documentId,
        pageNumber: state.ux.pageNumber ?? 1,
        largeAnswerPanel: state.ux.largeAnswerPanel,
      };
    } else {
      state.ux = {
        mode: ApplicationMode.Idle,
        questionIndex: state.ux.questionIndex,
        largeAnswerPanel: state.ux.largeAnswerPanel,
      };
    }
    return;
  }

  // The page to show, such as the one the user clicked.
  const requestedPage = pageNumber ?? (
    hasCitationContext(state.ux) && state.ux.citationId === citationId
      ? state.ux.currentPassagePage
      : undefined
  );
  const target =
    citationHighlights.find(h => h.pageNumber === requestedPage) ?? citationHighlights[0];
  const navigatingCitation = navigation ||
    (hasCitationContext(state.ux) && state.ux.citationId !== citationId);
  const direction = navigatingCitation
    ? citationDirection(state, citation.documentId, target)
    : undefined;
  const centerOnReveal = navigatingCitation &&
    (!hasCitationContext(state.ux) || state.ux.documentId !== citation.documentId);
  // Only leaving another citation gives a place to keep.
  const origin = navigatingCitation &&
    hasCitationContext(state.ux) && state.ux.citationId !== citationId
      ? currentCitation(state, citation.documentId)
      : undefined;

  state.ux = {
    mode: ApplicationMode.ViewingCitation,
    questionIndex: state.ux.questionIndex,
    documentId: citation.documentId,
    pageNumber: target.pageNumber,
    citationId: citation.citationId,
    citationHighlights,
    currentPassagePage: target.pageNumber,
    largeAnswerPanel: reviewCitations
      ? undefined
      : state.ux.largeAnswerPanel,
  };
  if (reveal) {
    requestSourceReveal(
      state,
      citation.documentId,
      target.pageNumber,
      {
        citationId: citation.citationId,
        polygons: target.polygons,
        focusPassageId: focusPassage ? `${citation.citationId}-${target.pageNumber}` : undefined,
        passageOnly: navigatingCitation || undefined,
        passageDirection: direction,
        centerOnReveal: centerOnReveal || undefined,
        citationSelection: navigatingCitation || undefined,
        origin,
      }
    );
  }
}

/** Selects without scrolling, since editing a citation is not navigation. */
export function reselectCitation(state: LoadedState, citationId: string) {
  selectCitation(state, citationId, undefined, undefined, false);
}

export function removeCitation(state: LoadedState, citationId: string) {
  const { documentId } = state.ux as BaseDocumentModeState;
  const pageNumber =
    activePageFor(state, documentId) ?? getPageNumber(state.ux) ?? 1;
  const citations = state.questions[state.ux.questionIndex].citations;
  const citationIndex = citations.findIndex(
    (citation) => citation.citationId === citationId
  );
  if (citationIndex === -1) {
    console.error(
      `Cannot delete citation: citation with ID ${citationId} not found`
    );
    return;
  }

  citations.splice(citationIndex, 1);
  const nextCitation = findNextUnreviewedCitation(
    citations,
    documentId,
    pageNumber
  );
  if (nextCitation) {
    selectCitation(state, nextCitation.citationId);
  } else {
    state.ux = {
      mode: ApplicationMode.ViewingDocument,
      questionIndex: state.ux.questionIndex,
      documentId,
      pageNumber,
      largeAnswerPanel: state.ux.largeAnswerPanel,
    };
  }
}

function selectQuestion(state: LoadedState, questionIndex: number) {
  const { questions } = state;
  if (!isValidQuestionIndex(questionIndex, questions.length)) {
    console.error("Invalid question index", questionIndex);
    return;
  }

  const largeAnswerPanel =
    questions[questionIndex].answer === undefined ? undefined : true;
  const nextCitation = findNextUnreviewedCitation(
    questions[questionIndex].citations
  );

  if (nextCitation) {
    const citationHighlights = citationHighlightsFor(nextCitation);
    if (citationHighlights.length > 0) {
      const direction = citationDirection(state, nextCitation.documentId, citationHighlights[0]);
      const centerOnReveal = !hasCitationContext(state.ux) ||
        state.ux.documentId !== nextCitation.documentId;
      const origin = currentCitation(state, nextCitation.documentId);
      state.ux = {
        mode: ApplicationMode.ViewingCitation,
        questionIndex,
        documentId: nextCitation.documentId,
        pageNumber: citationHighlights[0].pageNumber,
        citationId: nextCitation.citationId,
        citationHighlights,
        currentPassagePage: citationHighlights[0].pageNumber,
        largeAnswerPanel,
      };
      requestSourceReveal(
        state,
        nextCitation.documentId,
        citationHighlights[0].pageNumber,
        {
          citationId: nextCitation.citationId,
          polygons: citationHighlights[0].polygons,
          passageOnly: true,
          passageDirection: direction,
          centerOnReveal: centerOnReveal || undefined,
          citationSelection: true,
          origin,
        }
      );
      return;
    }
  }

  state.ux = {
    mode: ApplicationMode.Idle,
    questionIndex,
    largeAnswerPanel,
  };
}

export type NavigationAction =
  | { type: "selectCitation"; citationId?: string; reviewCitation?: true; pageNumber?: number; reveal?: boolean; focusPassage?: true }
  | { type: "previewCitation"; citationId?: string; passagePage?: number }
  | { type: "setCurrentPassage"; citationId: string; pageNumber: number; reveal?: true }
  | { type: "revealPendingCitation" }
  | { type: "gotoQuestion"; questionIndex: number }
  | { type: "prevQuestion" }
  | { type: "nextQuestion" }
  | { type: "prevPage" }
  | { type: "nextPage" }
  | { type: "prevCitationPage"; fromPageNumber?: number }
  | { type: "nextCitationPage"; fromPageNumber?: number }
  | { type: "goto"; documentId?: number; pageNumber?: number };

export function handleNavigationAction(
  state: LoadedState,
  action: NavigationAction
) {
  switch (action.type) {
    case "previewCitation":
      state.viewer.previewCitationId = action.citationId;
      state.viewer.previewPassagePage = action.passagePage;
      break;

    case "setCurrentPassage": {
      if (!hasCitationContext(state.ux) || state.ux.citationId !== action.citationId) break;
      if (!state.ux.citationHighlights.some(highlight => highlight.pageNumber === action.pageNumber)) break;
      if (state.ux.mode === ApplicationMode.ResizingCitation && state.ux.pageNumber !== action.pageNumber) {
        console.warn("Cannot navigate passages during a resize drag");
        break;
      }
      const previousReveal = state.viewer.sourceReveal;
      const focusingReveal = previousReveal?.focusPassageId ===
        `${action.citationId}-${action.pageNumber}` ? previousReveal : undefined;
      const direction = passageDirection(state.ux.currentPassagePage, action.pageNumber) ??
        focusingReveal?.passageDirection;
      const passage = currentPassage(state, state.ux.documentId);
      const origin = focusingReveal ? focusingReveal.origin : passage && [passage];
      state.ux.currentPassagePage = action.pageNumber;
      state.ux.pageNumber = action.pageNumber;
      if (action.reveal) {
        const target = state.ux.citationHighlights.find(
          highlight => highlight.pageNumber === action.pageNumber
        );
        requestSourceReveal(
          state,
          state.ux.documentId,
          action.pageNumber,
          {
            citationId: action.citationId,
            polygons: target?.polygons,
            passageOnly: true,
            passageDirection: direction,
            centerOnReveal: focusingReveal?.centerOnReveal,
            citationSelection: focusingReveal?.citationSelection,
            origin,
          }
        );
      }
      break;
    }

    case "selectCitation":
      if (
        state.ux.mode === ApplicationMode.PendingCitation &&
        action.citationId === undefined
      ) {
        break;
      }
      // Choosing the selected citation again only reveals it, keeping any resize draft.
      if (hasCitationContext(state.ux) && state.ux.citationId === action.citationId) {
        if (state.ux.mode === ApplicationMode.ResizingCitation && action.pageNumber !== undefined &&
          action.pageNumber !== state.ux.pageNumber) {
          console.warn("Cannot navigate passages during a resize drag");
          break;
        }
        const currentPassagePage = state.ux.currentPassagePage;
        const target =
          state.ux.citationHighlights.find(h => h.pageNumber === action.pageNumber) ??
          (action.pageNumber === undefined
            ? state.ux.citationHighlights.find(h => h.pageNumber === currentPassagePage)
            : undefined) ??
          state.ux.citationHighlights[0];
        state.ux.pageNumber = target.pageNumber;
        state.ux.currentPassagePage = target.pageNumber;
        if (action.reviewCitation) state.ux.largeAnswerPanel = undefined;
        if (action.reveal !== false) {
          // Going to the current or first passage selects the citation as a whole.
          const selectsCitation = target.pageNumber === currentPassagePage ||
            target.pageNumber === state.ux.citationHighlights[0].pageNumber;
          requestSourceReveal(
            state,
            state.ux.documentId,
            target.pageNumber,
            {
              citationId: state.ux.citationId,
              polygons: target.polygons,
              focusPassageId: action.focusPassage ? `${state.ux.citationId}-${target.pageNumber}` : undefined,
              passageOnly: true,
              passageDirection: passageDirection(currentPassagePage, target.pageNumber),
              citationSelection: selectsCitation || undefined,
            }
          );
        }
        break;
      }
      selectCitation(
        state,
        action.citationId,
        action.reviewCitation,
        action.pageNumber,
        action.reveal !== false,
        action.focusPassage,
        true
      );
      break;

    case "revealPendingCitation": {
      if (state.ux.mode !== ApplicationMode.PendingCitation) break;
      const { documentId, pageNumber, bounds } = state.ux;
      requestSourceReveal(
        state,
        documentId,
        pageNumber,
        {
          citationId: "pending",
          polygons: bounds
            .filter(bound => bound.pageNumber === pageNumber)
            .map(bound => bound.polygon),
          passageOnly: true,
        }
      );
      break;
    }

    case "prevQuestion":
      selectQuestion(state, state.ux.questionIndex - 1);
      break;

    case "nextQuestion":
      selectQuestion(state, state.ux.questionIndex + 1);
      break;

    case "gotoQuestion":
      selectQuestion(state, action.questionIndex);
      break;

    case "prevPage":
      goto(state, (activePageFor(
        state,
        (state.ux as BaseDocumentModeState).documentId
      ) ?? (state.ux as BaseDocumentModeState).pageNumber) - 1);
      break;

    case "nextPage":
      goto(state, (activePageFor(
        state,
        (state.ux as BaseDocumentModeState).documentId
      ) ?? (state.ux as BaseDocumentModeState).pageNumber) + 1);
      break;

    case "prevCitationPage":
      navigateCitationPage(state, -1, action.fromPageNumber);
      break;

    case "nextCitationPage":
      navigateCitationPage(state, 1, action.fromPageNumber);
      break;

    case "goto":
      goto(state, action.pageNumber, action.documentId);
      break;
  }
}

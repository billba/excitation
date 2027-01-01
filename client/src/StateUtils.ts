import {
  ApplicationMode,
  BaseUXState,
  UXState,
  ViewingDocumentModeState,
  ViewingCitationModeState,
  SelectingNewCitationModeState,
  PendingCitationModeState,
  ResizingCitationModeState,
  ResizePendingModeState,
  LoadedState,
  FormDocument,
  Citation,
  Review,
} from "./Types";
import { passagesFromBounds, type Passage } from "./Passages";

export function viewingCitationState(
  context: BaseUXState,
  citation: Citation,
  pageNumber: number
): ViewingCitationModeState {
  return {
    mode: ApplicationMode.ViewingCitation,
    questionIndex: context.questionIndex,
    documentId: citation.documentId,
    pageNumber,
    citationId: citation.citationId,
    currentPassagePage: pageNumber,
    largeAnswerPanel: context.largeAnswerPanel,
  };
}

export function isResizeMode(ux: UXState): ux is ResizingCitationModeState | ResizePendingModeState {
  return ux.mode === ApplicationMode.ResizingCitation || ux.mode === ApplicationMode.ResizePending;
}

export function canResizeCitation(citation?: Citation): boolean {
  const bounds = citation?.bounds;
  return citation?.review === Review.Unreviewed && !!bounds?.length &&
    bounds.every(bound => Number.isInteger(bound.pageNumber) && bound.pageNumber > 0 &&
      bound.polygon.length === 8 && bound.polygon.every(Number.isFinite) &&
      bound.polygon[4] > bound.polygon[0] && bound.polygon[5] > bound.polygon[1]);
}

// Helper to check if a mode has document context (i.e., documentId and pageNumber)
export function hasDocumentContext(ux: UXState): ux is ViewingDocumentModeState |
  ViewingCitationModeState |
  SelectingNewCitationModeState |
  PendingCitationModeState |
  ResizingCitationModeState |
  ResizePendingModeState {
  return "documentId" in ux && "pageNumber" in ux;
}

// Helper to check if a mode has citation context
export function hasCitationContext(ux: UXState): ux is ViewingCitationModeState |
  ResizingCitationModeState | ResizePendingModeState {
  return ux.mode === ApplicationMode.ViewingCitation ||
    isResizeMode(ux);
}

// Helper to safely get documentId, returning undefined if not available
export function getDocumentId(ux: UXState): number | undefined {
  return hasDocumentContext(ux) ? ux.documentId : undefined;
}

// Helper to safely get pageNumber, returning undefined if not available
export function getPageNumber(ux: UXState): number | undefined {
  return hasDocumentContext(ux) ? ux.pageNumber : undefined;
}

export function getDocument(state: LoadedState, documentId: number): FormDocument {
  for (let i = state.docs.length - 1; i >= 0; i--) {
    if (state.docs[i].documentId === documentId) return state.docs[i];
  }
  throw new Error(`Document with ID ${documentId} not found`);
}

/**
 * Helper to get the current citation from the state's UX context
 * Returns the citation object if found or undefined if not in citation mode
 * or the citation with the current id cannot be found
 * @param state The loaded application state
 * @param citationId Optional citation ID to look up, defaults to the currently selected citation ID
 */
export function getCitation(state: LoadedState, citationId?: string): Citation | undefined {
  const { ux, questions } = state;
  
  citationId = citationId ?? (hasCitationContext(ux) ? ux.citationId : undefined);
  
  return questions[ux.questionIndex].citations.find(c => c.citationId === citationId);
}

export function getCitationPassages(state: LoadedState, citationId?: string): Passage[] {
  const citation = getCitation(state, citationId);
  const { ux } = state;
  return passagesFromBounds(
    isResizeMode(ux) && ux.citationId === citation?.citationId
      ? ux.currentBounds
      : citation?.bounds
  );
}

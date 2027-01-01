import {
  ApplicationMode,
  LoadedState,
  ResizeHandle,
  Review,
} from "../Types";
import {
  canResizeCitation,
  getCitation,
  getDocument,
  isResizeMode,
} from "../StateUtils";
import {
  boundsAreEqual,
  constrainResizePointer,
  resizeCitationEndpoints,
  resizeCitationSummary,
  resizeRetainsBaseline,
} from "../DocumentIntelligence";
import { citationHighlightsFor, isCitationModified } from "./citations";
import { asyncHelpers, setAsync } from "./async";
import { requestControlsReveal, selectCitation } from "./navigation";

export type ResizeAction =
  | { type: "enterResizingCitationMode"; handle?: ResizeHandle }
  | { type: "selectResizeHandle"; handle: ResizeHandle }
  | { type: "updateResizeDrag"; currentPointerPosition: { x: number; y: number } }
  | { type: "stopResizeDrag" }
  | { type: "completeResize" }
  | { type: "cancelResize" }
  | { type: "revertSavedResize" }
  | { type: "errorUpdateBounds"; questionIndex: number; citationId: string };

export function handleResizeAction(
  state: LoadedState,
  action: ResizeAction,
  prevState: LoadedState
) {
  const { isAsyncing } = asyncHelpers(state.asyncState);

  switch (action.type) {
    case "enterResizingCitationMode":
    case "selectResizeHandle": {
      if (
        action.type === "selectResizeHandle" &&
        state.ux.mode === ApplicationMode.PendingCitation
      ) {
        const ux = state.ux;
        const endpoints = resizeCitationEndpoints(
          getDocument(state, ux.documentId).di,
          ux.pageNumber,
          ux.bounds
        );
        if (!endpoints) return;
        const handle = action.handle ?? ResizeHandle.End;
        state.ux = {
          ...ux,
          mode: ApplicationMode.SelectingNewCitation,
          start: handle === ResizeHandle.Start ? endpoints.end : endpoints.start,
        };
        break;
      }

      const citation = getCitation(state);
      if (
        isAsyncing ||
        !canResizeCitation(citation) ||
        (!citation?.userAdded && !citation?.baseline) ||
        (state.ux.mode !== ApplicationMode.ViewingCitation &&
          !isResizeMode(state.ux))
      ) {
        console.warn("Cannot resize: select an unreviewed single-page citation");
        return;
      }

      const ux = state.ux;
      const currentBounds = isResizeMode(ux)
        ? ux.currentBounds
        : citation!.bounds!;
      const endpoints = resizeCitationEndpoints(
        getDocument(state, ux.documentId).di,
        ux.pageNumber,
        currentBounds
      );
      if (!endpoints) return;
      const original = resizeCitationSummary(
        getDocument(state, ux.documentId).di,
        ux.pageNumber,
        endpoints.start,
        endpoints.end
      );
      if (!original) return;
      const handle = action.handle ?? ResizeHandle.End;
      state.ux = {
        ...ux,
        mode: ApplicationMode.ResizingCitation,
        originalBounds: isResizeMode(ux) ? ux.originalBounds : citation!.bounds!,
        originalExcerpt: isResizeMode(ux)
          ? ux.originalExcerpt
          : citation!.excerpt,
        originalCanonicalBounds: isResizeMode(ux)
          ? ux.originalCanonicalBounds
          : original.bounds,
        currentBounds,
        selectedExcerpt: isResizeMode(ux)
          ? ux.selectedExcerpt
          : citation!.excerpt,
        activeHandle: handle,
        anchor: handle === ResizeHandle.Start ? endpoints.end : endpoints.start,
      };
      break;
    }

    case "updateResizeDrag": {
      if (state.ux.mode !== ApplicationMode.ResizingCitation) {
        console.warn("Cannot update resize without an active drag");
        return;
      }
      const { documentId, pageNumber, anchor } = state.ux;
      const citation = getCitation(state);
      if (!citation || (!citation.userAdded && !citation.baseline)) {
        console.warn("Cannot resize: loaded citation has no baseline");
        return;
      }
      const di = getDocument(state, documentId).di;
      const pointer = citation.userAdded
        ? action.currentPointerPosition
        : citation.baseline && constrainResizePointer(
          di, pageNumber, citation.baseline.bounds, anchor, action.currentPointerPosition
        );
      if (!pointer) return;
      const proposal = resizeCitationSummary(
        di,
        pageNumber,
        anchor,
        pointer
      );
      if (!proposal) return;
      if (!citation.userAdded && (!citation.baseline ||
        !resizeRetainsBaseline(di, pageNumber, citation.baseline.bounds, proposal.bounds))) {
        console.warn("Cannot resize: selection does not retain a baseline word");
        return;
      }
      state.ux.currentBounds = proposal.bounds;
      state.ux.selectedExcerpt = proposal.excerpt;
      break;
    }

    case "stopResizeDrag": {
      if (state.ux.mode !== ApplicationMode.ResizingCitation) {
        console.warn("Can only stop resize drag in ResizingCitation mode");
        return;
      }

      if (
        boundsAreEqual(state.ux.currentBounds, state.ux.originalBounds) ||
        boundsAreEqual(
          state.ux.currentBounds,
          state.ux.originalCanonicalBounds
        )
      ) {
        selectCitation(state, state.ux.citationId);
      } else {
        state.ux = {
          mode: ApplicationMode.ResizePending,
          questionIndex: state.ux.questionIndex,
          largeAnswerPanel: state.ux.largeAnswerPanel,
          documentId: state.ux.documentId,
          pageNumber: state.ux.pageNumber,
          citationId: state.ux.citationId,
          citationHighlights: state.ux.citationHighlights,
          currentPassagePage: state.ux.currentPassagePage,
          originalBounds: state.ux.originalBounds,
          originalExcerpt: state.ux.originalExcerpt,
          originalCanonicalBounds: state.ux.originalCanonicalBounds,
          currentBounds: state.ux.currentBounds,
          selectedExcerpt: state.ux.selectedExcerpt,
        };
        requestControlsReveal(
          state,
          state.ux.documentId,
          state.ux.currentBounds[0].pageNumber,
          state.ux.citationId
        );
      }
      break;
    }

    case "completeResize": {
      if (state.ux.mode !== ApplicationMode.ResizePending || isAsyncing) {
        console.warn("Cannot approve resize without an idle pending draft");
        return;
      }

      const { currentBounds, selectedExcerpt } = state.ux;
      const citation = getCitation(state)!;
      if (
        !canResizeCitation(citation) ||
        !selectedExcerpt.trim() ||
        !canResizeCitation({ ...citation, bounds: currentBounds }) ||
        currentBounds[0].pageNumber !== state.ux.originalBounds[0].pageNumber ||
        (!citation.userAdded && (!citation.baseline || !resizeRetainsBaseline(
          getDocument(state, state.ux.documentId).di,
          state.ux.pageNumber,
          citation.baseline.bounds,
          currentBounds
        ))) ||
        boundsAreEqual(currentBounds, state.ux.originalCanonicalBounds)
      ) {
        console.warn("Cannot approve an invalid or unchanged resize");
        return;
      }

      setAsync(state, prevState, {
        event: {
          type: "updateBounds",
          citationId: citation.citationId,
          bounds: currentBounds,
          excerpt: selectedExcerpt,
          review: Review.Approved,
          creator: "client",
        },
        onError: {
          type: "errorUpdateBounds",
          questionIndex: state.ux.questionIndex,
          citationId: citation.citationId,
        },
      });
      break;
    }

    case "cancelResize": {
      if (!isResizeMode(state.ux)) {
        console.warn("Can only cancel resize while in a resize mode");
        return;
      }

      const citation = getCitation(state)!;
      state.ux = {
        mode: ApplicationMode.ViewingCitation,
        questionIndex: state.ux.questionIndex,
        largeAnswerPanel: state.ux.largeAnswerPanel,
        documentId: state.ux.documentId,
        pageNumber: state.ux.pageNumber,
        citationId: citation.citationId,
        citationHighlights: citationHighlightsFor(citation),
        currentPassagePage: state.ux.pageNumber,
      };
      break;
    }

    case "revertSavedResize": {
      if ((state.ux.mode !== ApplicationMode.ViewingCitation &&
        state.ux.mode !== ApplicationMode.ResizePending) || isAsyncing) {
        console.warn("Cannot revert a saved resize without an idle selected citation");
        return;
      }
      const citation = getCitation(state);
      if (!citation?.baseline || citation.userAdded || citation.review !== Review.Unreviewed) {
        console.warn("Cannot revert a reviewed citation or one without a baseline");
        return;
      }
      if (!isCitationModified(citation)) {
        if (state.ux.mode === ApplicationMode.ResizePending) {
          selectCitation(state, citation.citationId);
        } else {
          console.warn("Cannot revert an unchanged citation");
        }
        break;
      }
      const { baseline } = citation;
      setAsync(state, prevState, {
        event: {
          type: "updateBounds",
          citationId: citation.citationId,
          bounds: baseline.bounds,
          excerpt: baseline.excerpt,
          review: Review.Unreviewed,
          creator: "client",
        },
        onError: {
          type: "errorUpdateBounds",
          questionIndex: state.ux.questionIndex,
          citationId: citation.citationId,
        },
      });
      break;
    }

    case "errorUpdateBounds":
      if (isResizeMode(state.ux)) break;
      state.ux.questionIndex = action.questionIndex;
      selectCitation(state, action.citationId);
      break;
  }
}

import {
  boundsAreEqual,
  getSelectionDetails,
} from "../DocumentIntelligence";
import { hasDocumentContext, isResizeMode, getCitation, getDocument } from "../StateUtils";
import {
  ApplicationMode,
  LoadedState,
  Review,
} from "../Types";
import type { Point } from "../di";
import { createCitationId } from "../Utility";
import { asyncHelpers, setAsync } from "./async";
import { requestControlsReveal, reselectCitation } from "./navigation";

export type SelectionAction =
  | {
      type: "setSelectionStart";
      documentId: number;
      pageNumber: number;
      start: Point;
      end: Point;
    }
  | { type: "setSelectionEnd"; end: Point }
  | { type: "endSelection" }
  | { type: "confirmSelection" }
  | { type: "discardPendingCitation" }
  | { type: "deleteCitation" }
  | { type: "errorDeleteCitation"; citationId: string }
  | { type: "cancelSelection" }
  | { type: "errorAddSelection"; questionIndex: number };

export function handleSelectionAction(
  state: LoadedState,
  action: SelectionAction,
  prevState: LoadedState
) {
  const { isAsyncing } = asyncHelpers(state.asyncState);

  switch (action.type) {
    case "setSelectionStart": {
      if (
        !hasDocumentContext(state.ux) ||
        state.ux.documentId !== action.documentId ||
        !Number.isInteger(action.pageNumber) ||
        action.pageNumber < 1 ||
        !getDocument(state, action.documentId).di.analyzeResult.pages.some(
          page => page.pageNumber === action.pageNumber
        )
      ) {
        console.error(
          "Cannot enter SelectingNewCitationMode without a valid page context",
          action.documentId,
          action.pageNumber
        );
        return;
      }

      const { documentId, questionIndex, largeAnswerPanel } = state.ux;
      const summary = getSelectionDetails(
        getDocument(state, documentId).di,
        action.pageNumber,
        action.start,
        action.end
      );
      state.ux = {
        mode: ApplicationMode.SelectingNewCitation,
        questionIndex,
        largeAnswerPanel,
        documentId,
        pageNumber: action.pageNumber,
        excerpt: summary.excerpt,
        bounds: summary.bounds,
        start: action.start,
      };
      break;
    }

    case "setSelectionEnd": {
      if (state.ux.mode !== ApplicationMode.SelectingNewCitation) return;

      const summary = getSelectionDetails(
        getDocument(state, state.ux.documentId).di,
        state.ux.pageNumber,
        state.ux.start,
        action.end
      );
      if (!boundsAreEqual(summary.bounds, state.ux.bounds)) {
        state.ux.bounds = summary.bounds;
        state.ux.excerpt = summary.excerpt;
      }
      break;
    }

    case "endSelection": {
      if (state.ux.mode !== ApplicationMode.SelectingNewCitation) {
        console.warn(
          "Can only confirm selection when in SelectingNewCitation mode"
        );
        return;
      }

      const { bounds, excerpt } = state.ux;
      if (!excerpt || !bounds?.length) {
        console.warn("No valid excerpt found from user selection");
        state.ux = {
          mode: ApplicationMode.ViewingDocument,
          questionIndex: state.ux.questionIndex,
          largeAnswerPanel: state.ux.largeAnswerPanel,
          documentId: state.ux.documentId,
          pageNumber: state.ux.pageNumber,
        };
        return;
      }

      state.ux = {
        mode: ApplicationMode.PendingCitation,
        questionIndex: state.ux.questionIndex,
        largeAnswerPanel: state.ux.largeAnswerPanel,
        documentId: state.ux.documentId,
        pageNumber: state.ux.pageNumber,
        excerpt,
        bounds,
      };
      requestControlsReveal(state, state.ux.documentId, bounds[0].pageNumber, "pending");
      break;
    }

    case "confirmSelection": {
      if (
        state.ux.mode !== ApplicationMode.PendingCitation ||
        isAsyncing
      ) {
        console.warn("Cannot accept a citation without an idle draft");
        return;
      }

      const { excerpt, bounds, documentId, questionIndex } = state.ux;
      const citationId = createCitationId(state.metadata.formId, "client");
      setAsync(state, prevState, {
        event: {
          type: "addCitation",
          formId: state.metadata.formId,
          questionId: state.questions[questionIndex].questionId,
          documentId,
          citationId,
          excerpt,
          bounds,
          review: Review.Approved,
          creator: "client",
        },
        onError: {
          type: "errorAddSelection",
          questionIndex,
        },
      });
      break;
    }

    case "discardPendingCitation":
    case "deleteCitation": {
      if (
        action.type === "discardPendingCitation" &&
        isResizeMode(state.ux)
      ) {
        reselectCitation(state, state.ux.citationId);
        break;
      }

      if (state.ux.mode === ApplicationMode.PendingCitation) {
        state.ux = {
          mode: ApplicationMode.ViewingDocument,
          questionIndex: state.ux.questionIndex,
          largeAnswerPanel: state.ux.largeAnswerPanel,
          documentId: state.ux.documentId,
          pageNumber: state.ux.pageNumber,
        };
        break;
      }

      if (action.type === "discardPendingCitation") break;
      if (state.ux.mode !== ApplicationMode.ViewingCitation &&
        state.ux.mode !== ApplicationMode.ResizePending) {
        console.warn("Can only delete a selected citation or resize draft");
        return;
      }

      const citation = getCitation(state)!;
      if (!citation.userAdded) {
        console.warn("Can only delete user-added citations");
        return;
      }

      setAsync(state, prevState, {
        event: {
          type: "deleteCitation",
          citationId: citation.citationId,
          creator: "client",
        },
        onError: {
          type: "errorDeleteCitation",
          citationId: citation.citationId,
        },
      });
      break;
    }

    case "errorDeleteCitation":
      if (!isResizeMode(state.ux)) reselectCitation(state, action.citationId);
      break;

    case "cancelSelection": {
      if (state.ux.mode !== ApplicationMode.SelectingNewCitation) {
        console.warn(
          "Can only cancel selection when in SelectingNewCitation mode"
        );
        return;
      }
      state.ux = {
        questionIndex: state.ux.questionIndex,
        largeAnswerPanel: state.ux.largeAnswerPanel,
        mode: ApplicationMode.ViewingDocument,
        documentId: state.ux.documentId,
        pageNumber: state.ux.pageNumber,
      };
      break;
    }

    case "errorAddSelection":
      break;
  }
}

import { getCitation, hasCitationContext, hasDocumentContext, getDocumentId, getPageNumber } from "../StateUtils";
import {
  ApplicationMode,
  BaseDocumentModeState,
  LoadedState,
} from "../Types";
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

export function isValidQuestionIndex(questionIndex: number, questionCount: number): boolean {
  return Number.isInteger(questionIndex) && questionIndex >= 0 && questionIndex < questionCount;
}

function goto(state: LoadedState, pageNumber?: number, documentId?: number) {
  const currentDocId = getDocumentId(state.ux);
  const currentPageNumber = getPageNumber(state.ux);
  const newDocId = documentId ?? currentDocId;
  let newPageNumber: number;

  if (newDocId === undefined) {
    console.error("Cannot go to page without document ID");
    return;
  }

  if (newDocId === currentDocId) {
    if (pageNumber === currentPageNumber) {
      console.warn("Already on the requested page");
      return;
    }

    newPageNumber = pageNumber ?? currentPageNumber!;

    if (hasCitationContext(state.ux)) {
      const pageNumbers = state.ux.citationHighlights.map(
        ({ pageNumber }) => pageNumber
      );
      if (pageNumbers.includes(newPageNumber)) {
        state.ux.pageNumber = newPageNumber;
        return;
      }
    }
  } else {
    newPageNumber = firstCitedPage(state, newDocId) ?? 1;
  }

  state.ux = {
    mode: ApplicationMode.ViewingDocument,
    questionIndex: state.ux.questionIndex,
    documentId: newDocId,
    pageNumber: newPageNumber,
    largeAnswerPanel: state.ux.largeAnswerPanel,
  };
}

export function selectCitation(
  state: LoadedState,
  citationId?: string,
  reviewCitations?: true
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

  state.ux = {
    mode: ApplicationMode.ViewingCitation,
    questionIndex: state.ux.questionIndex,
    documentId: citation.documentId,
    pageNumber: citationHighlights[0].pageNumber,
    citationId: citation.citationId,
    citationHighlights,
    largeAnswerPanel: reviewCitations
      ? undefined
      : state.ux.largeAnswerPanel,
  };
}

export function removeCitation(state: LoadedState, citationId: string) {
  const { documentId, pageNumber } = state.ux as BaseDocumentModeState;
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
      state.ux = {
        mode: ApplicationMode.ViewingCitation,
        questionIndex,
        documentId: nextCitation.documentId,
        pageNumber: citationHighlights[0].pageNumber,
        citationId: nextCitation.citationId,
        citationHighlights,
        largeAnswerPanel,
      };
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
  | { type: "selectCitation"; citationId?: string; reviewCitation?: true }
  | { type: "gotoQuestion"; questionIndex: number }
  | { type: "prevQuestion" }
  | { type: "nextQuestion" }
  | { type: "prevPage" }
  | { type: "nextPage" }
  | { type: "goto"; documentId?: number; pageNumber?: number };

export function handleNavigationAction(
  state: LoadedState,
  action: NavigationAction
) {
  switch (action.type) {
    case "selectCitation":
      if (
        state.ux.mode === ApplicationMode.PendingCitation &&
        action.citationId === undefined
      ) {
        break;
      }
      selectCitation(state, action.citationId, action.reviewCitation);
      break;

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
      goto(state, (state.ux as BaseDocumentModeState).pageNumber - 1);
      break;

    case "nextPage":
      goto(state, (state.ux as BaseDocumentModeState).pageNumber + 1);
      break;

    case "goto":
      goto(state, action.pageNumber, action.documentId);
      break;
  }
}

import {
  type Action,
  ApplicationMode,
  AsyncErrorState,
  AsyncState,
  Citation,
  type Event,
  LoadedState,
} from "../Types";
import { getCitation } from "../StateUtils";
import { removeCitation, selectCitation } from "./navigation";
import { citationBaseline } from "./citations";

export const asyncHelpers = (asyncState: AsyncState) => {
  const isAsyncing = asyncState.status !== "idle";
  const isError = isAsyncing && !!asyncState.uxAtError;
  return { isAsyncing, isError };
};

export function setAsync(
  state: LoadedState,
  prevState: LoadedState,
  { event, onError }: { event: Event; onError: Action }
) {
  state.asyncState = { status: "pending", prevState, event, onError };
}

export type AsyncAction =
  | { type: "asyncLoading" }
  | { type: "asyncSuccess" }
  | { type: "asyncError"; error: string }
  | { type: "asyncRetry" }
  | { type: "asyncRevert" };

export function handleAsyncAction(
  state: LoadedState,
  action: Exclude<AsyncAction, { type: "asyncRevert" }>
) {
  const { asyncState, questions } = state;

  switch (action.type) {
    case "asyncLoading":
      console.assert(asyncState.status === "pending");
      asyncState.status = "loading";
      break;

    case "asyncSuccess": {
      console.assert(asyncState.status === "loading");
      if (asyncState.status !== "loading") {
        console.error("Cannot complete an operation that is not loading");
        return;
      }

      const event = asyncState.event;
      const isAddingCitation = event.type === "addCitation";
      const isSavingResize =
        event.type === "updateBounds" && event.excerpt !== undefined;

      if (isSavingResize && event.type === "updateBounds") {
        const citation = getCitation(state, event.citationId);
        if (!citation) {
          console.error("Cannot finish resize: citation not found", event.citationId);
          return;
        }
        citation.bounds = event.bounds;
        citation.excerpt = event.excerpt!;
        citation.review = event.review!;
        selectCitation(state, event.citationId);
      }

      if (event.type === "addCitation") {
        const question = questions.find(
          ({ questionId }) => questionId === event.questionId
        );
        if (!question) {
          console.error(
            "Cannot finish adding citation: question not found",
            event.questionId
          );
          return;
        }
        const citation: Citation = {
          citationId: event.citationId,
          documentId: event.documentId,
          excerpt: event.excerpt,
          bounds: event.bounds,
          review: event.review,
          userAdded: true,
        };
        citation.baseline = citationBaseline(citation);
        question.citations.push(citation);
        if (state.ux.mode === ApplicationMode.PendingCitation) {
          selectCitation(state, citation.citationId);
        }
      }

      if (event.type === "deleteCitation") {
        removeCitation(state, event.citationId);
      }

      const { uxAtError } = asyncState;
      console.log("async success", uxAtError);
      if (
        uxAtError &&
        !isAddingCitation &&
        !isSavingResize &&
        event.type !== "deleteCitation"
      ) {
        state.ux = uxAtError;
      }
      state.asyncState = { status: "idle" };
      break;
    }

    case "asyncError": {
      console.assert(asyncState.status === "loading");
      asyncState.status = "error";
      (asyncState as AsyncErrorState).error = action.error;
      (asyncState as AsyncErrorState).uxAtError = state.ux;
      break;
    }

    case "asyncRetry":
      console.assert(asyncState.status === "error");
      asyncState.status = "pending";
      break;
  }
}

import { getCitation } from "../StateUtils";
import {
  LoadedState,
  Review,
} from "../Types";
import { asyncHelpers, setAsync } from "./async";
import { selectCitation } from "./navigation";
import { isCitationModified } from "./citations";

export type CitationReviewAction =
  | { type: "reviewCitation"; citationId: string; review: Review }
  | { type: "errorReviewCitation"; questionIndex: number; citationId: string };

export function handleCitationReviewAction(
  state: LoadedState,
  action: CitationReviewAction,
  prevState: LoadedState
) {
  const { isAsyncing } = asyncHelpers(state.asyncState);

  switch (action.type) {
    case "reviewCitation": {
      console.assert(!isAsyncing);
      const { review, citationId } = action;
      const citation = getCitation(state, citationId)!;
      if (review === Review.Rejected && (citation.userAdded || isCitationModified(citation))) {
        console.warn("Cannot reject a user-added or modified citation");
        return;
      }
      citation.review = review;
      selectCitation(state, citationId);
      setAsync(state, prevState, {
        event: {
          type: "updateReview",
          citationId,
          review,
          creator: "client",
        },
        onError: {
          type: "errorReviewCitation",
          questionIndex: state.ux.questionIndex,
          citationId,
        },
      });
      break;
    }

    case "errorReviewCitation":
      state.ux.questionIndex = action.questionIndex;
      selectCitation(state, action.citationId);
      break;
  }
}

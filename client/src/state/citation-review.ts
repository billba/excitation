import { getCitation } from "../StateUtils";
import {
  LoadedState,
  Review,
} from "../Types";
import { asyncHelpers, setAsync } from "./async";
import { isCitationModified } from "./citations";

export type CitationReviewAction =
  { type: "reviewCitation"; citationId: string; review: Review };

export function handleCitationReviewAction(
  state: LoadedState,
  action: CitationReviewAction,
  prevState: LoadedState
) {
  const { isAsyncing } = asyncHelpers(state.asyncState);

  console.assert(!isAsyncing);
  const { review, citationId } = action;
  const citation = getCitation(state, citationId)!;
  if (review === Review.Rejected && (citation.userAdded || isCitationModified(citation))) {
    console.warn("Cannot reject a user-added or modified citation");
    return;
  }
  // Review is not a navigation event: leave the selection and view alone.
  citation.review = review;
  setAsync(state, prevState, {
    event: {
      type: "updateReview",
      citationId,
      review,
      creator: "client",
    },
  });
}

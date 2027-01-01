import {
  Citation,
  CitationBaseline,
  Review,
} from "../Types";
import { boundsAreEqual } from "../DocumentIntelligence";
import { sortBy } from "../Utility";
import { passagePageRange, passagesFromBounds } from "../Passages";

export function citationBaseline(citation: Citation): CitationBaseline | undefined {
  if (!citation.bounds) return undefined;
  return {
    excerpt: citation.excerpt,
    bounds: citation.bounds.map(bound => ({ ...bound, polygon: [...bound.polygon] })),
  };
}

export function isCitationModified(citation: Citation) {
  const { baseline } = citation;
  return !!baseline && (!boundsAreEqual(citation.bounds, baseline.bounds) ||
    citation.excerpt !== baseline.excerpt);
}

const sortUnreviewedCitations = (documentId?: number, pageNumber?: number) =>
  sortBy((citation: Citation) => {
    if (!citation.bounds) return Number.MAX_SAFE_INTEGER;

    const range = passagePageRange(passagesFromBounds(citation.bounds));
    const firstPage = range?.firstPage ?? 1000;
    const lastPage = range?.lastPage ?? 1000;

    return documentId === citation.documentId &&
      pageNumber! >= firstPage &&
      pageNumber! <= lastPage
      ? 0
      : citation.documentId * 1000000 + firstPage * 1000 + lastPage;
  });

export function findNextUnreviewedCitation(
  citations: Citation[],
  documentId?: number,
  pageNumber?: number
): Citation | undefined {
  return citations
    .filter((citation) => citation.review === Review.Unreviewed)
    .sort(sortUnreviewedCitations(documentId, pageNumber))[0];
}

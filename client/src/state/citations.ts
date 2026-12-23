import {
  Citation,
  CitationBaseline,
  CitationHighlight,
  Review,
} from "../Types";
import { boundsAreEqual } from "../DocumentIntelligence";
import { sortBy } from "../Utility";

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

const sortCitationHighlight = sortBy(
  (a: CitationHighlight) => a.pageNumber * 1000
);

export const citationHighlightsFor = (citation?: Citation) => {
  const bounds = citation?.bounds ?? [];

  return [...new Set(bounds.map(({ pageNumber }) => pageNumber))]
    .map<CitationHighlight>((pageNumber) => ({
      pageNumber,
      polygons: bounds
        .filter((bounds) => bounds.pageNumber === pageNumber)
        .map(({ polygon }) => polygon),
    }))
    .sort(sortCitationHighlight);
};

const sortUnreviewedCitations = (documentId?: number, pageNumber?: number) =>
  sortBy((citation: Citation) => {
    if (!citation.bounds) return Number.MAX_SAFE_INTEGER;

    const highlights = citationHighlightsFor(citation);
    const firstPage = highlights.length ? highlights[0].pageNumber : 1000;
    const lastPage = highlights.length
      ? highlights[highlights.length - 1].pageNumber
      : 1000;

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

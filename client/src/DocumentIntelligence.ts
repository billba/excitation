import { BlobClient } from "@azure/storage-blob";
import {
  createPerPageRegions,
  rangeToSummary,
  summaryToBounds,
  findClosestWordIndex,
  comparePointToPolygon,
  toPolygon4,
  type Bounds,
  type DocIntResponse,
  type Page,
  type Point,
} from "./di";
import { canResizeCitation } from "./StateUtils";
import { returnTextPolygonsFromDI } from "./Utility";
import { Event, FormDocument, LoadForm, Review } from "./Types";

function arraysAreEqual(arr1: number[], arr2: number[]) {
  if (arr1.length !== arr2.length) return false;
  return arr1.every((value, index) => value === arr2[index]);
}

export function boundsAreEqual(bounds1?: Bounds[], bounds2?: Bounds[]) {
  if (bounds1 === undefined || bounds2 === undefined) return false;
  if (bounds1.length !== bounds2.length) return false;
  return bounds1.every((b1, index) => b1.pageNumber === bounds2[index].pageNumber &&
    arraysAreEqual(b1.polygon, bounds2[index].polygon));
}

export async function loadFormData(formId: number) {
  const apiUrl = import.meta.env.VITE_API_URL;
  const form: LoadForm = await (
    await fetch(`${apiUrl}/form/${formId}`)
  ).json();
  const docs: FormDocument[] = [];
  const docFromId: { [id: number]: FormDocument } = {};

  console.log("raw form", form);

  for await (const doc of form.documents) {
    if (import.meta.env.VITE_DOCUMENT_BLOB_STORAGE_GENERATE_SAS_URL == "TRUE") {
      const diParams = new URLSearchParams();
      diParams.append("url", doc.diUrl);
      const diGenerateSasUrl = `${apiUrl}/blob-sas-url/?${diParams.toString()}`;
      const diSasUrl = await (await fetch(diGenerateSasUrl)).json();

      const blobClient = new BlobClient(diSasUrl);
      const blob = await blobClient.download();
      const blobText = await (await blob.blobBody)?.text();
      const analyzeResult = JSON.parse(blobText!);

      const pdfParams = new URLSearchParams();
      pdfParams.append("url", doc.pdfUrl);
      const pdfGenerateSasUrl = `${apiUrl}/blob-sas-url/?${pdfParams.toString()}`;
      doc.pdfUrl = await (await fetch(pdfGenerateSasUrl)).json();
      doc.di = {
        analyzeResult,
        createdDateTime: "unknown",
        lastUpdatedDateTime: "unknown",
        status: "unknown",
      };
    } else {
      doc.di = await (await fetch(doc.diUrl)).json();
    }

    doc.pages = doc.di.analyzeResult.pages.length;
    createPerPageRegions(doc.di);
    docs.push(doc);
    docFromId[doc.documentId] = doc;
  }

  console.log("done amending docs", docs);

  const updatedCitations: Event[] = [];

  for (const question of form.questions) {
    for (const citation of question.citations) {
      const { bounds, citationId, documentId } = citation;
      if (!bounds) {
        const bounds = returnTextPolygonsFromDI(
          citation.excerpt,
          docFromId[documentId].di
        );
        if (bounds) {
          citation.bounds = bounds;
          updatedCitations.push({
            type: "updateBounds",
            citationId,
            bounds,
            creator: "client",
          });
        }
      }
    }
  }

  console.log("amended form", form);

  // if (updatedCitations.length) {
  //   await dispatchEvents(updatedCitations);
  // }

  return { form, docs };
}

function wordCenter(polygon: number[]): Point {
  return {
    x: (polygon[0] + polygon[2] + polygon[4] + polygon[6]) / 4,
    y: (polygon[1] + polygon[3] + polygon[5] + polygon[7]) / 4,
  };
}

function wordsInBounds(page: Page, pageNumber: number, bounds: Bounds[]): number[] {
  const polygons = bounds
    .filter(bound => bound.pageNumber === pageNumber)
    .map(bound => toPolygon4(bound.polygon));
  return page.words.flatMap((word, index) =>
    polygons.some(polygon => comparePointToPolygon(wordCenter(word.polygon), polygon) === 0)
      ? [index] : []);
}

function wordHasRegion(page: Page, index: number): boolean {
  return !!page.regions?.some(region => index >= region.wordIndices[0] && index <= region.wordIndices[1]);
}

function hasSufficientBaselineOverlap(baselineWords: number[], includesWord: (index: number) => boolean): boolean {
  return baselineWords.some(includesWord);
}

export function resizeRetainsBaseline(
  di: DocIntResponse,
  pageNumber: number,
  baselineBounds: Bounds[],
  selectedBounds: Bounds[]
): boolean {
  const page = di.analyzeResult.pages[pageNumber - 1];
  if (!page) return false;
  const selectedWords = new Set(wordsInBounds(page, pageNumber, selectedBounds));
  return hasSufficientBaselineOverlap(wordsInBounds(page, pageNumber, baselineBounds), index => selectedWords.has(index));
}

export function constrainResizePointer(
  di: DocIntResponse,
  pageNumber: number,
  baselineBounds: Bounds[],
  anchor: Point,
  pointer: Point
): Point | undefined {
  const page = di.analyzeResult.pages[pageNumber - 1];
  if (!page || ![anchor.x, anchor.y, pointer.x, pointer.y].every(Number.isFinite)) {
    console.warn("Cannot constrain resize: unresolved selection endpoint");
    return;
  }
  const baselineWords = wordsInBounds(page, pageNumber, baselineBounds);
  const anchorIndex = findClosestWordIndex(page, anchor);
  const pointerIndex = findClosestWordIndex(page, pointer);
  if (!baselineWords.length || anchorIndex === null || pointerIndex === null) {
    console.warn("Cannot constrain resize: baseline contains no document words");
    return;
  }
  if (!wordHasRegion(page, anchorIndex) || !wordHasRegion(page, pointerIndex)) {
    console.warn("Cannot resize: selection endpoint has no text region");
    return;
  }

  const retainsBaseline = (endIndex: number) => hasSufficientBaselineOverlap(
    baselineWords,
    index => index >= Math.min(anchorIndex, endIndex) && index <= Math.max(anchorIndex, endIndex)
  );
  if (retainsBaseline(pointerIndex)) return pointer;

  for (let distance = 1; distance < page.words.length; distance++) {
    for (const index of [pointerIndex - distance, pointerIndex + distance]) {
      if (index >= 0 && index < page.words.length && wordHasRegion(page, index) && retainsBaseline(index)) {
        return wordCenter(page.words[index].polygon);
      }
    }
  }
  console.warn("Cannot constrain resize: no valid baseline selection");
}

export function resizeCitationEndpoints(
  di: DocIntResponse,
  pageNumber: number,
  bounds: Bounds[]
) {
  const page = di.analyzeResult.pages[pageNumber - 1];
  const indices = page ? wordsInBounds(page, pageNumber, bounds) : [];
  if (!page || !indices.length) {
    console.warn("Cannot resize: citation bounds contain no text");
    return;
  }
  return {
    start: wordCenter(page.words[indices[0]].polygon),
    end: wordCenter(page.words[indices[indices.length - 1]].polygon),
  };
}

export function constrainPassagePointer(
  di: DocIntResponse,
  pageNumber: number,
  anchor: Point,
  pointer: Point,
  movingStart: boolean
): Point | undefined {
  const page = di.analyzeResult.pages[pageNumber - 1];
  if (!page || ![anchor.x, anchor.y, pointer.x, pointer.y].every(Number.isFinite)) {
    console.warn("Cannot constrain resize: unresolved selection endpoint");
    return;
  }
  const anchorIndex = findClosestWordIndex(page, anchor);
  const pointerIndex = findClosestWordIndex(page, pointer);
  if (anchorIndex === null || pointerIndex === null ||
    !wordHasRegion(page, anchorIndex) || !wordHasRegion(page, pointerIndex)) {
    console.warn("Cannot constrain resize: endpoint has no text region");
    return;
  }
  return (movingStart ? pointerIndex > anchorIndex : pointerIndex < anchorIndex)
    ? wordCenter(page.words[anchorIndex].polygon)
    : pointer;
}

export function excerptFromBounds(di: DocIntResponse, bounds: Bounds[]): string | undefined {
  const pageNumbers = [...new Set(bounds.map(bound => bound.pageNumber))].sort((a, b) => a - b);
  const excerpts: string[] = [];
  for (const pageNumber of pageNumbers) {
    const page = di.analyzeResult.pages[pageNumber - 1];
    const indices = page ? wordsInBounds(page, pageNumber, bounds) : [];
    if (!page || !indices.length) {
      console.warn("Cannot resize: citation passage contains no document words");
      return;
    }
    excerpts.push(indices.map(index => page.words[index].content).join(" "));
  }
  return excerpts.join(" ");
}

export function hasWordAt(di: DocIntResponse, pageNumber: number, point: Point): boolean {
  return !!di.analyzeResult.pages[pageNumber - 1]?.words.some(({ polygon }) =>
    comparePointToPolygon(point, toPolygon4(polygon)) === 0);
}

export function getSelectionDetails(
  di: DocIntResponse,
  pageNumber: number,
  start: Point,
  end: Point
) {
  const summary = rangeToSummary({
    start: { page: pageNumber, point: start },
    end: { page: pageNumber, point: end },
  }, di);
  return {
    excerpt: summary.excerpt,
    polygons: summary.polygons,
    bounds: summaryToBounds(summary, true),
  };
}

export function resizeCitationSummary(
  di: DocIntResponse,
  pageNumber: number,
  start: Point,
  end: Point
) {
  const page = di.analyzeResult.pages[pageNumber - 1];
  if (!page || ![start.x, start.y, end.x, end.y].every(Number.isFinite)) {
    console.warn("Cannot resize: unresolved selection endpoint");
    return;
  }
  const endpoints = [findClosestWordIndex(page, start), findClosestWordIndex(page, end)];
  if (endpoints.some(index => index === null || !wordHasRegion(page, index))) {
    console.warn("Cannot resize: selection endpoint has no text region");
    return;
  }
  const summary = getSelectionDetails(di, pageNumber, start, end);
  if (!summary.excerpt?.trim() || !summary.polygons?.length) {
    console.warn("Cannot resize: no valid text selection");
    return;
  }
  if (!canResizeCitation({
    citationId: "",
    documentId: 0,
    review: Review.Unreviewed,
    excerpt: summary.excerpt,
    bounds: summary.bounds,
  }) || summary.bounds.some(bound => bound.pageNumber !== pageNumber)) {
    console.warn("Cannot resize: invalid or cross-page selection");
    return;
  }
  return { bounds: summary.bounds, excerpt: summary.excerpt };
}

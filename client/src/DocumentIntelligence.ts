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

export function resizeCitationEndpoints(
  di: DocIntResponse,
  pageNumber: number,
  bounds: Bounds[]
) {
  const page = di.analyzeResult.pages[pageNumber - 1];
  const polygons = bounds.map(bound => toPolygon4(bound.polygon));
  const points = page?.words?.map(({ polygon }) => ({
    x: (polygon[0] + polygon[2] + polygon[4] + polygon[6]) / 4,
    y: (polygon[1] + polygon[3] + polygon[5] + polygon[7]) / 4,
  })).filter(point => polygons.some(polygon => comparePointToPolygon(point, polygon) === 0));
  if (!points?.length) {
    console.warn("Cannot resize: citation bounds contain no text");
    return;
  }
  return {
    start: points[0],
    end: points[points.length - 1],
  };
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
  if (endpoints.some(index => index === null ||
    !page.regions?.some(region => index >= region.wordIndices[0] && index <= region.wordIndices[1]))) {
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

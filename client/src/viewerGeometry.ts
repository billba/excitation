import type { Bounds, Page as AnalysisPage, Point } from "./di";
import type { CitationHighlight } from "./Types";

export interface PdfPageGeometry {
  pageNumber: number;
  width: number;
  height: number;
  rotation: number;
  error?: string;
}

export interface CitationTransform {
  scaleX: number;
  scaleY: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface VisiblePageArea {
  pageNumber: number;
  area: number;
}

export interface PageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface VerticalBounds {
  top: number;
  bottom: number;
}

export interface PageVerticalPosition {
  top: number;
  scaleY: number;
}

const dimensionTolerance = 0.02;
const angleTolerance = 0.5;

export function isValidCitationPolygon(polygon: number[]): boolean {
  return polygon.length === 8 && polygon.every(Number.isFinite);
}

export function validCitationPolygonsForPage(
  bounds: readonly Bounds[] | undefined,
  pageNumber: number
): number[][] {
  return bounds
    ?.filter(bound => bound.pageNumber === pageNumber)
    .map(bound => bound.polygon)
    .filter(isValidCitationPolygon) ?? [];
}

/** The citation under `point`, preferring the smallest since it's hardest to hit. */
export function citationAtPoint(
  citations: { citationId: string; polygons: number[][] }[],
  point: { x: number; y: number }
): string | undefined {
  let smallest: { citationId: string; area: number } | undefined;
  for (const { citationId, polygons } of citations) {
    let area = 0;
    let hit = false;
    for (const polygon of polygons.filter(isValidCitationPolygon)) {
      const xs = polygon.filter((_, index) => index % 2 === 0);
      const ys = polygon.filter((_, index) => index % 2 === 1);
      const [left, right] = [Math.min(...xs), Math.max(...xs)];
      const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
      area += (right - left) * (bottom - top);
      hit ||= point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
    }
    if (hit && (!smallest || area < smallest.area)) smallest = { citationId, area };
  }
  return smallest?.citationId;
}

export function citationVerticalBounds(
  highlights: CitationHighlight[],
  pagePositions: ReadonlyMap<number, PageVerticalPosition>
): VerticalBounds | undefined {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const highlight of highlights) {
    const polygons = highlight.polygons.filter(isValidCitationPolygon);
    if (polygons.length === 0) continue;
    const position = pagePositions.get(highlight.pageNumber);
    if (
      !position ||
      !Number.isFinite(position.top) ||
      !Number.isFinite(position.scaleY) ||
      position.scaleY <= 0
    ) {
      return undefined;
    }
    for (const polygon of polygons) {
      for (let index = 1; index < polygon.length; index += 2) {
        const y = position.top + polygon[index] * position.scaleY;
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
    }
  }
  return Number.isFinite(top) && Number.isFinite(bottom)
    ? { top, bottom }
    : undefined;
}

export function pageNumbersInRenderWindow(
  firstVisiblePage: number,
  lastVisiblePage: number,
  pageCount: number,
  buffer = 1
): number[] {
  if (![firstVisiblePage, lastVisiblePage, pageCount, buffer].every(Number.isInteger) ||
    pageCount < 1 || buffer < 0 || firstVisiblePage > lastVisiblePage) {
    return [];
  }

  const first = Math.max(1, firstVisiblePage - buffer);
  const last = Math.min(pageCount, lastVisiblePage + buffer);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
}

export function activePageForViewport(visiblePages: VisiblePageArea[]): number | undefined {
  let active: VisiblePageArea | undefined;
  for (const page of visiblePages) {
    if (!Number.isInteger(page.pageNumber) || !Number.isFinite(page.area) || page.area <= 0) continue;
    if (!active || page.area > active.area ||
      (page.area === active.area && page.pageNumber < active.pageNumber)) {
      active = page;
    }
  }
  return active?.pageNumber;
}

/**
 * How far to scroll to reveal a citation and its controls (`target`), which
 * starts on `page`. In priority order: show the controls, show the whole
 * citation, don't scroll unnecessarily, show the whole page, show its top.
 * Without a `page`, scroll as little as possible.
 */
export function scrollAdjustmentToReveal(
  target: VerticalBounds,
  page: VerticalBounds | undefined,
  viewport: VerticalBounds,
  margin = 0
): number {
  if (target.top >= viewport.top && target.bottom <= viewport.bottom) return 0;

  const controlsAtTop = target.top - (viewport.top + margin);
  const citationAtBottom = target.bottom - (viewport.bottom - margin);
  // Too tall to fit: show as much as possible, starting with the controls.
  if (citationAtBottom > controlsAtTop) return controlsAtTop;

  // Showing the top of the page also shows the whole page whenever it fits.
  if (page && page.top - viewport.top >= citationAtBottom) {
    const pageAtTop = page.top - (viewport.top + margin);
    return Math.min(Math.max(pageAtTop, citationAtBottom), controlsAtTop);
  }
  return Math.min(Math.max(0, citationAtBottom), controlsAtTop);
}

function relativeDifference(left: number, right: number): number {
  return Math.abs(left - right) / Math.max(Math.abs(left), Math.abs(right));
}

export function citationTransformForPage(
  analysisPage: AnalysisPage | undefined,
  pdfPage: PdfPageGeometry | undefined,
  renderedWidth: number,
  renderedHeight: number
): CitationTransform | string {
  if (!analysisPage) return "Citation analysis is unavailable for this page.";
  if (!pdfPage) return "PDF page dimensions are unavailable.";
  if (pdfPage.error) return pdfPage.error;
  if (analysisPage.unit !== "inch" && analysisPage.unit !== "pixel") {
    return `Unsupported citation coordinate unit: ${analysisPage.unit}.`;
  }
  if (![analysisPage.width, analysisPage.height, renderedWidth, renderedHeight,
    pdfPage.width, pdfPage.height, analysisPage.angle, pdfPage.rotation].every(Number.isFinite) ||
    analysisPage.width <= 0 || analysisPage.height <= 0 ||
    renderedWidth <= 0 || renderedHeight <= 0 ||
    pdfPage.width <= 0 || pdfPage.height <= 0) {
    return "Page dimensions are invalid.";
  }
  const normalizedRotation = ((pdfPage.rotation % 360) + 360) % 360;
  if (normalizedRotation !== 0 || Math.abs(analysisPage.angle) > angleTolerance) {
    return "Rotated or skewed page coordinates are unsupported.";
  }

  if (relativeDifference(
    analysisPage.width / analysisPage.height,
    pdfPage.width / pdfPage.height
  ) > dimensionTolerance) {
    return "Citation and PDF page orientations do not match.";
  }

  const scaleX = renderedWidth / analysisPage.width;
  const scaleY = renderedHeight / analysisPage.height;
  if (relativeDifference(scaleX, scaleY) > dimensionTolerance) {
    return "Citation coordinates do not align with the rendered page dimensions.";
  }

  return {
    scaleX,
    scaleY,
    sourceWidth: analysisPage.width,
    sourceHeight: analysisPage.height,
  };
}

export function pointOnPage(
  clientX: number,
  clientY: number,
  rect: PageRect,
  transform: CitationTransform,
  clampToPage = false
): Point {
  let x = (clientX - rect.left) / transform.scaleX;
  let y = (clientY - rect.top) / transform.scaleY;
  if (clampToPage) {
    x = Math.max(0, Math.min(transform.sourceWidth, x));
    y = Math.max(0, Math.min(transform.sourceHeight, y));
  }
  return { x, y };
}


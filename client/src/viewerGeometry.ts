import type { Bounds, Page as AnalysisPage, Point } from "./di";
import { neighboringPassage, type Passage } from "./Passages";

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

export interface ScrollRevealRequest {
  pageNumber: number;
  polygons?: number[][];
  passageOnly?: boolean;
  passageDirection?: -1 | 1;
  centerOnReveal?: boolean;
  citationSelection?: boolean;
  origin?: Passage[];
  controlsOnly?: boolean;
}

export interface SourceRevealGeometry {
  page: VerticalBounds;
  viewport: VerticalBounds;
  controls?: VerticalBounds;
  citationPassages?: readonly Passage[];
  pagePositions: ReadonlyMap<number, PageVerticalPosition>;
}

const dimensionTolerance = 0.02;
const angleTolerance = 0.5;
// HighlightSvg adds 2px of outline padding; the 2px stroke extends 1px farther.
const citationOutlineOutset = 3;
const passageScrollMargin = 16;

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
  passages: readonly Passage[],
  pagePositions: ReadonlyMap<number, PageVerticalPosition>
): VerticalBounds | undefined {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const passage of passages) {
    const polygons = passage.polygons.filter(isValidCitationPolygon);
    if (polygons.length === 0) continue;
    const position = pagePositions.get(passage.pageNumber);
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

export function scrollAdjustmentToRevealPassage(
  target: VerticalBounds,
  controls: VerticalBounds,
  viewport: VerticalBounds,
  direction: -1 | 1 | undefined,
  margin: number
): number {
  const viewportHeight = viewport.bottom - viewport.top;
  const controlsHeight = controls.bottom - controls.top;
  if (controlsHeight > viewportHeight) return controls.top - viewport.top;

  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), max);
  if (target.bottom - target.top > viewportHeight) {
    return clamp(
      target.top - viewport.top,
      controls.bottom - viewport.bottom,
      controls.top - viewport.top
    );
  }

  // Without a direction of travel, leave room on the side being scrolled into view.
  const side = direction ??
    (target.bottom > viewport.bottom ? 1 : target.top < viewport.top ? -1 : undefined);
  const availableMargin = Math.min(margin, viewportHeight - (target.bottom - target.top));
  const topMargin = side === -1 ? availableMargin : 0;
  const bottomMargin = side === 1 ? availableMargin : 0;
  return clamp(
    0,
    target.bottom - viewport.bottom + bottomMargin,
    target.top - viewport.top - topMargin
  );
}

export function scrollAdjustmentToCenterCitation(
  target: VerticalBounds,
  citation: VerticalBounds,
  controls: VerticalBounds,
  viewport: VerticalBounds,
  passage?: { target: VerticalBounds; citation: VerticalBounds }
): number {
  if (target.bottom - target.top > viewport.bottom - viewport.top) {
    // A citation too tall to center gives way to its destination passage.
    if (passage) {
      return scrollAdjustmentToCenterCitation(passage.target, passage.citation, controls, viewport);
    }
    if (controls.bottom - controls.top > viewport.bottom - viewport.top) {
      return controls.top - viewport.top;
    }
    return Math.min(
      Math.max(target.top - viewport.top, controls.bottom - viewport.bottom),
      controls.top - viewport.top
    );
  }
  const centerAdjustment =
    (citation.top + citation.bottom - viewport.top - viewport.bottom) / 2;
  return Math.min(
    Math.max(centerAdjustment, target.bottom - viewport.bottom),
    target.top - viewport.top
  );
}

/**
 * How far to scroll when a citation is too tall to show: move the destination
 * `target` from its `centered` position to show as much of the `neighbor`
 * passage as possible, keeping `margin` beyond the destination.
 */
export function scrollAdjustmentToShowNeighbor(
  target: VerticalBounds,
  neighbor: VerticalBounds,
  viewport: VerticalBounds,
  centered: number,
  margin: number
): number {
  const spare = viewport.bottom - viewport.top - (target.bottom - target.top);
  if (spare < 0) return centered;
  const room = Math.min(margin, spare);

  if (neighbor.top >= target.top) {
    const limit = target.top - viewport.top - room;
    if (neighbor.top - limit >= viewport.bottom) return centered;
    return Math.min(limit, Math.max(centered, neighbor.bottom - viewport.bottom + margin));
  }
  const limit = target.bottom - viewport.bottom + room;
  if (neighbor.bottom - limit <= viewport.top) return centered;
  return Math.max(limit, Math.min(centered, neighbor.top - viewport.top - margin));
}

/** Plans a reveal from measured geometry without reading or changing the DOM. */
export function scrollAdjustmentForSourceReveal(
  reveal: ScrollRevealRequest,
  { page, viewport, controls, citationPassages, pagePositions }: SourceRevealGeometry
): number {
  const boundsForPassages = (passages: readonly Passage[]) =>
    citationVerticalBounds(passages, pagePositions);
  const fallbackPassage = { pageNumber: reveal.pageNumber, polygons: reveal.polygons ?? [] };
  if (!controls) {
    const regionTop = boundsForPassages([fallbackPassage])?.top ?? page.top;
    return regionTop - viewport.top;
  }

  const passages = citationPassages?.filter(passage =>
    reveal.passageOnly
      ? passage.pageNumber === reveal.pageNumber
      : passage.pageNumber >= reveal.pageNumber
  ) ?? [fallbackPassage];
  const citationBounds = reveal.controlsOnly ? undefined : boundsForPassages(passages);
  const outset = reveal.passageOnly ? citationOutlineOutset : 0;
  const target = {
    top: Math.min(controls.top, citationBounds ? citationBounds.top - outset : controls.top),
    bottom: Math.max(controls.bottom, citationBounds ? citationBounds.bottom + outset : controls.bottom),
  };
  let centeredCitation = citationBounds;
  let neighborBounds: VerticalBounds | undefined;
  if (reveal.citationSelection && citationPassages) {
    centeredCitation = boundsForPassages(citationPassages) ?? centeredCitation;
    const neighbor =
      neighboringPassage(citationPassages, reveal.pageNumber, 1) ??
      neighboringPassage(citationPassages, reveal.pageNumber, -1);
    neighborBounds = neighbor && boundsForPassages([neighbor]);
  }
  const centeredTarget = reveal.citationSelection && centeredCitation
    ? {
        top: Math.min(controls.top, centeredCitation.top - citationOutlineOutset),
        bottom: Math.max(controls.bottom, centeredCitation.bottom + citationOutlineOutset),
      }
    : target;
  const viewportHeight = viewport.bottom - viewport.top;

  // A citation too tall to show is the passage plus what fits of its neighbor.
  let destination = centeredTarget;
  let neighbor: VerticalBounds | undefined;
  let partialNeighbor = false;
  if (centeredTarget.bottom - centeredTarget.top > viewportHeight) {
    destination = target;
    const spare = viewportHeight - (target.bottom - target.top);
    if (neighborBounds && spare >= 0) {
      const outlined = {
        top: neighborBounds.top - citationOutlineOutset,
        bottom: neighborBounds.bottom + citationOutlineOutset,
      };
      const union = {
        top: Math.min(target.top, outlined.top),
        bottom: Math.max(target.bottom, outlined.bottom),
      };
      const reach = outlined.top >= target.top
        ? outlined.top - target.top
        : target.bottom - outlined.bottom;
      if (union.bottom - union.top <= viewportHeight) {
        destination = union;
        neighbor = outlined;
      } else if (reach + Math.min(passageScrollMargin, spare) < viewportHeight) {
        neighbor = outlined;
        partialNeighbor = true;
      }
    }
  }

  // Keep the nearest line of the origin with the destination when they fit.
  const originBounds = reveal.origin && boundsForPassages(reveal.origin);
  let together: VerticalBounds | undefined;
  if (reveal.origin && originBounds) {
    const upward = reveal.passageDirection
      ? reveal.passageDirection === -1
      : target.top < originBounds.top;
    const byPage = [...reveal.origin].sort((a, b) => a.pageNumber - b.pageNumber);
    const { pageNumber, polygons } = byPage[upward ? 0 : byPage.length - 1];
    const edge = (polygon: number[]) => {
      const ys = polygon.filter((_, index) => index % 2 === 1);
      return upward ? Math.min(...ys) : -Math.max(...ys);
    };
    const line = polygons.filter(isValidCitationPolygon).sort((a, b) => edge(a) - edge(b))[0];
    const lineBounds = line && boundsForPassages([{ pageNumber, polygons: [line] }]);
    if (lineBounds) {
      together = {
        top: Math.min(destination.top, lineBounds.top - citationOutlineOutset),
        bottom: Math.max(destination.bottom, lineBounds.bottom + citationOutlineOutset),
      };
    }
  }
  const offscreen = destination.bottom <= viewport.top || destination.top >= viewport.bottom;
  const showTogether = !partialNeighbor &&
    together !== undefined && together.bottom - together.top <= viewportHeight;
  const center = reveal.passageOnly && !showTogether && (reveal.centerOnReveal || offscreen);
  let revealTarget = showTogether ? together! : target;
  if (!showTogether && (center || reveal.citationSelection)) {
    if (center || neighbor) {
      const adjustment = center
        ? scrollAdjustmentToCenterCitation(
            centeredTarget, centeredCitation ?? centeredTarget, controls, viewport,
            { target, citation: citationBounds ?? target }
          )
        : scrollAdjustmentToRevealPassage(
            target, controls, viewport, reveal.passageDirection, passageScrollMargin
          );
      return neighbor
        ? scrollAdjustmentToShowNeighbor(target, neighbor, viewport, adjustment, passageScrollMargin)
        : adjustment;
    }
    revealTarget = destination;
  }
  return reveal.passageOnly
    ? scrollAdjustmentToRevealPassage(
        revealTarget, controls, viewport, reveal.passageDirection, passageScrollMargin
      )
    : scrollAdjustmentToReveal(target, reveal.controlsOnly ? undefined : page, viewport, 8);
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


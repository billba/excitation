import { useCallback, useEffect, useMemo, useRef } from "react";
import { Document, Page } from "react-pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Point } from "./di";
import { CitationOverlay } from "./CitationOverlay";
import { hasWordAt } from "./DocumentIntelligence";
import { useAppState } from "./State";
import { asyncHelpers } from "./state/async";
import {
  getDocument,
  getCitationPassages,
  hasCitationContext,
  hasDocumentContext,
  isResizeMode,
} from "./StateUtils";
import {
  activePageForViewport,
  citationAtPoint,
  citationTransformForPage,
  pageNumbersInRenderWindow,
  pointOnPage,
  scrollAdjustmentForSourceReveal,
  validCitationPolygonsForPage,
  type CitationTransform,
  type PdfPageGeometry,
  type PageVerticalPosition,
} from "./viewerGeometry";
import {
  ApplicationMode,
  type LoadedState,
  type ViewerPageGeometry,
  Review,
} from "./Types";

type PageLayout = {
  width: number;
  height: number;
  transform: CitationTransform | string;
};

type SelectionStart = {
  pageNumber: number;
  point: Point;
  client: { x: number; y: number };
  // The citation that a click, as opposed to a drag, will choose.
  citationId?: string;
  holdTimer?: ReturnType<typeof setTimeout>;
};

// Screen pixels the pointer must travel for a press to become a drag.
const dragThreshold = 3;
// How long a press on a word takes to start a new citation there.
const holdDelay = 200;
const pageGeometryConcurrency = 4;

function pageNumberFromTarget(target: EventTarget | null): number | undefined {
  const element = target as Element | null;
  if (!element || typeof element.closest !== "function") return undefined;
  const pageSlot = element.closest<HTMLElement>(".viewer-page-slot");
  const pageNumber = Number(pageSlot?.dataset.pageNumber);
  return Number.isInteger(pageNumber) && pageNumber > 0 ? pageNumber : undefined;
}

export function Viewer() {
  const [rawState, dispatch] = useAppState();
  const state = rawState as LoadedState;
  const viewerState = state.viewer;
  const documentId = hasDocumentContext(state.ux)
    ? state.ux.documentId
    : undefined;
  const uxPageNumber = hasDocumentContext(state.ux)
    ? state.ux.pageNumber
    : undefined;
  const mode = state.ux.mode;
  const document = documentId === undefined ? undefined : getDocument(state, documentId);
  const pdfPageCount =
    viewerState.documentId === documentId ? viewerState.pdfPageCount : undefined;
  const pageCount = pdfPageCount ?? 0;
  const documentError =
    viewerState.documentId === documentId ? viewerState.documentError : undefined;
  const countMismatch = document !== undefined &&
    pdfPageCount !== undefined &&
    document.pages !== pdfPageCount;
  const sourceInteractionsEnabled =
    document !== undefined &&
    pdfPageCount !== undefined &&
    !countMismatch &&
    documentError === undefined;
  const activePage =
    viewerState.documentId === documentId
      ? viewerState.activePage
      : undefined;
  const currentPage = activePage ?? uxPageNumber ?? 1;
  const visiblePageRange =
    viewerState.documentId === documentId
      ? viewerState.visiblePageRange
      : undefined;
  const sourceReveal = viewerState.sourceReveal;
  const asyncing = asyncHelpers(state.asyncState).isAsyncing;
  const viewerRef = useRef<HTMLDivElement>(null);
  const selectionStartRef = useRef<SelectionStart | undefined>(undefined);
  const lastViewportRef = useRef<{
    documentId: number;
    activePage: number;
    firstVisiblePage: number;
    lastVisiblePage: number;
  }>();
  const lastRevealRevisionRef = useRef<number>();
  const pointerRef = useRef<{ x: number; y: number }>();
  const focusingPassageRef = useRef(false);
  const pdfLoadRevisionRef = useRef(0);

  const pageLayouts = useMemo(() => {
    const layouts = new Map<number, PageLayout>();
    if (!document || pageCount === 0) return layouts;

    const analysisPages = new Map<
      number,
      (typeof document.di.analyzeResult.pages)[number]
    >(
      document.di.analyzeResult.pages.map((page) => [page.pageNumber, page])
    );
    const pageGeometry: ViewerPageGeometry[] =
      viewerState.documentId === documentId ? viewerState.pageGeometry : [];

    for (let page = 1; page <= pageCount; page += 1) {
      const analysisPage = analysisPages.get(page);
      const measuredPage = pageGeometry[page - 1];
      const validMeasuredPage =
        measuredPage &&
        measuredPage.width > 0 &&
        measuredPage.height > 0;
      const fallbackScale = analysisPage?.unit === "pixel" ? 1 : 72;
      const width = validMeasuredPage
        ? measuredPage.width
        : (analysisPage?.width ?? 612 / fallbackScale) * fallbackScale;
      const height = validMeasuredPage
        ? measuredPage.height
        : (analysisPage?.height ?? 792 / fallbackScale) * fallbackScale;
      const pdfPage: PdfPageGeometry | undefined = measuredPage
        ? measuredPage
        : undefined;
      const transform = citationTransformForPage(
        analysisPage,
        pdfPage,
        width,
        height
      );
      layouts.set(page, { width, height, transform });
    }
    return layouts;
  }, [
    document,
    documentId,
    pageCount,
    viewerState.documentId,
    viewerState.pageGeometry,
  ]);

  const pagesToRender = useMemo(
    () =>
      new Set(
        pageNumbersInRenderWindow(
          visiblePageRange?.firstPage ?? currentPage,
          visiblePageRange?.lastPage ?? currentPage,
          pageCount
        )
      ),
    [visiblePageRange, currentPage, pageCount]
  );

  const getPageBounds = useCallback((page: number): DOMRect | undefined => {
    const pageSlot = viewerRef.current?.querySelector?.<HTMLElement>(
      `.viewer-page-slot[data-page-number="${page}"]`
    );
    return pageSlot?.getBoundingClientRect() ??
      viewerRef.current?.getBoundingClientRect();
  }, []);

  const getPagePoint = useCallback(
    (
      page: number,
      clientX: number,
      clientY: number,
      clampToPage: boolean
    ): Point | undefined => {
      const layout = pageLayouts.get(page);
      if (!layout || !viewerState.pageGeometry[page - 1] ||
        typeof layout.transform === "string") return undefined;
      const bounds = getPageBounds(page);
      if (!bounds) return undefined;
      return pointOnPage(
        clientX,
        clientY,
        bounds,
        layout.transform,
        clampToPage
      );
    },
    [getPageBounds, pageLayouts, viewerState.pageGeometry]
  );

  const handleDocumentLoadSuccess = useCallback(
    async (pdf: PDFDocumentProxy) => {
      if (documentId === undefined) return;
      const loadRevision = ++pdfLoadRevisionRef.current;
      const isCurrentLoad = () => pdfLoadRevisionRef.current === loadRevision;
      if (!Number.isInteger(pdf.numPages) || pdf.numPages < 1) {
        dispatch({
          type: "setPdfLoadError",
          documentId,
          error: "The PDF does not contain any pages.",
        });
        return;
      }

      dispatch({
        type: "setPdfPageMetadata",
        documentId,
        pageCount: pdf.numPages,
        pages: [],
      });
      const visiblePages = pageNumbersInRenderWindow(
        visiblePageRange?.firstPage ?? currentPage,
        visiblePageRange?.lastPage ?? currentPage,
        pdf.numPages
      );
      const visiblePageSet = new Set(visiblePages);
      const remainingPages = Array.from({ length: pdf.numPages }, (_, index) => index + 1)
        .filter(page => !visiblePageSet.has(page));
      const loadPages = async (pageNumbers: number[]) => {
        let nextPage = 0;
        const loadPage = async (pageNumber: number): Promise<ViewerPageGeometry> => {
          try {
            const page = await pdf.getPage(pageNumber);
            const viewport = page.getViewport({ scale: 1 });
            return {
              pageNumber,
              width: viewport.width,
              height: viewport.height,
              rotation: page.rotate,
            };
          } catch (error) {
            console.error(`Unable to determine geometry for PDF page ${pageNumber}.`, error);
            return {
              pageNumber,
              width: 0,
              height: 0,
              rotation: 0,
              error: `Unable to determine PDF page ${pageNumber} dimensions.`,
            };
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(pageGeometryConcurrency, pageNumbers.length) }, async () => {
            while (isCurrentLoad() && nextPage < pageNumbers.length) {
              const pageNumber = pageNumbers[nextPage++];
              const geometry = await loadPage(pageNumber);
              if (!isCurrentLoad()) return;
              dispatch({
                type: "setPdfPageMetadata",
                documentId,
                pageCount: pdf.numPages,
                pages: [geometry],
              });
            }
          })
        );
      };
      await loadPages(visiblePages);
      if (isCurrentLoad()) await loadPages(remainingPages);
    },
    [dispatch, documentId, currentPage, visiblePageRange]
  );

  const handleDocumentLoadError = useCallback(
    (error: Error) => {
      if (documentId === undefined) return;
      pdfLoadRevisionRef.current += 1;
      dispatch({
        type: "setPdfLoadError",
        documentId,
        error: error.message,
      });
    },
    [dispatch, documentId]
  );

  useEffect(() => {
    const viewport = viewerRef.current;
    const scrollRoot = viewport?.parentElement;
    if (
      typeof window === "undefined" ||
      !viewport ||
      !scrollRoot ||
      pageCount === 0 ||
      documentId === undefined
    ) {
      return;
    }

    lastViewportRef.current = undefined;
    let frame: number | undefined;
    const updateViewport = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const rootBounds = scrollRoot.getBoundingClientRect();
        const navbarHeight =
          scrollRoot.querySelector<HTMLElement>("#navbar")?.getBoundingClientRect().height ?? 0;
        const visibleTop = rootBounds.top + navbarHeight;
        const visibleBottom = rootBounds.bottom;
        const visibleLeft = rootBounds.left;
        const visibleRight = visibleLeft + scrollRoot.clientWidth;
        const slots = Array.from(
          viewport.querySelectorAll<HTMLElement>(".viewer-page-slot")
        );

        let low = 0;
        let high = slots.length;
        while (low < high) {
          const middle = Math.floor((low + high) / 2);
          if (slots[middle].getBoundingClientRect().bottom <= visibleTop) {
            low = middle + 1;
          } else {
            high = middle;
          }
        }

        const visiblePages: Array<{ pageNumber: number; area: number }> = [];
        for (let index = low; index < slots.length; index += 1) {
          const slot = slots[index];
          const bounds = slot.getBoundingClientRect();
          if (bounds.top >= visibleBottom) break;
          const visibleWidth = Math.max(
            0,
            Math.min(bounds.right, visibleRight) - Math.max(bounds.left, visibleLeft)
          );
          const visibleHeight = Math.max(
            0,
            Math.min(bounds.bottom, visibleBottom) - Math.max(bounds.top, visibleTop)
          );
          if (visibleWidth > 0 && visibleHeight > 0) {
            visiblePages.push({
              pageNumber: Number(slot.dataset.pageNumber),
              area: visibleWidth * visibleHeight,
            });
          }
        }

        const visibleActivePage = activePageForViewport(visiblePages);
        if (!visibleActivePage || visiblePages.length === 0) return;
        const firstVisiblePage = visiblePages[0].pageNumber;
        const lastVisiblePage = visiblePages[visiblePages.length - 1].pageNumber;
        const previous = lastViewportRef.current;
        if (
          previous &&
          previous.documentId === documentId &&
          previous.activePage === visibleActivePage &&
          previous.firstVisiblePage === firstVisiblePage &&
          previous.lastVisiblePage === lastVisiblePage
        ) {
          return;
        }
        lastViewportRef.current = {
          documentId,
          activePage: visibleActivePage,
          firstVisiblePage,
          lastVisiblePage,
        };
        dispatch({
          type: "setViewportPages",
          documentId,
          activePage: visibleActivePage,
          firstVisiblePage,
          lastVisiblePage,
        });
      });
    };

    scrollRoot.addEventListener("scroll", updateViewport, { passive: true });
    window.addEventListener("resize", updateViewport);
    updateViewport();
    return () => {
      scrollRoot.removeEventListener("scroll", updateViewport);
      window.removeEventListener("resize", updateViewport);
      if (frame !== undefined) window.cancelAnimationFrame(frame);
    };
  }, [dispatch, documentId, pageCount, pageLayouts]);

  useEffect(() => {
    if (
      documentId === undefined ||
      pageCount === 0 ||
      sourceReveal?.documentId !== documentId ||
      sourceReveal.revision === lastRevealRevisionRef.current
    ) {
      return;
    }
    const citationId = sourceReveal.kind === "page" ? undefined : sourceReveal.citationId;
    if (countMismatch && citationId !== undefined) {
      lastRevealRevisionRef.current = sourceReveal.revision;
      return;
    }
    if (sourceReveal.pageNumber < 1 || sourceReveal.pageNumber > pageCount) return;
    if (citationId !== undefined && !viewerState.pageGeometry[sourceReveal.pageNumber - 1]) return;

    const scrollRoot = viewerRef.current?.parentElement;
    const pageSlot = viewerRef.current?.querySelector?.<HTMLElement>(
      `.viewer-page-slot[data-page-number="${sourceReveal.pageNumber}"]`
    );
    const layout = pageLayouts.get(sourceReveal.pageNumber);
    if (!scrollRoot || !pageSlot || !layout) return;
    const focusPassageId = "focusPassageId" in sourceReveal ? sourceReveal.focusPassageId : undefined;
    if (focusPassageId) {
      const passageStop = pageSlot.querySelector<HTMLElement>(
        `[data-citation-passage-id="${focusPassageId}"]`
      );
      if (passageStop) {
        focusingPassageRef.current = true;
        try {
          passageStop.focus({ preventScroll: true });
        } finally {
          focusingPassageRef.current = false;
        }
      } else {
        return;
      }
    }
    if (
      citationId !== undefined &&
      typeof layout.transform === "string"
    ) {
      lastRevealRevisionRef.current = sourceReveal.revision;
      scrollRoot.dispatchEvent(new Event("scroll"));
      return;
    }

    const pageBounds = pageSlot.getBoundingClientRect();
    const rootBounds = scrollRoot.getBoundingClientRect();
    const navbarHeight =
      scrollRoot.querySelector<HTMLElement>("#navbar")?.getBoundingClientRect().height ?? 0;
    const selectedLayer = citationId === undefined
      ? undefined
      : Array.from(
        pageSlot.querySelectorAll<HTMLElement>(".viewer-citation-layer")
      ).find(layer => layer.dataset.citationId === citationId);
    const controls = selectedLayer?.querySelector<HTMLElement>("#floater")?.getBoundingClientRect();
    const citationPassages = hasCitationContext(state.ux) &&
      state.ux.citationId === citationId
      ? getCitationPassages(state)
      : undefined;
    const origin = sourceReveal.kind === "citation" || sourceReveal.kind === "passage"
      ? sourceReveal.origin
      : undefined;
    const geometryPassages = sourceReveal.kind === "citation"
      ? citationPassages
      : sourceReveal.kind === "initial"
        ? citationPassages?.filter(passage => passage.pageNumber >= sourceReveal.pageNumber)
        : undefined;
    const pageNumbers = new Set([
      sourceReveal.pageNumber,
      ...(geometryPassages?.map(passage => passage.pageNumber) ?? []),
      ...(origin?.map(passage => passage.pageNumber) ?? []),
    ]);
    if (Array.from(pageNumbers).some(page => !viewerState.pageGeometry[page - 1])) return;
    const pagePositions = new Map<number, PageVerticalPosition>();
    for (const pageNumber of pageNumbers) {
      const citedPageSlot = pageNumber === sourceReveal.pageNumber
        ? pageSlot
        : viewerRef.current?.querySelector<HTMLElement>(
            `.viewer-page-slot[data-page-number="${pageNumber}"]`
          );
      const citedLayout = pageLayouts.get(pageNumber);
      if (citedPageSlot && citedLayout && viewerState.pageGeometry[pageNumber - 1] &&
        typeof citedLayout.transform !== "string" && !countMismatch) {
        pagePositions.set(pageNumber, {
          top: pageNumber === sourceReveal.pageNumber
            ? pageBounds.top
            : citedPageSlot.getBoundingClientRect().top,
          scaleY: citedLayout.transform.scaleY,
        });
      }
    }
    const adjustment = scrollAdjustmentForSourceReveal(sourceReveal, {
      page: pageBounds,
      viewport: { top: rootBounds.top + navbarHeight, bottom: rootBounds.bottom },
      controls,
      citationPassages,
      pagePositions,
    });
    if (adjustment !== 0) scrollRoot.scrollTop += adjustment;
    lastRevealRevisionRef.current = sourceReveal.revision;
    lastViewportRef.current = undefined;
    scrollRoot.dispatchEvent(new Event("scroll"));
  }, [
    countMismatch,
    documentId,
    pageCount,
    pageLayouts,
    sourceReveal,
    state,
    viewerState.pageGeometry,
  ]);

  const citationIdAt = (pageNumber: number, point: Point) => {
    const { ux } = state;
    const candidates = state.questions[ux.questionIndex].citations
      .filter(citation => citation.documentId === documentId)
      .map(citation => ({
        citationId: citation.citationId,
        polygons: validCitationPolygonsForPage(
          isResizeMode(ux) && ux.citationId === citation.citationId
            ? ux.currentBounds
            : citation.bounds,
          pageNumber
        ),
      }));
    if (ux.mode === ApplicationMode.PendingCitation) {
      candidates.push({
        citationId: "pending",
        polygons: validCitationPolygonsForPage(ux.bounds, pageNumber),
      });
    }
    return citationAtPoint(candidates, point);
  };

  const setPreview = (citationId?: string, passagePage?: number) => {
    if (
      citationId !== viewerState.previewCitationId ||
      passagePage !== viewerState.previewPassagePage
    ) {
      dispatch({ type: "previewCitation", citationId, passagePage });
    }
  };

  // Preview whatever a click at this position would choose.
  const previewAt = (target: EventTarget | null, x: number, y: number) => {
    const page = pageNumberFromTarget(target);
    const onControl = !!(target as Element | null)?.closest?.("#floater, .resize-handle");
    const point = page !== undefined && sourceInteractionsEnabled && !onControl
      ? getPagePoint(page, x, y, false)
      : undefined;
    setPreview(point ? citationIdAt(page!, point) : undefined, point ? page : undefined);
  };

  // Scrolling moves citations under a resting pointer.
  useEffect(() => {
    const scrollRoot = viewerRef.current?.parentElement;
    if (!scrollRoot) return;
    const handleScroll = () => {
      const pointer = pointerRef.current;
      if (pointer) {
        previewAt(window.document.elementFromPoint(pointer.x, pointer.y), pointer.x, pointer.y);
      }
    };
    scrollRoot.addEventListener("scroll", handleScroll, { passive: true });
    return () => scrollRoot.removeEventListener("scroll", handleScroll);
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const clearPendingPress = () => {
      clearTimeout(selectionStartRef.current?.holdTimer);
      selectionStartRef.current = undefined;
    };
    window.addEventListener("mouseup", clearPendingPress);
    window.addEventListener("blur", clearPendingPress);
    return () => {
      window.removeEventListener("mouseup", clearPendingPress);
      window.removeEventListener("blur", clearPendingPress);
      clearPendingPress();
    };
  }, [documentId, state.ux.questionIndex]);

  const cancelHold = () => clearTimeout(selectionStartRef.current?.holdTimer);

  const handleMouseLeave = () => {
    cancelHold();
    pointerRef.current = undefined;
    setPreview(undefined);
  };

  const beginSelection = (selectionStart: SelectionStart, end: Point) => {
    cancelHold();
    selectionStart.citationId = undefined;
    setPreview(undefined);
    dispatch({
      type: "setSelectionStart",
      documentId: documentId!,
      pageNumber: selectionStart.pageNumber,
      start: selectionStart.point,
      end,
    });
  };

  const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    cancelHold();
    selectionStartRef.current = undefined;
    if (!sourceInteractionsEnabled ||
      (mode === ApplicationMode.PendingCitation && asyncing)) {
      return;
    }

    const page = pageNumberFromTarget(event.target) ?? activePage ?? currentPage;
    if (page < 1 || page > pageCount) return;
    const point = getPagePoint(page, event.clientX, event.clientY, true);
    if (!point) return;

    const citationId = citationIdAt(page, point);
    const startPress = (citationId?: string) => {
      const selectionStart: SelectionStart = {
        pageNumber: page,
        point,
        client: { x: event.clientX, y: event.clientY },
        citationId,
      };
      selectionStartRef.current = selectionStart;
      if (!event.button && !event.ctrlKey && hasWordAt(document!.di, page, point)) {
        selectionStart.holdTimer = setTimeout(() => {
          if (selectionStartRef.current === selectionStart) {
            beginSelection(selectionStart, point);
          }
        }, holdDelay);
      }
    };
    // Over a citation, wait for mouseup or movement to tell a click from a drag.
    if (citationId !== undefined &&
      !(isResizeMode(state.ux) && state.ux.citationId === citationId && page === uxPageNumber)) {
      startPress(citationId);
      return;
    }

    if (isResizeMode(state.ux)) {
      if (mode === ApplicationMode.ResizingCitation && page !== uxPageNumber) return;
      const bounds = state.ux.currentBounds;
      if (
        bounds.some(({ pageNumber, polygon }) =>
          pageNumber === page &&
          point.x >= polygon[0] &&
          point.y >= polygon[1] &&
          point.x <= polygon[4] &&
          point.y <= polygon[5]
        )
      ) {
        return;
      }
      dispatch({ type: "cancelResize" });
      dispatch({ type: "selectCitation" });
    } else if (mode === ApplicationMode.ViewingCitation) {
      dispatch({ type: "selectCitation" });
    }

    startPress();
  };

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    pointerRef.current = { x: event.clientX, y: event.clientY };
    if (!selectionStartRef.current && !event.buttons) {
      previewAt(event.target, event.clientX, event.clientY);
    }
    if (!sourceInteractionsEnabled ||
      (mode === ApplicationMode.PendingCitation && asyncing)) {
      return;
    }
    const selectionStart = selectionStartRef.current;
    if (!selectionStart || mode === ApplicationMode.SelectingNewCitation) return;

    const point = getPagePoint(
      selectionStart.pageNumber,
      event.clientX,
      event.clientY,
      true
    );
    if (!point) return;
    if (
      Math.hypot(
        event.clientX - selectionStart.client.x,
        event.clientY - selectionStart.client.y
      ) > dragThreshold
    ) {
      beginSelection(selectionStart, point);
    }
  };

  const handleMouseUp = () => {
    cancelHold();
    const start = selectionStartRef.current;
    selectionStartRef.current = undefined;
    if (mode === ApplicationMode.SelectingNewCitation) {
      dispatch({ type: "endSelection" });
    } else if (start?.citationId === "pending") {
      dispatch({ type: "revealPendingCitation" });
    } else if (start?.citationId !== undefined) {
      const { ux } = state;
      // Another passage of the selected citation is a move between passages.
      if (hasCitationContext(ux) && ux.citationId === start.citationId &&
        ux.currentPassagePage !== start.pageNumber) {
        dispatch({
          type: "setCurrentPassage",
          citationId: start.citationId,
          pageNumber: start.pageNumber,
          reveal: true,
        });
      } else {
        dispatch({
          type: "selectCitation",
          citationId: start.citationId,
          pageNumber: start.pageNumber,
        });
      }
    } else if (start && mode === ApplicationMode.PendingCitation) {
      dispatch({ type: "discardPendingCitation" });
    }
  };

  useEffect(() => {
    if (!sourceInteractionsEnabled) return;
    if (typeof window === "undefined") return;
    if (
      mode !== ApplicationMode.ResizingCitation &&
      mode !== ApplicationMode.SelectingNewCitation
    ) {
      return;
    }

    const handleWindowMouseMove = (event: MouseEvent) => {
      if (asyncing) return;
      if (uxPageNumber === undefined) return;
      const point = getPagePoint(
        uxPageNumber,
        event.clientX,
        event.clientY,
        true
      );
      if (!point) return;
      if (mode === ApplicationMode.ResizingCitation) {
        dispatch({ type: "updateResizeDrag", currentPointerPosition: point });
      } else {
        dispatch({ type: "setSelectionEnd", end: point });
      }
    };
    const endDrag = () => {
      selectionStartRef.current = undefined;
      dispatch(mode === ApplicationMode.ResizingCitation
        ? { type: "stopResizeDrag" }
        : { type: "endSelection" });
    };
    const handleWindowMouseUp = (event?: MouseEvent) => {
      // Selection releases inside the viewer are handled by handleMouseUp.
      if (
        mode === ApplicationMode.SelectingNewCitation &&
        event?.type === "mouseup" &&
        typeof Node !== "undefined" &&
        event.target instanceof Node &&
        viewerRef.current?.contains?.(event.target)
      ) {
        return;
      }
      endDrag();
    };

    window.addEventListener("mousemove", handleWindowMouseMove);
    window.addEventListener("mouseup", handleWindowMouseUp);
    window.addEventListener("blur", endDrag);
    return () => {
      window.removeEventListener("mousemove", handleWindowMouseMove);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      window.removeEventListener("blur", endDrag);
    };
  }, [
    dispatch,
    getPagePoint,
    mode,
    sourceInteractionsEnabled,
    asyncing,
    uxPageNumber,
  ]);

  useEffect(() => () => {
    pdfLoadRevisionRef.current += 1;
  }, [documentId]);

  if (documentId === undefined || !document) {
    return <div>Select a document to view its PDF</div>;
  }

  // previewCitationId tracks what a click under the pointer would choose.
  const hovered = viewerState.previewCitationId;
  const cursor = !sourceInteractionsEnabled
    ? undefined
    : hovered === undefined
      ? "text"
      : hovered === "pending" ||
        (hasCitationContext(state.ux) && hovered === state.ux.citationId)
        ? "default"
        : "pointer";

  return (
    <div
      id="viewer-viewport"
      data-cursor={cursor}
      ref={viewerRef}
      onFocusCapture={event => {
        if (focusingPassageRef.current) event.stopPropagation();
      }}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseLeave}
      onKeyDown={event => {
        if (
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          asyncing ||
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement
        ) return;
        if (isResizeMode(state.ux)) {
          if (
            state.ux.mode === ApplicationMode.ResizePending &&
            event.key.toLowerCase() === "a"
          ) {
            event.preventDefault();
            dispatch({ type: "completeResize" });
          }
          return;
        }
        if (event.key.toLowerCase() === "a" && hasCitationContext(state.ux)) {
          event.preventDefault();
          dispatch({
            type: "reviewCitation",
            citationId: state.ux.citationId,
            review: Review.Approved,
          });
        } else if (event.key.toLowerCase() === "r" && hasCitationContext(state.ux)) {
          event.preventDefault();
          dispatch({
            type: "reviewCitation",
            citationId: state.ux.citationId,
            review: Review.Rejected,
          });
        }
      }}
    >
      {countMismatch && (
        <div className="viewer-status viewer-status-error" role="alert">
          Page count mismatch: the PDF has {pdfPageCount} pages and its analysis has {document.pages}.
          Citation positioning is unavailable; raw PDF navigation remains available.
        </div>
      )}
      {documentError && (
        <div className="viewer-status viewer-status-error" role="alert">
          Unable to load this PDF: {documentError}
        </div>
      )}
      <Document
        key={documentId}
        file={document.pdfUrl}
        onLoadSuccess={handleDocumentLoadSuccess}
        onLoadError={handleDocumentLoadError}
        loading={<div className="viewer-status">Loading PDF…</div>}
        error={<div className="viewer-status viewer-status-error" role="alert">Unable to load PDF.</div>}
      >
        {pageCount === 0 && !documentError && (
          <div className="viewer-status">Loading PDF page dimensions…</div>
        )}
        {Array.from({ length: pageCount }, (_, index) => {
          const page = index + 1;
          const layout = pageLayouts.get(page);
          if (!layout) return null;
          const transform =
            typeof layout.transform === "string" ? undefined : layout.transform;

          return (
            <div
              className="viewer-page-slot"
              data-page-number={page}
              key={page}
              style={{ width: layout.width, height: layout.height }}
            >
              {pagesToRender.has(page) ? (
                <>
                  <Page
                    className="viewer-page"
                    pageNumber={page}
                    renderAnnotationLayer={false}
                    renderTextLayer={false}
                  />
                  <CitationOverlay
                    pageNumber={page}
                    pageWidth={layout.width}
                    pageHeight={layout.height}
                    transform={transform}
                    citationInteractionsEnabled={
                      sourceInteractionsEnabled && transform !== undefined &&
                      viewerState.pageGeometry[page - 1] !== undefined
                    }
                  />
                </>
              ) : (
                <div className="viewer-page-placeholder" aria-hidden="true" />
              )}
              {typeof layout.transform === "string" &&
                !countMismatch &&
                pagesToRender.has(page) && (
                  <div className="viewer-page-status" role="status">
                    Citation positioning unavailable: {layout.transform}
                  </div>
                )}
            </div>
          );
        })}
      </Document>
    </div>
  );
}

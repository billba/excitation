import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { Document, Page } from "react-pdf";
import { Point } from "./di";
import { useDocFromId, useAppState } from "./State";
import { useAsyncHelper } from "./Hooks";
import { LoadedState, ApplicationMode } from "./Types";
import { getDocumentId, getPageNumber, isResizeMode } from "./StateUtils";
import { CitationOverlay } from "./CitationOverlay";
import { multiple } from "./HighlightSvg";

// this type is defined deep in react-pdf and I can't figure out how to import it
// so here I just define the parts I need
interface PageCallback {
  height: number;
  width: number;
}

const currentPoint = (e: { clientX: number; clientY: number }, elem: HTMLDivElement) => {
  const rect = elem.getBoundingClientRect();

  return {
    x: (e.clientX - rect.left) / multiple,
    y: (e.clientY - rect.top) / multiple,
  } as Point;
}

export function Viewer() {
  const [state, dispatch] = useAppState();
  const { ux } = state as LoadedState;
  const documentId = getDocumentId(ux);
  const pageNumber = getPageNumber(ux);
  const docFromId = useDocFromId();
  const viewerRef = useRef<HTMLDivElement>(null);
  const [mouseDown, setMouseDown] = useState<Point>();

  const mode = ux.mode;
  const isPendingCitation = mode === ApplicationMode.PendingCitation;
  const { isAsyncing } = useAsyncHelper();
  const viewerElem = viewerRef.current;
  const isReady = viewerElem !== null && documentId !== undefined;

  const handleMouseDown = useCallback((e: MouseEvent) => {
    if (!isReady || ((isPendingCitation || isResizeMode(ux)) && isAsyncing)) return;
    const point = currentPoint(e, viewerElem);
    if (isResizeMode(ux)) {
      if ([...ux.originalBounds, ...ux.currentBounds].some(({ pageNumber, polygon }) =>
        pageNumber === ux.pageNumber && point.x >= polygon[0] && point.x <= polygon[4] &&
        point.y >= polygon[1] && point.y <= polygon[5])) return;
      dispatch({ type: "cancelResize" });
      dispatch({ type: "selectCitation" });
    } else if (mode === ApplicationMode.ViewingCitation) {
      dispatch({ type: "selectCitation" });
    }
    setMouseDown(point);
  }, [isReady, viewerElem, mode, ux, isPendingCitation, isAsyncing, dispatch]);

  useEffect(() => {
    if ((mode !== ApplicationMode.ResizingCitation && mode !== ApplicationMode.SelectingNewCitation) || isAsyncing || typeof window === "undefined") return;
    const move = (event: globalThis.MouseEvent) => {
      if (mode === ApplicationMode.ResizingCitation && viewerRef.current) dispatch({
        type: "updateResizeDrag",
        currentPointerPosition: currentPoint(event, viewerRef.current),
      });
    };
    const stop = (event: globalThis.Event) => {
      // Selection releases inside the viewer are handled by handleMouseUp.
      if (mode === ApplicationMode.SelectingNewCitation && event.type === "mouseup" &&
        event.target instanceof Node && viewerRef.current?.contains(event.target)) return;
      setMouseDown(undefined);
      dispatch(mode === ApplicationMode.ResizingCitation
        ? { type: "stopResizeDrag" }
        : { type: "endSelection" });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop, { once: true });
    window.addEventListener("blur", stop, { once: true });
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      window.removeEventListener("blur", stop);
    };
  }, [mode, isAsyncing, dispatch]);

  const handleMouseUp = useCallback(() => {
    if (mode === ApplicationMode.SelectingNewCitation) {
      dispatch({ type: "endSelection" });
    } else {
      setMouseDown(undefined);
    }
  }, [mode, dispatch]);

  const tolerance = 0.1;

  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isReady || (isPendingCitation && isAsyncing)) return;

    const point = currentPoint(e, viewerElem);

    if ((mode === ApplicationMode.ViewingDocument || isPendingCitation) && mouseDown && (Math.abs(mouseDown.x - point.x) > tolerance || Math.abs(mouseDown.y - point.y) > tolerance)) {
      setMouseDown(undefined);
      dispatch({ type: "setSelectionStart", start: mouseDown, end: point });
    } else if (mode === ApplicationMode.SelectingNewCitation) {
      dispatch({ type: "setSelectionEnd", end: point, });
    }
  }, [isReady, viewerElem, mode, isPendingCitation, isAsyncing, mouseDown, dispatch]);

  const onDocumentLoadSuccess = useCallback(() => { }, []);

  const updateViewerSize = useCallback(
    ({ height, width }: PageCallback) => {
      dispatch({
        type: "setViewerSize",
        width,
        height,
      });
    },
    [dispatch]
  );

  if (documentId !== undefined)
    console.log("pdf", docFromId[documentId].pdfUrl);

  return (
    <div ref={viewerRef} id="viewer-viewport" className="unselectable showtextselection"
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseMove={handleMouseMove}
    >
      {documentId == undefined ? (
        <div>
          <p>You can select a document in the sidebar.</p>
        </div>
      ) : pageNumber == undefined ? (
        <div>
          <p>
            The selected citation could not be found on the document. You may
            explore this document using the page navigation above.
          </p>
        </div>
      ) : (
        <>
          <Document
            file={docFromId[documentId].pdfUrl}
            onLoadSuccess={onDocumentLoadSuccess}
          >
            <Page
              pageNumber={pageNumber}
              onRenderSuccess={updateViewerSize}
              className="viewer-page"
              renderAnnotationLayer={false}
              renderTextLayer={false}
            />
          </Document>
          <CitationOverlay />
        </>
      )}
    </div>
  );
}

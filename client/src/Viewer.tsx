import { useCallback, useEffect, useRef, useState, MouseEvent } from "react";
import { Document, Page } from "react-pdf";
import polygonClipping from "polygon-clipping";
import { Point } from "./di";

import {
  CheckmarkCircleFilled,
  CheckmarkCircleRegular,
  DismissCircleFilled,
  DismissCircleRegular,
  MoreCircleRegular,
  MoreCircleFilled,
  CircleFilled,
  SubtractCircleFilled,
  SubtractCircleRegular,
} from "@fluentui/react-icons";

import { RevertCircleRegular, RevertCircleFilled } from "./RevertCircle";
import { useDocFromId, useAppState, useAppStateValue } from "./State";
import { useDispatchHandler } from "./Hooks";
import { useAsyncHelper } from "./Hooks";
import { HoverableIcon } from "./Hooks.tsx";
import { LoadedState, Review, ApplicationMode, ResizeHandle } from "./Types";
import { getDocumentId, getPageNumber, getCitation, canResizeCitation, isResizeMode } from "./StateUtils";

const colors = ["#00acdc", "#00ac00", "#f07070"];
const multiple = 72;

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
    if (mode !== ApplicationMode.ResizingCitation || isAsyncing || typeof window === "undefined") return;
    const move = (event: globalThis.MouseEvent) => {
      if (viewerRef.current) dispatch({
        type: "updateResizeDrag",
        currentPointerPosition: currentPoint(event, viewerRef.current),
      });
    };
    const stop = () => dispatch({ type: "stopResizeDrag" });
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
          {mode === ApplicationMode.ViewingCitation && <ViewerCitations />}
          {mode === ApplicationMode.SelectingNewCitation && <AddSelection />}
          {mode === ApplicationMode.PendingCitation && <PendingCitation />}
          {isResizeMode(ux) && <ResizeCitation />}
                  </>
      )}
    </div>
  );
}

interface HighlightSvgProps {
  polygons: number[][];
  width: number;
  height: number;
  color: string;
  className?: string;
}

const HighlightSvg = ({ polygons, width, height, color, className }: HighlightSvgProps) => {

  className = className || "highlight-svg";

  const rectsForUnion: [number, number][][][] = polygons.map((poly) => {
    const x1 = poly[0];
    const y1 = poly[1];
    const x2 = poly[4];
    const y2 = poly[5];
    return [
      [
        [x1, y1],
        [x2, y1],
        [x2, y2],
        [x1, y2],
      ],
    ];
  });
  const unioned = polygonClipping.union(rectsForUnion);
  const ringToPath = (ring: number[][]) => {
    return (
      ring
        .map(
          (coords, i) =>
            `${i === 0 ? "M" : "L"} ${coords[0] * multiple},${coords[1] * multiple
            }`
        )
        .join(" ") + " Z"
    );
  };
  const allPaths: string[] = [];
  unioned.forEach((polygon) => {
    polygon.forEach((ring) => {
      allPaths.push(ringToPath(ring));
    });
  });

  return (
    <svg
      className={className}
      style={{
        width,
        height,
      }}
    // data-citation-index={citationIndex}
    >
      <g className="citation-group">
        {/* First render all the fill areas that capture hover events */}
        {allPaths.map((d, i) => (
          <path
            key={`area-${i}`}
            d={d}
            fill={color}
            fillOpacity={0.01}
            stroke="none"
            className="citation-area-highlight"
          />
        ))}
        {/* Then render all the visible outlines */}
        {allPaths.map((d, i) => (
          <path
            key={`outline-${i}`}
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={2}
            className="citation-path-highlight"
            pointerEvents="none"
          />
        ))}
      </g>
    </svg>
  );

}

const AddSelection = () => {
  const { ux, viewer } = useAppStateValue() as LoadedState;

  if (ux.mode !== ApplicationMode.SelectingNewCitation) return null;

  const { pageNumber, bounds } = ux;

  let highlightSvg: JSX.Element;

  if (bounds === undefined || bounds.length === 0) {
    highlightSvg = (<></>);
  } else {
    const polygons = bounds
      .filter((bounds) => bounds.pageNumber === pageNumber)
      .map(({ polygon }) => polygon);

    highlightSvg = <HighlightSvg polygons={polygons} width={viewer.width} height={viewer.height} color={colors[Review.Unreviewed]} className={"select-highlight-svg"} />;
  }

  return (
    <div
      className="viewer-citations"
      style={{
        ...viewer,
        zIndex: 1000,
      }}
    >
      {highlightSvg}
    </div>
  )
}

const floaterHeight = 32;
const handleWidth = 6;
const strokeWidth = 2;

const PendingCitation = () => {
  const { ux, viewer } = useAppStateValue() as LoadedState;
  const { dispatchUnlessAsyncing } = useDispatchHandler();
  if (ux.mode !== ApplicationMode.PendingCitation) return null;

  const polygons = ux.bounds
    .filter(bound => bound.pageNumber === ux.pageNumber)
    .map(bound => bound.polygon);
  if (!polygons.length) return null;

  const start = polygons[0];
  const end = polygons[polygons.length - 1];
  const highlightWidth = (start[4] - start[0]) * multiple;
  const floaterWidth = Math.max(160, highlightWidth);
  return (
    <div className="viewer-citations" style={{ ...viewer, zIndex: 1000 }}>
      <HighlightSvg polygons={polygons} width={viewer.width} height={viewer.height}
        color={colors[Review.Unreviewed]} className="highlight-svg select-highlight-svg" />
      <span id="pending-citation-highlight" aria-hidden="true" style={{
        position: "absolute", left: start[0] * multiple, top: start[1] * multiple,
      }} />
      <div id="floater" className="review" style={{
        left: start[0] * multiple + highlightWidth / 2 - floaterWidth / 2,
        top: start[1] * multiple - floaterHeight,
        width: floaterWidth, height: floaterHeight, color: colors[Review.Unreviewed],
      }}>
        <div /><div />
        <HoverableIcon DefaultIcon={CheckmarkCircleRegular} HoverIcon={CheckmarkCircleFilled}
          MaskIcon={CircleFilled} classes="approved off citation-control"
          onClick={dispatchUnlessAsyncing({ type: "confirmSelection" })} />
        <HoverableIcon DefaultIcon={SubtractCircleRegular} HoverIcon={SubtractCircleFilled}
          MaskIcon={CircleFilled} classes="rejected off citation-control"
          onClick={dispatchUnlessAsyncing({ type: "deleteCitation" })} />
        <div /><div />
      </div>
      <div className="resize-handle" id="start-resize" style={{
        left: start[0] * multiple, top: start[1] * multiple - strokeWidth,
      }} />
      <div className="resize-handle" id="end-resize" style={{
        left: end[4] * multiple, top: end[5] * multiple - handleWidth - strokeWidth,
      }} />
    </div>
  );
};

const ViewerCitations = () => {
  const { dispatchUnlessAsyncing } = useDispatchHandler();
  const state = useAppStateValue() as LoadedState;
  const { ux, viewer } = state;

  // In ViewingCitation mode, these properties are directly on the ux object
  if (ux.mode !== ApplicationMode.ViewingCitation) return null;

  // We only access these properties after confirming we're in ViewingCitation mode
  const { citationHighlights, pageNumber } = ux;

  const citation = getCitation(state)!;
  const { review, citationId } = citation;
  const color = colors[review || 0];

  // Get the highlight for current page - use strict equality for comparing page numbers
  const highlightForCurrentPage = citationHighlights.find(
    (citationHighlight) => citationHighlight.pageNumber === pageNumber
  );

  // Get the polygons for highlighting
  const polygons = highlightForCurrentPage?.polygons;

  if (!polygons || polygons.length === 0) return;
  
  // Prepare SVG highlighting and floater positioning
  
  const startPolygon = polygons[0];
  const endPolygon = polygons[polygons.length - 1];

  // for now we'll center the floater on top of the top polygon
  const highlightWidth = (startPolygon[4] - startPolygon[0]) * multiple;
  const highlightMiddle = startPolygon[0] * multiple + highlightWidth / 2;
  const floaterWidth = Math.max(160, highlightWidth);

  const floaterStyle = {
    left: highlightMiddle - floaterWidth / 2,
    top: startPolygon[1] * multiple - floaterHeight,
    width: floaterWidth,
    height: floaterHeight,
    color
  }

  const startResizeStyle = {
    left: startPolygon[0] * multiple,
    top: startPolygon[1] * multiple - strokeWidth,
  };

  const endResizeStyle = {
    left: endPolygon[4] * multiple,
    top: endPolygon[5] * multiple - handleWidth - strokeWidth,
  };


  const reviewCitation = (review: Review) =>
    dispatchUnlessAsyncing({
      type: "reviewCitation",
      review,
      citationId,
    });

  const Approved = () => (
    <HoverableIcon
      DefaultIcon={CheckmarkCircleFilled}
      HoverIcon={CheckmarkCircleRegular}
      MaskIcon={CircleFilled}
      key="approved"
      classes="approved on"
      onClick={reviewCitation(Review.Unreviewed)}
    />
  );

  const Rejected = () => (
    <HoverableIcon
      DefaultIcon={DismissCircleFilled}
      HoverIcon={DismissCircleRegular}
      MaskIcon={CircleFilled}
      key="rejected"
      classes="rejected on"
      onClick={reviewCitation(Review.Unreviewed)}
    />
  );

  const Approve = () => (
    <HoverableIcon
      DefaultIcon={CheckmarkCircleRegular}
      HoverIcon={CheckmarkCircleFilled}
      MaskIcon={CircleFilled}
      key="approve"
      classes="approved off citation-control"
      onClick={reviewCitation(Review.Approved)}
    />
  );

  const Reject = () => (
    <HoverableIcon
      DefaultIcon={DismissCircleRegular}
      HoverIcon={DismissCircleFilled}
      MaskIcon={CircleFilled}
      key="reject"
      classes="rejected off citation-control"
      onClick={reviewCitation(Review.Rejected)}
    />
  );

  // Define navigation controls
  const pageNumbers = citationHighlights.map(({ pageNumber }) => pageNumber);
  const citationPrev = pageNumbers.includes(pageNumber - 1);
  const citationNext = pageNumbers.includes(pageNumber + 1);

  const Prev = () => (
    <HoverableIcon
      DefaultIcon={MoreCircleRegular}
      HoverIcon={MoreCircleFilled}
      MaskIcon={CircleFilled}
      key="prev"
      classes="prev"
      onClick={dispatchUnlessAsyncing({ type: "prevPage" })}
    />
  );

  const Next = () => (
    <HoverableIcon
      DefaultIcon={MoreCircleRegular}
      HoverIcon={MoreCircleFilled}
      MaskIcon={CircleFilled}
      key="next"
      classes="next"
      onClick={dispatchUnlessAsyncing({ type: "nextPage" })}
    />
  );

  return (
    <div
      className="viewer-citations saved-citation"
      style={{
        ...viewer,
        zIndex: 1000,
      }}
    >
      <HighlightSvg
        polygons={polygons}
        width={viewer.width}
        height={viewer.height}
        color={color}
        className="highlight-svg"
      />
      <div
        id="floater"
        className={review === Review.Unreviewed ? "review" : "reviewed"}
        style={floaterStyle}
      >
        <div />
        {citationPrev ? <Prev /> : <div />}
        {review === Review.Unreviewed ? (
          <>
            <Approve /> <Reject />
          </>
        ) : review === Review.Approved ? (
          <Approved />
        ) : (
          <Rejected />
        )}
        {citationNext ? <Next /> : <div />}
        <div />
      </div>
      {canResizeCitation(citation) && (<>
        <div className="resize-handle" id="start-resize" style={startResizeStyle}
          aria-label="Resize citation start" onMouseDown={dispatchUnlessAsyncing({ type: "selectResizeHandle", handle: ResizeHandle.Start })} />
        <div className="resize-handle" id="end-resize" style={endResizeStyle}
          aria-label="Resize citation end" onMouseDown={dispatchUnlessAsyncing({ type: "selectResizeHandle", handle: ResizeHandle.End })} />
      </>)}
    </div>
  );
};

const ResizeCitation = () => {
  const { ux, viewer } = useAppStateValue() as LoadedState;
  const { dispatchUnlessAsyncing } = useDispatchHandler();
  const { isAsyncing } = useAsyncHelper();
  if (!isResizeMode(ux)) return null;
  const polygons = ux.currentBounds.filter(bound => bound.pageNumber === ux.pageNumber).map(bound => bound.polygon);
  const originals = ux.originalBounds.filter(bound => bound.pageNumber === ux.pageNumber).map(bound => bound.polygon);
  const start = polygons[0];
  const end = polygons[polygons.length - 1];
  const color = colors[Review.Unreviewed];
  return (
    <div className={`viewer-citations resize-draft${ux.mode === ApplicationMode.ResizingCitation ? " resize-dragging" : ""}`}
      style={{ ...viewer, zIndex: 1000 }}>
      <HighlightSvg polygons={originals} width={viewer.width} height={viewer.height}
        color={color} className="highlight-svg resize-original-svg" />
      <HighlightSvg polygons={polygons} width={viewer.width} height={viewer.height}
        color={color} className="highlight-svg resize-proposed-svg" />
      {ux.mode === ApplicationMode.ResizePending && (
        <div id="floater" className="review" onMouseDown={event => event.stopPropagation()} style={{
          left: start[0] * multiple, top: start[1] * multiple - floaterHeight,
          width: 160, height: floaterHeight, color,
        }}>
          <div /><div />
          <button type="button" className="resize-control" aria-label="Approve resize" disabled={isAsyncing}
            onClick={dispatchUnlessAsyncing({ type: "completeResize" })}>
            <HoverableIcon DefaultIcon={CheckmarkCircleRegular} HoverIcon={CheckmarkCircleFilled}
              MaskIcon={CircleFilled} classes="approved off citation-control" onClick={undefined} />
          </button>
          <button type="button" className="resize-control revert-resize" aria-label="Revert resize" disabled={isAsyncing}
            onClick={dispatchUnlessAsyncing({ type: "cancelResize" })}>
            <HoverableIcon DefaultIcon={RevertCircleRegular} HoverIcon={RevertCircleFilled}
              MaskIcon={CircleFilled} classes="citation-control" onClick={undefined} />
          </button>
          <div /><div />
        </div>
      )}
      <div className="resize-handle" id="start-resize" aria-label="Resize citation start" style={{
        left: start[0] * multiple, top: start[1] * multiple - strokeWidth,
      }} onMouseDown={dispatchUnlessAsyncing({ type: "selectResizeHandle", handle: ResizeHandle.Start })} />
      <div className="resize-handle" id="end-resize" aria-label="Resize citation end" style={{
        left: end[4] * multiple, top: end[5] * multiple - handleWidth - strokeWidth,
      }} onMouseDown={dispatchUnlessAsyncing({ type: "selectResizeHandle", handle: ResizeHandle.End })} />
    </div>
  );
};

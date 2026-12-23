import type { MouseEvent, MouseEventHandler } from "react";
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
import { useAsyncHelper, useDispatchHandler } from "./Hooks";
import { IconButton } from "./IconButton";
import { useAppStateValue } from "./State";
import { LoadedState, Review, ApplicationMode, ResizeHandle } from "./Types";
import { canResizeCitation, getCitation, isResizeMode } from "./StateUtils";
import { HighlightSvg, multiple } from "./HighlightSvg";
import { isCitationModified } from "./state/citations";

interface CitationActionProps {
  ariaLabel?: string;
  onClick: MouseEventHandler<HTMLButtonElement> | undefined;
  disabled: boolean;
}

interface CitationResizeHandlesProps {
  polygons: number[][];
  onSelectHandle: (handle: ResizeHandle) => ((event: MouseEvent) => void) | undefined;
}

const citationResizeHandles = ({ polygons, onSelectHandle }: CitationResizeHandlesProps) => {
  const start = polygons[0];
  const end = polygons[polygons.length - 1];
  return <>
    <div className="resize-handle" id="start-resize" aria-label="Resize citation start" style={{
      left: start[0] * multiple, top: start[1] * multiple,
    }} onMouseDown={onSelectHandle(ResizeHandle.Start)} />
    <div className="resize-handle" id="end-resize" aria-label="Resize citation end" style={{
      left: end[4] * multiple, top: end[5] * multiple,
    }} onMouseDown={onSelectHandle(ResizeHandle.End)} />
  </>;
};

const Approved = ({
  ariaLabel = "Mark citation unreviewed",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button unreview-citation"
    iconClassName="approved on unreview-citation"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={CheckmarkCircleFilled}
    HoverIcon={CheckmarkCircleRegular}
    MaskIcon={CircleFilled}
  />
);

const Rejected = ({
  ariaLabel = "Mark citation unreviewed",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button unreview-citation"
    iconClassName="rejected on unreview-citation"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={DismissCircleFilled}
    HoverIcon={DismissCircleRegular}
    MaskIcon={CircleFilled}
  />
);

const Approve = ({
  ariaLabel = "Approve citation",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button accept-citation"
    iconClassName="approved off citation-control"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={CheckmarkCircleRegular}
    HoverIcon={CheckmarkCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const Reject = ({
  ariaLabel = "Reject citation",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button reject-citation"
    iconClassName="rejected off citation-control"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={DismissCircleRegular}
    HoverIcon={DismissCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const Delete = ({
  ariaLabel = "Delete citation",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button delete-citation"
    iconClassName="rejected off citation-control"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={SubtractCircleRegular}
    HoverIcon={SubtractCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const Prev = ({
  ariaLabel = "Previous citation page",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button prev"
    iconClassName="prev"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={MoreCircleRegular}
    HoverIcon={MoreCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const Next = ({
  ariaLabel = "Next citation page",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button next"
    iconClassName="next"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={MoreCircleRegular}
    HoverIcon={MoreCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const ApproveResize = ({
  ariaLabel = "Approve resize",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button resize-control accept-citation"
    iconClassName="approved off citation-control"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={CheckmarkCircleRegular}
    HoverIcon={CheckmarkCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const RevertResize = ({
  ariaLabel = "Revert resize",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button resize-control revert-resize"
    iconClassName="citation-control"
    disabled={disabled}
    onClick={onClick}
    DefaultIcon={RevertCircleRegular}
    HoverIcon={RevertCircleFilled}
    MaskIcon={CircleFilled}
  />
);

export const CitationOverlay = () => {
  const { dispatchUnlessAsyncing } = useDispatchHandler();
  const { isAsyncing } = useAsyncHelper();
  const state = useAppStateValue() as LoadedState;
  const { ux, viewer } = state;

  if (ux.mode !== ApplicationMode.ViewingCitation &&
    ux.mode !== ApplicationMode.PendingCitation &&
    ux.mode !== ApplicationMode.SelectingNewCitation && !isResizeMode(ux)) return null;

  const { pageNumber } = ux;
  const isSelecting = ux.mode === ApplicationMode.SelectingNewCitation;
  const isPending = ux.mode === ApplicationMode.PendingCitation;
  const isResizing = isResizeMode(ux);
  const citation = ux.mode === ApplicationMode.ViewingCitation || isResizing ? getCitation(state) : undefined;
  if ((ux.mode === ApplicationMode.ViewingCitation || isResizing) && !citation) {
    throw new Error(`Selected citation ${ux.citationId} not found`);
  }
  const review = citation?.review ?? Review.Unreviewed;
  const citationHighlights = ux.mode === ApplicationMode.ViewingCitation ? ux.citationHighlights : [];
  const bounds = isResizing ? ux.currentBounds : isPending || isSelecting ? ux.bounds : undefined;
  const polygons = bounds
    ? bounds.filter(bound => bound.pageNumber === pageNumber).map(bound => bound.polygon)
    : citationHighlights.find(highlight => highlight.pageNumber === pageNumber)?.polygons ?? [];
  const originals = isResizing && citation?.baseline
    ? citation.baseline.bounds.filter(bound => bound.pageNumber === pageNumber).map(bound => bound.polygon)
    : [];

  if (polygons.length === 0) return null;

  // Prepare SVG highlighting and floater positioning

  const startPolygon = polygons[0];
  // for now we'll center the floater on top of the top polygon
  const highlightWidth = (startPolygon[4] - startPolygon[0]) * multiple;
  const floaterStyle = {
    left: startPolygon[0] * multiple + highlightWidth / 2,
    top: startPolygon[1] * multiple,
    width: highlightWidth,
  }

  const reviewCitation = (review: Review) => citation &&
    dispatchUnlessAsyncing({
      type: "reviewCitation",
      review,
      citationId: citation.citationId,
    });

  const approveClick = isPending
    ? dispatchUnlessAsyncing({ type: "confirmSelection" })
    : reviewCitation(Review.Approved);

  // Define navigation controls
  const pageNumbers = citationHighlights.map(({ pageNumber }) => pageNumber);
  const citationPrev = pageNumbers.includes(pageNumber - 1);
  const citationNext = pageNumbers.includes(pageNumber + 1);

  return (
    <div
      data-review={Review[review].toLowerCase()}
      className={["viewer-citations", isResizing && "resize-draft", ux.mode === ApplicationMode.ResizingCitation && "resize-dragging"]
        .filter(Boolean).join(" ")}
      style={viewer}
    >
      {isResizing && originals.length > 0 && (
        <HighlightSvg
          polygons={originals}
          className="highlight-svg resize-original-svg"
        />
      )}
      <HighlightSvg
        polygons={polygons}
        className={isResizing ? "highlight-svg resize-proposed-svg" : "highlight-svg"}
      />
      {isPending && (
        <span id="pending-citation-highlight" aria-hidden="true" style={{
          left: startPolygon[0] * multiple, top: startPolygon[1] * multiple,
        }} />
      )}
      {!isSelecting && !isResizing && (
        <div
          id="floater"
          className={review === Review.Unreviewed ? "review" : "reviewed"}
          onMouseDown={event => event.stopPropagation()}
          style={floaterStyle}
        >
          <div />
          {citationPrev ? <Prev onClick={dispatchUnlessAsyncing({ type: "prevPage" })} disabled={isAsyncing} /> : <div />}
          {review === Review.Unreviewed ? (
            <>
              <Approve
                ariaLabel={isPending ? "Confirm citation" : "Approve citation"}
                onClick={approveClick}
                disabled={isAsyncing}
              />
              {isPending || citation?.userAdded ? (
                <Delete onClick={dispatchUnlessAsyncing({ type: "deleteCitation" })} disabled={isAsyncing} />
              ) : citation && isCitationModified(citation) ? (
                <RevertResize onClick={dispatchUnlessAsyncing({ type: "revertSavedResize" })} disabled={isAsyncing} />
              ) : (
                <Reject onClick={reviewCitation(Review.Rejected)} disabled={isAsyncing} />
              )}
            </>
          ) : review === Review.Approved ? (
            <Approved onClick={reviewCitation(Review.Unreviewed)} disabled={isAsyncing} />
          ) : (
            <Rejected onClick={reviewCitation(Review.Unreviewed)} disabled={isAsyncing} />
          )}
          {citationNext ? <Next onClick={dispatchUnlessAsyncing({ type: "nextPage" })} disabled={isAsyncing} /> : <div />}
          <div />
        </div>
      )}
      {ux.mode === ApplicationMode.ResizePending && (
        <div id="floater" className="review resize-pending" onMouseDown={event => event.stopPropagation()} style={{
          left: startPolygon[0] * multiple, top: startPolygon[1] * multiple,
        }}>
          <div /><div />
          <ApproveResize
            onClick={dispatchUnlessAsyncing({ type: "completeResize" })}
            disabled={isAsyncing}
          />
          {citation?.userAdded ? (
            <Delete onClick={dispatchUnlessAsyncing({ type: "deleteCitation" })} disabled={isAsyncing} />
          ) : (
            <RevertResize onClick={dispatchUnlessAsyncing({ type: "revertSavedResize" })} disabled={isAsyncing} />
          )}
          <div /><div />
        </div>
      )}
      {(isPending || isResizing || canResizeCitation(citation)) && citationResizeHandles({
        polygons,
        onSelectHandle: handle => dispatchUnlessAsyncing({ type: "selectResizeHandle", handle }),
      })}
    </div>
  );
};

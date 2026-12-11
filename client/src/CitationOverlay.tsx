import type { MouseEvent, ReactNode } from "react";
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
import { HoverableIcon } from "./Hooks.tsx";
import { useAppStateValue } from "./State";
import { LoadedState, Review, ApplicationMode, ResizeHandle } from "./Types";
import { canResizeCitation, getCitation, isResizeMode } from "./StateUtils";
import { HighlightSvg, multiple } from "./HighlightSvg";

interface CitationActionProps {
  onClick: ((event: MouseEvent) => void) | undefined;
  disabled: boolean;
}

interface CitationIconButtonProps extends CitationActionProps {
  ariaLabel: string;
  classes: string;
  children: ReactNode;
}

const CitationIconButton = ({
  ariaLabel,
  classes,
  disabled,
  onClick,
  children,
}: CitationIconButtonProps) => (
  <button
    type="button"
    className={`citation-icon-button ${classes}`}
    aria-label={ariaLabel}
    disabled={disabled}
    onMouseDown={event => event.stopPropagation()}
    onClick={onClick}
  >
    {children}
  </button>
);

interface ApproveIconProps {
  classes: string;
}

const ApproveIcon = ({ classes }: ApproveIconProps) => (
  <HoverableIcon
    DefaultIcon={CheckmarkCircleRegular}
    HoverIcon={CheckmarkCircleFilled}
    MaskIcon={CircleFilled}
    classes={classes}
    onClick={undefined}
  />
);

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

const Approved = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Mark citation unreviewed" classes="unreview-citation" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={CheckmarkCircleFilled}
      HoverIcon={CheckmarkCircleRegular}
      MaskIcon={CircleFilled}
      classes="approved on unreview-citation"
      onClick={undefined}
    />
  </CitationIconButton>
);

const Rejected = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Mark citation unreviewed" classes="unreview-citation" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={DismissCircleFilled}
      HoverIcon={DismissCircleRegular}
      MaskIcon={CircleFilled}
      classes="rejected on unreview-citation"
      onClick={undefined}
    />
  </CitationIconButton>
);

interface ApproveProps extends CitationActionProps {
  ariaLabel: string;
}

const Approve = ({ ariaLabel, onClick, disabled }: ApproveProps) => (
  <CitationIconButton ariaLabel={ariaLabel} classes="accept-citation" disabled={disabled} onClick={onClick}>
    <ApproveIcon classes="approved off citation-control" />
  </CitationIconButton>
);

const Reject = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Reject citation" classes="reject-citation" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={DismissCircleRegular}
      HoverIcon={DismissCircleFilled}
      MaskIcon={CircleFilled}
      classes="rejected off citation-control"
      onClick={undefined}
    />
  </CitationIconButton>
);

const Delete = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Delete citation" classes="delete-citation" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={SubtractCircleRegular}
      HoverIcon={SubtractCircleFilled}
      MaskIcon={CircleFilled}
      classes="rejected off citation-control"
      onClick={undefined}
    />
  </CitationIconButton>
);

const Prev = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Previous citation page" classes="prev" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={MoreCircleRegular}
      HoverIcon={MoreCircleFilled}
      MaskIcon={CircleFilled}
      classes="prev"
      onClick={undefined}
    />
  </CitationIconButton>
);

const Next = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Next citation page" classes="next" disabled={disabled} onClick={onClick}>
    <HoverableIcon
      DefaultIcon={MoreCircleRegular}
      HoverIcon={MoreCircleFilled}
      MaskIcon={CircleFilled}
      classes="next"
      onClick={undefined}
    />
  </CitationIconButton>
);

const RevertResizeIcon = () => (
  <HoverableIcon
    DefaultIcon={RevertCircleRegular}
    HoverIcon={RevertCircleFilled}
    MaskIcon={CircleFilled}
    classes="citation-control"
    onClick={undefined}
  />
);

const ApproveResize = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Approve resize" classes="resize-control accept-citation" disabled={disabled} onClick={onClick}>
    <ApproveIcon classes="approved off citation-control" />
  </CitationIconButton>
);

const RevertResize = ({ onClick, disabled }: CitationActionProps) => (
  <CitationIconButton ariaLabel="Revert resize" classes="resize-control revert-resize" disabled={disabled} onClick={onClick}>
    <RevertResizeIcon />
  </CitationIconButton>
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
  const citation = ux.mode === ApplicationMode.ViewingCitation ? getCitation(state) : undefined;
  if (ux.mode === ApplicationMode.ViewingCitation && !citation) {
    throw new Error(`Selected citation ${ux.citationId} not found`);
  }
  const review = citation?.review ?? Review.Unreviewed;
  const citationHighlights = ux.mode === ApplicationMode.ViewingCitation ? ux.citationHighlights : [];
  const bounds = isResizing ? ux.currentBounds : isPending || isSelecting ? ux.bounds : undefined;
  const polygons = bounds
    ? bounds.filter(bound => bound.pageNumber === pageNumber).map(bound => bound.polygon)
    : citationHighlights.find(highlight => highlight.pageNumber === pageNumber)?.polygons ?? [];
  const originals = isResizing
    ? ux.originalBounds.filter(bound => bound.pageNumber === pageNumber).map(bound => bound.polygon)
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
      {isResizing && (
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
          <RevertResize
            onClick={dispatchUnlessAsyncing({ type: "cancelResize" })}
            disabled={isAsyncing}
          />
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

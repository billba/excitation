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
import { useAppStateValue, useDispatchAppState } from "./State";
import { LoadedState, Review, ApplicationMode, ResizeHandle } from "./Types";
import type { CitationTransform } from "./viewerGeometry";
import { isValidCitationPolygon, validCitationPolygonsForPage } from "./viewerGeometry";
import { canResizeCitation, getCitation, hasCitationContext, hasDocumentContext, isResizeMode } from "./StateUtils";
import { HighlightSvg } from "./HighlightSvg";
import { citationHighlightsFor, isCitationModified } from "./state/citations";

interface CitationActionProps {
  ariaLabel?: string;
  onClick: MouseEventHandler<HTMLButtonElement> | undefined;
  disabled: boolean;
}

interface CitationResizeHandlesProps {
  polygons: number[][];
  scaleX: number;
  scaleY: number;
  onSelectHandle: (handle: ResizeHandle) => ((event: MouseEvent) => void) | undefined;
  showStart: boolean;
  showEnd: boolean;
}

const citationResizeHandles = ({
  polygons,
  scaleX,
  scaleY,
  onSelectHandle,
  showStart,
  showEnd,
}: CitationResizeHandlesProps) => {
  const start = polygons[0];
  const end = polygons[polygons.length - 1];
  return <>
    {showStart && <div className="resize-handle" id="start-resize" aria-label="Resize citation start" style={{
      left: start[0] * scaleX, top: start[1] * scaleY,
    }} onMouseDown={onSelectHandle(ResizeHandle.Start)} />}
    {showEnd && <div className="resize-handle" id="end-resize" aria-label="Resize citation end" style={{
      left: end[4] * scaleX, top: end[5] * scaleY,
    }} onMouseDown={onSelectHandle(ResizeHandle.End)} />}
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
  ariaLabel = "Previous passage",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button prev"
    iconClassName="prev"
    disabled={disabled}
    tabIndex={-1}
    onClick={onClick}
    DefaultIcon={MoreCircleRegular}
    HoverIcon={MoreCircleFilled}
    MaskIcon={CircleFilled}
  />
);

const Next = ({
  ariaLabel = "Next passage",
  onClick,
  disabled,
}: CitationActionProps) => (
  <IconButton
    ariaLabel={ariaLabel}
    className="citation-icon-button next"
    iconClassName="next"
    disabled={disabled}
    tabIndex={-1}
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

interface CitationOverlayProps {
  pageNumber: number;
  pageWidth: number;
  pageHeight: number;
  transform?: CitationTransform;
  citationInteractionsEnabled: boolean;
}

export const CitationOverlay = ({
  pageNumber,
  pageWidth,
  pageHeight,
  transform,
  citationInteractionsEnabled,
}: CitationOverlayProps) => {
  const { dispatchUnlessAsyncing } = useDispatchHandler();
  const dispatch = useDispatchAppState();
  const { isAsyncing } = useAsyncHelper();
  const state = useAppStateValue() as LoadedState;
  const { ux, viewer } = state;
  const documentId = hasDocumentContext(ux) ? ux.documentId : viewer.documentId;

  if (
    !citationInteractionsEnabled ||
    !transform ||
    documentId === undefined ||
    pageNumber < 1 ||
    !Number.isFinite(pageWidth) ||
    !Number.isFinite(pageHeight)
  ) {
    return null;
  }

  const isSelecting = ux.mode === ApplicationMode.SelectingNewCitation;
  const isPending = ux.mode === ApplicationMode.PendingCitation;
  const isResizing = isResizeMode(ux);
  const selectedCitationId = hasCitationContext(ux) ? ux.citationId : undefined;
  const currentPassagePage = hasCitationContext(ux) ? ux.currentPassagePage : undefined;
  const citation = selectedCitationId ? getCitation(state, selectedCitationId) : undefined;
  if (selectedCitationId && !citation) {
    throw new Error(`Selected citation ${selectedCitationId} not found`);
  }

  // While the pointer is over another citation, show what clicking it would look like.
  const previewId = !isAsyncing && !isSelecting &&
    ux.mode !== ApplicationMode.ResizingCitation &&
    (
      viewer.previewCitationId !== selectedCitationId ||
      viewer.previewPassagePage !== undefined
    ) &&
    state.questions[ux.questionIndex].citations.some(candidate =>
      candidate.citationId === viewer.previewCitationId &&
      candidate.documentId === documentId)
    ? viewer.previewCitationId
    : undefined;
  const previewPassagePage = previewId !== undefined
    ? viewer.previewPassagePage
    : undefined;
  // Selecting a different citation discards an unapproved resize.
  const discardsResize = previewId !== undefined && previewId !== selectedCitationId && isResizing;

  const selectedPolygons = validCitationPolygonsForPage(
    isResizing && citation ? ux.currentBounds : citation?.bounds,
    pageNumber
  );
  const draftBounds = isPending || isSelecting ? ux.bounds : undefined;
  const draftPolygons = validCitationPolygonsForPage(draftBounds, pageNumber);
  const originals = validCitationPolygonsForPage(
    isResizing ? citation?.baseline?.bounds : undefined,
    pageNumber
  );
  const question = state.questions[ux.questionIndex];
  const layers = question.citations
    .filter(candidate => candidate.documentId === documentId)
    .flatMap(candidate => {
      const isSelected = candidate.citationId === selectedCitationId && !discardsResize;
      const polygons = isSelected
        ? selectedPolygons
        : citationHighlightsFor(candidate)
            .find(highlight => highlight.pageNumber === pageNumber)?.polygons
            .filter(isValidCitationPolygon) ?? [];
      return polygons.length > 0
        ? [{ citationId: candidate.citationId, review: candidate.review, polygons, isSelected }]
        : [];
    });
  if (draftPolygons.length > 0 && previewId === undefined) {
    layers.push({
      citationId: "pending",
      review: Review.Unreviewed,
      polygons: draftPolygons,
      isSelected: true,
    });
  }

  const selectedHighlights = citation ? citationHighlightsFor(citation) : [];
  const selectedPageNumbers = selectedHighlights.map(({ pageNumber }) => pageNumber);
  const citationPrev = selectedPageNumbers.some(number => number < pageNumber);
  const citationNext = selectedPageNumbers.some(number => number > pageNumber);
  const reviewCitation = (review: Review) => citation &&
    dispatchUnlessAsyncing({
      type: "reviewCitation",
      review,
      citationId: citation.citationId,
    });
  const approveClick = isPending
    ? dispatchUnlessAsyncing({ type: "confirmSelection" })
    : reviewCitation(Review.Approved);

  return (
    <>
      {layers.map(({ citationId: layerCitationId, review, polygons, isSelected }) => {
        const selectedCitationLayer =
          isSelected && layerCitationId === selectedCitationId;
        const previewLayer = previewId !== undefined &&
          layerCitationId === previewId &&
          (previewPassagePage === undefined || previewPassagePage === pageNumber);
        const emphasized = previewId !== undefined && previewId !== selectedCitationId
          ? previewLayer
          : isSelected || previewLayer;
        const previewingOtherPassage = selectedCitationLayer &&
          previewId === selectedCitationId &&
          previewPassagePage !== undefined &&
          previewPassagePage !== currentPassagePage;
        const draftLayer = layerCitationId === "pending";
        const layerStart = polygons[0];
        const layerWidth = (layerStart[4] - layerStart[0]) * transform.scaleX;
        const floaterStyle = {
          left: layerStart[0] * transform.scaleX + layerWidth / 2,
          top: layerStart[1] * transform.scaleY,
          width: layerWidth,
        };
        const showControls = isSelected &&
          (draftLayer || (
            pageNumber === currentPassagePage &&
            selectedCitationLayer
          ));

        return (
          <div
            key={layerCitationId}
            data-citation-id={layerCitationId}
            data-review={Review[review].toLowerCase()}
            className={[
              "viewer-citations",
              "viewer-citation-layer",
              !isSelected && "viewer-citation-unselected",
              selectedCitationLayer && isResizing && "resize-draft",
              ((selectedCitationLayer && ux.mode === ApplicationMode.ResizingCitation) ||
                (draftLayer && isSelecting)) &&
                "resize-dragging",
            ].filter(Boolean).join(" ")}
            style={{
              width: pageWidth,
              height: pageHeight,
              opacity: emphasized ? 1 : 0.25,
            }}
          >
            {selectedCitationLayer && isResizing && originals.length > 0 && (
              <HighlightSvg
                polygons={originals}
                scaleX={transform.scaleX}
                scaleY={transform.scaleY}
                className="highlight-svg resize-original-svg"
                outlineOnly
              />
            )}
            <HighlightSvg
              polygons={polygons}
              scaleX={transform.scaleX}
              scaleY={transform.scaleY}
              className={selectedCitationLayer && isResizing
                ? "highlight-svg resize-proposed-svg"
                : "highlight-svg"}
              outlineOnly={!isSelected}
              dashed={selectedCitationLayer &&
                (
                  (pageNumber !== currentPassagePage && !previewLayer) ||
                  (
                    previewId === selectedCitationId &&
                    previewPassagePage !== undefined &&
                    previewPassagePage !== currentPassagePage &&
                    pageNumber === currentPassagePage
                  )
                )}
            />
            {selectedCitationLayer && (
              <button
                type="button"
                className="passage-focus-stop"
                data-citation-passage-id={`${layerCitationId}-${pageNumber}`}
                aria-label={
                  citation
                    ? `Citation passage ${pageNumber} of ${citation.excerpt || "citation"}`
                    : `Citation passage ${pageNumber}`
                }
                style={{
                  left: (polygons[0]?.[0] ?? 0) * transform.scaleX,
                  top: (polygons[0]?.[1] ?? 0) * transform.scaleY,
                }}
                onFocus={() => dispatch({
                  type: "setCurrentPassage",
                  citationId: layerCitationId,
                  pageNumber,
                  reveal: true,
                })}
                onKeyDown={event => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    window.document
                      .querySelector<HTMLElement>(
                        `[data-citation-sidebar-id="${layerCitationId}"]`
                      )
                      ?.focus();
                  }
                }}
              />
            )}
            {showControls && !isSelecting && !isResizing && (
              <div
                id="floater"
                className={review === Review.Unreviewed ? "review" : "reviewed"}
                onMouseDown={event => event.stopPropagation()}
                style={{ ...floaterStyle, opacity: previewingOtherPassage ? 0.25 : 1 }}
              >
                <div />
                {citationPrev
                  ? <Prev onClick={dispatchUnlessAsyncing({ type: "prevCitationPage" })} disabled={isAsyncing} />
                  : <div />}
                {review === Review.Unreviewed ? (
                  <>
                    <Approve
                      ariaLabel={isPending ? "Confirm citation" : "Approve citation"}
                      onClick={approveClick}
                      disabled={isAsyncing}
                    />
                    {draftLayer || citation?.userAdded ? (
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
                {citationNext
                  ? <Next onClick={dispatchUnlessAsyncing({ type: "nextCitationPage" })} disabled={isAsyncing} />
                  : <div />}
                <div />
              </div>
            )}
            {showControls && selectedCitationLayer && ux.mode === ApplicationMode.ResizePending && (
              <div
                id="floater"
                className="review resize-pending"
                onMouseDown={event => event.stopPropagation()}
                style={{
                  left: layerStart[0] * transform.scaleX,
                  top: layerStart[1] * transform.scaleY,
                }}
              >
                <div />
                {citationPrev
                  ? <Prev onClick={dispatchUnlessAsyncing({ type: "prevCitationPage" })} disabled={isAsyncing} />
                  : <div />}
                <ApproveResize
                  onClick={dispatchUnlessAsyncing({ type: "completeResize" })}
                  disabled={isAsyncing}
                />
                <RevertResize onClick={dispatchUnlessAsyncing({ type: "cancelResize" })} disabled={isAsyncing} />
                {citationNext
                  ? <Next onClick={dispatchUnlessAsyncing({ type: "nextCitationPage" })} disabled={isAsyncing} />
                  : <div />}
                <div />
              </div>
            )}
            {showControls &&
              (draftLayer || isResizing || canResizeCitation(citation)) &&
              polygons.length > 0 &&
              citationResizeHandles({
                polygons,
                scaleX: transform.scaleX,
                scaleY: transform.scaleY,
                showStart: draftLayer || pageNumber === selectedPageNumbers[0],
                showEnd: draftLayer || pageNumber === selectedPageNumbers[selectedPageNumbers.length - 1],
                onSelectHandle: handle =>
                  dispatchUnlessAsyncing({ type: "selectResizeHandle", handle }),
              })}
          </div>
        );
      })}
    </>
  );
};

import { useDocFromId, useAppStateValue } from "./State.ts";
import { useDispatchHandler } from "./Hooks.ts";
import { IconButton } from "./IconButton";
import { LoadedState, Review } from "./Types.ts";
import {
  AddCircleRegular,
  AddCircleFilled,
  CircleFilled,
} from "@fluentui/react-icons";
import { type MouseEvent, useRef } from "react";
import { Link } from "react-router";
import { passagePageRange, passagesFromBounds } from "./Passages";

interface Props {
  answer: string | undefined;
  addExcerptToAnswer: (excerpt: string) => void;
}

interface AddExcerptToAnswerProps {
  parent: string;
  excerpt: string;
  addExcerptToAnswer: (excerpt: string) => void;
}

const AddExcerptToAnswer = ({
  parent,
  excerpt,
  addExcerptToAnswer,
}: AddExcerptToAnswerProps) => {
  const selectedExcerpt = useRef<string>();

  const captureSelection = () => {
    selectedExcerpt.current = undefined;
    const selection = document.getSelection();
    if (!selection?.rangeCount) return;

    const selectionRange = selection.getRangeAt(0);
    const parentElement = document.getElementById(parent);
    console.assert(parentElement != null);
    if (
      !selectionRange.collapsed &&
      parentElement?.contains(selectionRange.commonAncestorContainer)
    ) {
      selectedExcerpt.current = selection.toString();
    }
  };

  const addExcerpt = (event: MouseEvent<HTMLButtonElement>) => {
    const selectedText =
      event.detail === 0 ? undefined : selectedExcerpt.current;
    selectedExcerpt.current = undefined;

    if (selectedText !== undefined) {
      document.getSelection()?.empty();
      addExcerptToAnswer(selectedText);
    } else {
      addExcerptToAnswer(excerpt);
    }
  };

  return (
    <IconButton
      ariaLabel="Add citation excerpt to answer"
      className="large-icon add-excerpt-to-answer"
      iconClassName="large-icon"
      onMouseDown={captureSelection}
      onClick={addExcerpt}
      DefaultIcon={AddCircleRegular}
      HoverIcon={AddCircleFilled}
      MaskIcon={CircleFilled}
    />
  );
};

export const ApprovedCitations = ({ answer, addExcerptToAnswer }: Props) => {
  const { dispatchHandler } = useDispatchHandler();
  const {
    ux: { questionIndex },
    questions,
    metadata: { formId },
  } = useAppStateValue() as LoadedState;
  const { citations } = questions[questionIndex];
  const docFromId = useDocFromId();

  const nextUnansweredQuestion = questions.findIndex(
    ({ answer }) => answer === undefined
  );

  return (
    <div id="approved-citations" className="unselectable">
      <h3>Approved Citations</h3>
      {citations.map(
        ({ excerpt, documentId, bounds, review, citationId }) => {
          if (review !== Review.Approved) return <div key={citationId} />;

          const pages = passagePageRange(passagesFromBounds(bounds));
          const range = !pages
            ? "Unable to locate citation"
            : pages.firstPage === pages.lastPage
              ? `Page ${pages.firstPage}`
              : `Pages ${pages.firstPage}-${pages.lastPage}`;

          return (
            <div
              id={`citation-${citationId}`}
              key={citationId}
              className="approved-citation-container"
            >
              <AddExcerptToAnswer
                parent={`citation-${citationId}`}
                excerpt={excerpt}
                addExcerptToAnswer={addExcerptToAnswer}
              />
              <div className="approved-citation selectable">
                {excerpt}
                <div>
                  (
                  <span
                    className="action"
                    onClick={dispatchHandler({
                      type: "selectCitation",
                      citationId,
                      reviewCitation: true,
                    })}
                  >
                    {docFromId[documentId].name}, {range}
                  </span>
                  )
                </div>
              </div>
            </div>
          );
        }
      )}
      <h4
        className="action"
        onClick={dispatchHandler({ type: "contractAnswerPanel" })}
      >
        Review citations
      </h4>
      {answer == undefined ? (
        <div />
      ) : nextUnansweredQuestion == -1 ? (
        <h4>All questions have been answered.</h4>
      ) : (
        <Link to={`/${formId}/${nextUnansweredQuestion}`}>
          Next unanswered question
        </Link>
      )}
    </div>
  );
};

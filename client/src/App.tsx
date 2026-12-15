import { useLoadForm, useAppStateValue, useAsyncStateMachine, useDispatchAppState } from "./State";
import { AnswerPanel } from "./AnswerPanel";
import { useParams } from "react-router";
import { FormStatus } from "./Types";
import { useEffect } from "react";
import { isValidQuestionIndex } from "./state/navigation";

export function FormQuestion() {
  const { formId, questionId } = useParams();
  const questionIndex = Number(questionId);
  useLoadForm(Number(formId), questionIndex);
  const state = useAppStateValue();
  const { formStatus } = state;

  return formStatus == FormStatus.None ? (
    <div>NO FORM</div>
  ) : formStatus == FormStatus.Error ? (
    <div>ERROR: {state.error}</div>
  ) : formStatus == FormStatus.Loading ? (
    <div>LOADING</div>
  ) : state.metadata.formId === Number(formId) &&
      !isValidQuestionIndex(questionIndex, state.questions.length) ? (
    <div>ERROR: Invalid question index</div>
  ) : (
    <QandA />
  );
}

const QandA = () => {
  useAsyncStateMachine();
  const dispatch = useDispatchAppState();
  useEffect(() => () => dispatch({ type: "discardPendingCitation" }), [dispatch]);

  return (
    <div id="app">
      <AnswerPanel />
    </div>
  );
};

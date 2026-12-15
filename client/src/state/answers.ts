import { LoadedState } from "../Types";
import { asyncHelpers, setAsync } from "./async";

export type AnswerAction =
  | { type: "contractAnswerPanel" }
  | { type: "expandAnswerPanel" }
  | { type: "updateAnswer"; answer: string }
  | { type: "errorUpdateAnswer"; questionIndex: number };

export function handleAnswerAction(
  state: LoadedState,
  action: AnswerAction,
  prevState: LoadedState
) {
  const { isAsyncing } = asyncHelpers(state.asyncState);

  switch (action.type) {
    case "contractAnswerPanel":
      state.ux.largeAnswerPanel = undefined;
      break;

    case "expandAnswerPanel":
      state.ux.largeAnswerPanel = true;
      break;

    case "updateAnswer": {
      console.assert(!isAsyncing);
      const question = state.questions[state.ux.questionIndex];
      if (question.answer === action.answer) return;
      question.answer = action.answer;
      setAsync(state, prevState, {
        event: {
          type: "updateAnswer",
          formId: state.metadata.formId,
          questionId: question.questionId,
          answer: action.answer,
          creator: "client",
        },
        onError: {
          type: "errorUpdateAnswer",
          questionIndex: state.ux.questionIndex,
        },
      });
      break;
    }

    case "errorUpdateAnswer":
      state.ux.questionIndex = action.questionIndex;
      break;
  }
}

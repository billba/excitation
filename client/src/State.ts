import { useEffect, useRef } from "react";
import { atom, useAtom, useAtomValue, useSetAtom } from "jotai";
import { atomWithReducer } from "jotai/utils";
import { create } from "mutative";
import {
  type Action,
  ApplicationMode,
  AsyncErrorState,
  Event,
  Form,
  FormDocument,
  FormStatus,
  LoadedState,
  Question,
  State,
  UXState,
} from "./Types";
import { isResizeMode } from "./StateUtils";
import { loadFormData } from "./DocumentIntelligence";
import {
  citationBaseline,
  citationHighlightsFor,
  findNextUnreviewedCitation,
} from "./state/citations";
import {
  handleNavigationAction,
  isValidQuestionIndex,
  selectCitation,
} from "./state/navigation";
import { handleAsyncAction } from "./state/async";
import { handleResizeAction } from "./state/citation-resize";
import { handleSelectionAction } from "./state/citation-add";
import { handleAnswerAction } from "./state/answers";
import { handleCitationReviewAction } from "./state/citation-review";

export type FormAction =
  | { type: "loadForm" }
  | { type: "loadFormError"; error: string }
  | {
      type: "loadFormSuccess";
      form: Form;
      questionIndex: number;
      docs: FormDocument[];
    };

export type ViewerAction = { type: "setViewerSize"; width: number; height: number };

export function useLoadForm(formId: number, questionIndex = 0) {
  const [state, dispatch] = useAppState();
  const loadRequest = useRef<number>();

  useEffect(() => {
    if (state.formStatus === FormStatus.Loading ||
      state.formStatus === FormStatus.Error) return;

    if (state.formStatus === FormStatus.Loaded && state.metadata.formId === formId) {
      if (state.ux.questionIndex !== questionIndex) {
        dispatch({ type: "gotoQuestion", questionIndex });
      }
      return;
    }

    if (loadRequest.current === formId) return;

    loadRequest.current = formId;
    dispatch({ type: "loadForm" });

    void (async () => {
      try {
        const { form, docs } = await loadFormData(formId);

        dispatch({
          type: "loadFormSuccess",
          form,
          questionIndex,
          docs,
        });
      } catch {
        dispatch({
          type: "loadFormError",
          error: "Failed to load form",
        });
      } finally {
        if (loadRequest.current === formId) {
          loadRequest.current = undefined;
        }
      }
    })();
  }, [dispatch, formId, questionIndex, state]);
}

function initialUXState(
  questionIndex: number,
  { citations, answer }: Question
): UXState {
  if (citations.length === 0) {
    return {
      questionIndex,
      mode: ApplicationMode.Idle,
      largeAnswerPanel: answer === undefined ? undefined : true,
    };
  }

  const citation = findNextUnreviewedCitation(citations);

  if (!citation) {
    return {
      largeAnswerPanel: answer === undefined ? undefined : true,
      questionIndex,
      mode: ApplicationMode.Idle,
    };
  }

  const citationHighlights = citationHighlightsFor(citation);

  return {
    questionIndex,
    mode: ApplicationMode.ViewingCitation,
    documentId: citation.documentId,
    pageNumber: citationHighlights[0]?.pageNumber ?? 1,
    citationId: citation.citationId,
    citationHighlights,
    largeAnswerPanel: answer === undefined ? undefined : true,
  };
}

export function appReducer(prevState: State, action: Action): State {
    if (prevState.formStatus === FormStatus.Loaded &&
      prevState.asyncState.status !== "idle" &&
      (prevState.asyncState.event.type === "addCitation" ||
        prevState.asyncState.event.type === "deleteCitation" ||
        (prevState.asyncState.event.type === "updateBounds" && prevState.asyncState.event.excerpt !== undefined)) &&
      !["asyncLoading", "asyncSuccess", "asyncError", "asyncRetry", "asyncRevert", "errorAddSelection", "errorDeleteCitation", "errorUpdateBounds", "setViewerSize"].includes(action.type)) {
      console.warn("Cannot change the citation while it is being saved");
      return prevState;
    }

    // let's get some special cases out of the way

    if (action.type != "setSelectionEnd") {
      console.log("dispatching", action, prevState);
    }

    let newState: State;

    switch (prevState.formStatus) {
      case FormStatus.None:
      case FormStatus.Error:
        console.assert(action.type === "loadForm");
        newState = {
          formStatus: FormStatus.Loading,
        };
        break;
      case FormStatus.Loading:
        switch (action.type) {
          case "loadFormError":
            newState = {
              formStatus: FormStatus.Error,
              error: action.error,
            };
            break;
          case "loadFormSuccess": {
            const { questionIndex, docs, form } = action;

            if (!isValidQuestionIndex(questionIndex, form.questions.length)) {
              newState = {
                formStatus: FormStatus.Error,
                error: "Invalid question index",
              };
            } else {
              const questions = form.questions.map(question => ({
                ...question,
                citations: question.citations.map(citation => ({
                  ...citation,
                  userAdded: undefined,
                  baseline: citationBaseline(citation),
                })),
              }));
              newState = {
                ...form,
                questions,
                formStatus: FormStatus.Loaded,
                ux: initialUXState(
                  questionIndex,
                  questions[questionIndex]
                ),
                asyncState: { status: "idle" },
                viewer: { width: 1024, height: 768 },
                docs,
              };
            }
            break;
          }
          default:
            console.error("unexpected action", action);
            newState = {
              formStatus: FormStatus.Error,
              error: "unexpected action",
            };
            break;
        }
        break;
      default:
        console.assert(prevState.formStatus === FormStatus.Loaded);

        newState =
          action.type === "asyncRevert"
            ? (prevState.asyncState as AsyncErrorState).prevState
            : create<LoadedState>(prevState, (state) => {
              if (isResizeMode(state.ux) &&
                ["reviewCitation", "updateAnswer"].includes(action.type)) {
                selectCitation(state, state.ux.citationId);
              }

              switch (action.type) {
                case "selectCitation":
                case "prevQuestion":
                case "nextQuestion":
                case "gotoQuestion":
                case "prevPage":
                case "nextPage":
                case "goto":
                  handleNavigationAction(state, action);
                  break;

                case "setViewerSize": {
                  const { width, height } = action;
                  state.viewer = { width, height };
                  break;
                }

                case "reviewCitation":
                case "errorReviewCitation":
                  handleCitationReviewAction(state, action, prevState);
                  break;

                case "enterResizingCitationMode":
                case "selectResizeHandle":
                case "updateResizeDrag":
                case "stopResizeDrag":
                case "completeResize":
                case "cancelResize":
                case "revertSavedResize":
                case "errorUpdateBounds":
                  handleResizeAction(state, action, prevState);
                  break;

                case "contractAnswerPanel":
                case "expandAnswerPanel":
                case "updateAnswer":
                case "errorUpdateAnswer":
                  handleAnswerAction(state, action, prevState);
                  break;

                case "asyncLoading":
                case "asyncSuccess":
                case "asyncError":
                case "asyncRetry": {
                  handleAsyncAction(state, action);
                  break;
                }

                case "setSelectionStart":
                case "setSelectionEnd":
                case "endSelection":
                case "confirmSelection":
                case "discardPendingCitation":
                case "deleteCitation":
                case "errorDeleteCitation":
                case "cancelSelection":
                case "errorAddSelection":
                  handleSelectionAction(state, action, prevState);
                  break;

                default:
                  console.log("unhandled action", action);
                  break;
              }
            });
        break;
    }

    if (prevState === newState) {
      console.log("no state change");
    } else {
      console.log("new state", newState);
    }
    return newState;
}

export const stateAtom = atomWithReducer<State, Action>(
  { formStatus: FormStatus.None },
  appReducer
);

const docFromIdAtom = atom<{ [id: number]: FormDocument }>((get) => {
  const docFromId: { [id: number]: FormDocument } = {};
  const state = get(stateAtom);

  if (state.formStatus === FormStatus.Loaded) {
    for (const doc of state.docs) {
      docFromId[doc.documentId] = doc;
    }
  }

  return docFromId;
});

export function useDocFromId() {
  return useAtomValue(docFromIdAtom);
}

export function useAppState() {
  return useAtom(stateAtom);
}

export function useDispatchAppState() {
  return useSetAtom(stateAtom);
}

export function useAppStateValue() {
  return useAtomValue(stateAtom);
}

export const useAsyncStateMachine = () => {
  const [state, dispatch] = useAtom(stateAtom);
  const { asyncState } = state as LoadedState;
  const sending = useRef(false);

  useEffect(() => {
    // useEffect can't take an async function directly, so they suggest the following
    (async () => {
      if (asyncState.status == "pending" && !sending.current) {
        sending.current = true;
        console.log("async pending", asyncState);
        const { event, onError } = asyncState;
        dispatch({
          type: "asyncLoading",
        });
        try {
          await dispatchEvents([event]);
          dispatch({
            type: "asyncSuccess",
          });
        } catch (error) {
          console.log("caught me an error", error);
          dispatch({ type: "asyncError", error: error instanceof Error ? error.message : String(error) });
          document.getSelection()?.empty();
          dispatch(onError);
        } finally {
          sending.current = false;
        }
      }
    })();
  }, [asyncState, dispatch]);
};

async function dispatchEvents(events: Event[]): Promise<string | void> {
  const apiUrl = import.meta.env.VITE_API_URL;
  console.log("dispatching events", events);
  const response = await fetch(`${apiUrl}/event`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(events),
  });
  const body = await response.text();
  console.log("events response", response.status, body);
  if (!response.ok) {
    throw new Error(body || `Request failed with status ${response.status}`);
  }
}

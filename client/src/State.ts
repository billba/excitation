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
  ViewerPageGeometry,
  ViewerState,
} from "./Types";
import { getDocument, hasCitationContext, hasDocumentContext, isResizeMode } from "./StateUtils";
import { passagesFromBounds } from "./Passages";
import { loadFormData } from "./DocumentIntelligence";
import {
  citationBaseline,
  findNextUnreviewedCitation,
} from "./state/citations";
import {
  handleNavigationAction,
  isValidQuestionIndex,
  reselectCitation,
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

export type ViewerAction =
  | {
      type: "setPdfPageMetadata";
      documentId: number;
      pageCount: number;
      pages: ViewerPageGeometry[];
    }
  | { type: "setPdfLoadError"; documentId: number; error: string }
  | {
      type: "setViewportPages";
      documentId: number;
      activePage: number;
      firstVisiblePage: number;
      lastVisiblePage: number;
    };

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

// Reverting a review restores the review, not the selection or view.
function revert(state: LoadedState): State {
  const { prevState, event } = state.asyncState as AsyncErrorState;
  return event.type === "updateReview"
    ? { ...prevState as LoadedState, ux: state.ux, viewer: state.viewer }
    : prevState;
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

  const passages = passagesFromBounds(citation.bounds);

  return {
    questionIndex,
    mode: ApplicationMode.ViewingCitation,
    documentId: citation.documentId,
    pageNumber: passages[0]?.pageNumber ?? 1,
    citationId: citation.citationId,
    currentPassagePage: passages[0]?.pageNumber ?? 1,
    largeAnswerPanel: answer === undefined ? undefined : true,
  };
}

export function appReducer(prevState: State, action: Action): State {
    if (prevState.formStatus === FormStatus.Loaded &&
      prevState.asyncState.status !== "idle" &&
      (prevState.asyncState.event.type === "addCitation" ||
        prevState.asyncState.event.type === "deleteCitation" ||
        (prevState.asyncState.event.type === "updateBounds" && prevState.asyncState.event.excerpt !== undefined)) &&
      !["asyncLoading", "asyncSuccess", "asyncError", "asyncRetry", "asyncRevert", "errorAddSelection", "errorDeleteCitation", "errorUpdateBounds", "setPdfPageMetadata", "setPdfLoadError", "setViewportPages"].includes(action.type)) {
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
              const ux = initialUXState(
                questionIndex,
                questions[questionIndex]
              );
              const sourceTarget = hasDocumentContext(ux)
                ? {
                    documentId: ux.documentId,
                    pageNumber: ux.pageNumber,
                    citationId: hasCitationContext(ux) ? ux.citationId : undefined,
                    polygons: hasCitationContext(ux)
                      ? passagesFromBounds(
                          questions[questionIndex].citations.find(citation =>
                            citation.citationId === ux.citationId
                          )?.bounds
                        ).find(passage =>
                          passage.pageNumber === ux.pageNumber
                        )?.polygons
                      : undefined,
                  }
                : undefined;
              const viewer: ViewerState = {
                documentId: sourceTarget?.documentId,
                activePage: sourceTarget?.pageNumber,
                pageGeometry: [],
                sourceReveal: sourceTarget
                  ? {
                      revision: 1,
                      ...sourceTarget,
                    }
                  : undefined,
              };
              newState = {
                ...form,
                questions,
                formStatus: FormStatus.Loaded,
                ux,
                asyncState: { status: "idle" },
                viewer,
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
            ? revert(prevState)
            : create<LoadedState>(prevState, (state) => {
              if (isResizeMode(state.ux) &&
                ["reviewCitation", "updateAnswer"].includes(action.type)) {
                reselectCitation(state, state.ux.citationId);
              }

              switch (action.type) {
                case "previewCitation":
                case "selectCitation":
                case "setCurrentPassage":
                case "revealPendingCitation":
                case "prevQuestion":
                case "nextQuestion":
                case "gotoQuestion":
                case "prevPage":
                case "nextPage":
                case "prevCitationPage":
                case "nextCitationPage":
                case "goto":
                  handleNavigationAction(state, action);
                  break;

                case "setPdfPageMetadata": {
                  if (!Number.isInteger(action.pageCount) || action.pageCount < 1 ||
                    !hasDocumentContext(state.ux) || state.ux.documentId !== action.documentId) {
                    console.error("Cannot set PDF page metadata for the active document", action.documentId);
                    break;
                  }
                  const pageGeometry = new Array<ViewerPageGeometry>(action.pageCount);
                  for (const page of action.pages) {
                    if (
                      !Number.isInteger(page.pageNumber) ||
                      page.pageNumber < 1 ||
                      page.pageNumber > action.pageCount
                    ) {
                      console.error("Ignoring invalid PDF page geometry", page);
                      continue;
                    }
                    pageGeometry[page.pageNumber - 1] = page;
                  }
                  const countMismatch =
                    action.pageCount !== getDocument(state, action.documentId).pages;
                  const reveal = state.viewer.sourceReveal;
                  const revealCitationPage =
                    countMismatch &&
                    reveal?.documentId === action.documentId &&
                    reveal.citationId !== undefined;
                  const requestedPage = state.viewer.documentId === action.documentId
                    ? state.viewer.activePage ?? state.ux.pageNumber
                    : state.ux.pageNumber;
                  state.viewer = {
                    ...state.viewer,
                    documentId: action.documentId,
                    pdfPageCount: action.pageCount,
                    documentError: undefined,
                    pageGeometry,
                    activePage: revealCitationPage
                      ? 1
                      : Math.max(1, Math.min(action.pageCount, requestedPage)),
                    visiblePageRange: undefined,
                  };
                  break;
                }

                case "setPdfLoadError": {
                  if (!hasDocumentContext(state.ux) || state.ux.documentId !== action.documentId) {
                    console.error("Cannot set PDF load error for the active document", action.documentId);
                    break;
                  }
                  state.viewer = {
                    ...state.viewer,
                    documentId: action.documentId,
                    documentError: action.error,
                  };
                  break;
                }

                case "setViewportPages": {
                  if (!Number.isInteger(action.activePage) || action.activePage < 1 ||
                    action.activePage > (state.viewer.pdfPageCount ?? 0) ||
                    !Number.isInteger(action.firstVisiblePage) ||
                    !Number.isInteger(action.lastVisiblePage) ||
                    action.firstVisiblePage < 1 ||
                    action.lastVisiblePage > (state.viewer.pdfPageCount ?? 0) ||
                    action.firstVisiblePage > action.lastVisiblePage ||
                    !hasDocumentContext(state.ux) ||
                    state.ux.documentId !== action.documentId) {
                    console.error("Cannot set invalid PDF viewport page range", action);
                    break;
                  }
                  state.viewer = {
                    ...state.viewer,
                    documentId: action.documentId,
                    activePage: action.activePage,
                    visiblePageRange: {
                      firstPage: action.firstVisiblePage,
                      lastPage: action.lastVisiblePage,
                    },
                  };
                  break;
                }

                case "reviewCitation":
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
          if (onError) dispatch(onError);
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

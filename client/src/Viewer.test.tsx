import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { useEffect, useRef, useState, type MouseEvent, type ReactElement, isValidElement } from "react";
import { Viewer } from "./Viewer";
import { Sidebar } from "./Sidebar";
import { stateAtom, useAppState, useAppStateValue, useAsyncStateMachine, useDispatchAppState } from "./State";
import { ApplicationMode, FormStatus, Review, type Action, type Citation, type FormDocument, type State } from "./Types";

const useAtomMock = vi.hoisted(() => vi.fn<() => [State, (action: Action) => void]>());

vi.mock("react", async (importOriginal) => ({
  ...await importOriginal<typeof import("react")>(),
  useRef: vi.fn(),
  useState: vi.fn(),
  useEffect: vi.fn(),
  useCallback: (callback: unknown) => callback,
  useMemo: (callback: () => unknown) => callback(),
}));
vi.mock("jotai", async (importOriginal) => ({
  ...await importOriginal<typeof import("jotai")>(),
  useAtom: useAtomMock,
}));
vi.mock("react-pdf", () => ({ Document: "div", Page: "div" }));
vi.mock("./State", async (importOriginal) => ({
  ...await importOriginal<typeof import("./State")>(),
  useAppState: vi.fn(),
  useAppStateValue: vi.fn(),
  useDispatchAppState: vi.fn(),
  useDocFromId: () => ({ 1: { pdfUrl: "test.pdf" } }),
}));
vi.mock("./di", async (importOriginal) => ({
  ...await importOriginal<typeof import("./di")>(),
  rangeToSummary: () => ({ excerpt: "draft text" }),
  summaryToBounds: () => [{ pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }],
}));

const bounds = [{ pageNumber: 1, polygon: [0, 0, 1, 0, 1, 1, 0, 1] }];
const doc: FormDocument = {
  documentId: 1, pdfUrl: "test.pdf", diUrl: "test.json", pages: 2,
  di: {
    status: "succeeded", createdDateTime: "", lastUpdatedDateTime: "",
    analyzeResult: {
      apiVersion: "", modelId: "", stringIndexType: "",
      pages: [], tables: [], paragraphs: [], styles: [],
    },
  },
};

function findElement(node: unknown, predicate: (element: ReactElement) => boolean): ReactElement | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (isValidElement<{ children?: unknown }>(node)) {
    if (predicate(node)) return node;
    return findElement(node.props.children, predicate);
  }
}

describe("pending citations", () => {
  let store: ReturnType<typeof createStore>;
  const setMouseDown = vi.fn();

  function loadedState() {
    const state = store.get(stateAtom);
    if (state.formStatus !== FormStatus.Loaded) throw new Error("Form not loaded");
    return state;
  }

  function updateHooks() {
    vi.mocked(useState).mockReturnValue([setMouseDown.mock.lastCall?.[0], setMouseDown]);
    vi.mocked(useAppState).mockReturnValue([loadedState(), (action) => store.set(stateAtom, action)]);
    vi.mocked(useAppStateValue).mockReturnValue(loadedState());
    vi.mocked(useDispatchAppState).mockReturnValue((action: Action) => store.set(stateAtom, action));
  }

  function renderViewer() {
    updateHooks();
    return Viewer();
  }

  function mouse(clientX: number, clientY: number) {
    return { clientX, clientY } as MouseEvent;
  }

  function drag() {
    renderViewer().props.onMouseDown(mouse(0, 0));
    renderViewer().props.onMouseMove(mouse(20, 20));
    renderViewer().props.onMouseUp();
  }

  function draft() {
    store.set(stateAtom, { type: "selectCitation" });
    drag();
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
  }

  beforeEach(() => {
    store = createStore();
    setMouseDown.mockReset();
    vi.mocked(useRef).mockReturnValue({
      current: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    });
    const citation: Citation = {
      citationId: "other", documentId: 1, excerpt: "existing",
      review: Review.Unreviewed, bounds,
    };
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation] }],
      },
    });
  });

  it("keeps a completed selection only in draft state until acceptance", () => {
    draft();
    expect(loadedState().questions[0].citations.map(c => c.citationId)).toEqual(["other"]);
    expect(loadedState().asyncState).toEqual({ status: "idle" });
    expect(loadedState().ux).toMatchObject({
      excerpt: "draft text",
      bounds: [{ pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }],
    });
  });

  it("saves one approved citation on explicit acceptance and selects it on success", () => {
    draft();
    const viewer = renderViewer();
    const draftElement = findElement(viewer, element =>
      typeof element.type === "function" && element.type.name === "PendingCitation");
    expect(draftElement).toBeDefined();
    const controls = (draftElement!.type as () => ReactElement)();
    const accept = findElement(controls, element =>
      element.props.classes === "approved off citation-control");
    expect(accept).toBeDefined();
    accept!.props.onClick({ stopPropagation: vi.fn() });
    const pending = loadedState().asyncState;
    expect(pending.status).toBe("pending");
    if (pending.status !== "pending") throw new Error("No add event");
    if (pending.event.type !== "addCitation") throw new Error("Unexpected event");
    expect(pending.event).toMatchObject({
      type: "addCitation", review: Review.Approved, excerpt: "draft text",
    });
    expect(loadedState().questions[0].citations).toHaveLength(1);
    store.set(stateAtom, { type: "confirmSelection" });
    expect(loadedState().asyncState).toEqual(pending);
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    expect(loadedState().questions[0].citations).toHaveLength(2);
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingCitation, citationId: pending.event.citationId,
    });
  });

  it("sends no request for a draft and one approved add request after acceptance", async () => {
    draft();
    const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(useEffect).mockImplementation(effect => { effect(); });
    vi.mocked(useRef).mockReturnValue({ current: false });
    useAtomMock.mockImplementation(() => [
      loadedState(),
      (action: Action) => store.set(stateAtom, action),
    ]);

    useAsyncStateMachine();
    expect(fetchMock).not.toHaveBeenCalled();
    store.set(stateAtom, { type: "confirmSelection" });
    useAsyncStateMachine();
    await vi.waitFor(() => expect(loadedState().asyncState.status).toBe("idle"));
    expect(fetchMock).toHaveBeenCalledOnce();
    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(request.body as string)).toMatchObject([
      { type: "addCitation", review: Review.Approved, excerpt: "draft text" },
    ]);
    vi.unstubAllGlobals();
  });

  it("retains the draft on save failure and reuses the event on retry", () => {
    draft();
    store.set(stateAtom, { type: "confirmSelection" });
    const pending = loadedState().asyncState;
    if (pending.status !== "pending") throw new Error("No add event");
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncError", error: "network error" });
    store.set(stateAtom, { type: "errorAddSelection", questionIndex: 0 });
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
    expect(loadedState().questions[0].citations).toHaveLength(1);
    store.set(stateAtom, { type: "asyncRetry" });
    expect(loadedState().asyncState).toMatchObject({ status: "pending", event: pending.event });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.ViewingCitation);
    expect(loadedState().questions[0].citations).toHaveLength(2);
  });

  it("returns to the unsaved draft on revert after a failed save", () => {
    draft();
    store.set(stateAtom, { type: "confirmSelection" });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncError", error: "failed" });
    store.set(stateAtom, { type: "asyncRevert" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
    expect(loadedState().asyncState.status).toBe("idle");
    expect(loadedState().questions[0].citations).toHaveLength(1);
  });

  it.each(["deleteCitation", "selectCitation", "newDrag"] as const)(
    "discards the draft without a backend event on %s", (action) => {
      draft();
      if (action === "newDrag") {
        renderViewer().props.onMouseDown(mouse(0, 0));
        renderViewer().props.onMouseMove(mouse(20, 20));
        expect(loadedState().ux.mode).toBe(ApplicationMode.SelectingNewCitation);
      } else {
        store.set(stateAtom, action === "selectCitation"
          ? { type: "selectCitation", citationId: "other" }
          : { type: "deleteCitation" });
        expect(loadedState().ux.mode).toBe(action === "selectCitation"
          ? ApplicationMode.ViewingCitation : ApplicationMode.ViewingDocument);
      }
      expect(loadedState().questions[0].citations).toHaveLength(1);
      expect(loadedState().asyncState.status).toBe("idle");
    },
  );

  it("preserves the draft on a click and on empty sidebar selection", () => {
    draft();
    renderViewer().props.onMouseDown(mouse(0, 0));
    renderViewer().props.onMouseMove(mouse(3, 3));
    renderViewer().props.onMouseUp();
    store.set(stateAtom, { type: "selectCitation" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
  });

  it("discards a draft when leaving the question or changing document pages", () => {
    draft();
    store.set(stateAtom, { type: "discardPendingCitation" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.ViewingDocument);
    drag();
    store.set(stateAtom, { type: "nextPage" });
    expect(loadedState().ux).toMatchObject({ mode: ApplicationMode.ViewingDocument, pageNumber: 2 });
    expect(loadedState().asyncState.status).toBe("idle");
  });

  it("does not discard a previously saved user-added citation when unreviewed", () => {
    draft();
    store.set(stateAtom, { type: "confirmSelection" });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    const saved = loadedState().questions[0].citations[1];
    store.set(stateAtom, { type: "reviewCitation", citationId: saved.citationId, review: Review.Unreviewed });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    store.set(stateAtom, { type: "selectCitation", citationId: "other" });
    expect(loadedState().questions[0].citations).toHaveLength(2);
  });

  it("renders a separate sidebar control that scrolls to the draft without changing state", () => {
    draft();
    const scrollIntoView = vi.fn();
    vi.stubGlobal("document", { getElementById: vi.fn(() => ({ scrollIntoView })) });
    updateHooks();
    const button = findElement(Sidebar(), element =>
      element.type === "button" && element.props.className === "pending-citation");
    expect(button).toBeDefined();
    const event = { stopPropagation: vi.fn() };
    button!.props.onClick(event);
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
    expect(loadedState().asyncState.status).toBe("idle");
    vi.unstubAllGlobals();
  });
});

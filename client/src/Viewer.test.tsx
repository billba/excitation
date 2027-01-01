import { beforeEach, describe, expect, it, vi } from "vitest";
import { createStore } from "jotai";
import { useEffect, useRef, useState, type MouseEvent, type ReactElement, isValidElement } from "react";
import { Viewer } from "./Viewer";
import { CitationOverlay } from "./CitationOverlay";
import { Sidebar } from "./Sidebar";
import { ApprovedCitations } from "./ApprovedCitations";
import { getCitationPassages } from "./StateUtils";
import { passagesFromBounds } from "./Passages";
import { appReducer, stateAtom, useAppState, useAppStateValue, useAsyncStateMachine, useDispatchAppState } from "./State";
import { ApplicationMode, FormStatus, Review, ResizeHandle, type Action, type Citation, type FormDocument, type State } from "./Types";

const useAtomMock = vi.hoisted(() => vi.fn<() => [State, (action: Action) => void]>());
const diMock = vi.hoisted(() => ({ real: false }));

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
vi.mock("./di", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./di")>();
  return {
    ...actual,
    rangeToSummary: (...args: Parameters<typeof actual.rangeToSummary>) =>
      diMock.real ? actual.rangeToSummary(...args) : { excerpt: "draft text" },
    summaryToBounds: (...args: Parameters<typeof actual.summaryToBounds>) =>
      diMock.real ? actual.summaryToBounds(...args) : [{ pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }],
  };
});

const bounds = [{ pageNumber: 1, polygon: [0, 0, 1, 0, 1, 1, 0, 1] }];
const doc: FormDocument = {
  documentId: 1, pdfUrl: "test.pdf", diUrl: "test.json", pages: 2,
  di: {
    status: "succeeded", createdDateTime: "", lastUpdatedDateTime: "",
    analyzeResult: {
      apiVersion: "", modelId: "", stringIndexType: "",
      pages: [{
        pageNumber: 1, width: 8, height: 11, unit: "inch", angle: 0,
        spans: [], lines: [],
        words: [
          { content: "draft", polygon: [1, 1, 1.4, 1, 1.4, 1.4, 1, 1.4], confidence: 1,
            span: { offset: 0, length: 5 } },
          { content: "text", polygon: [1.6, 1.6, 2, 1.6, 2, 2, 1.6, 2], confidence: 1,
            span: { offset: 6, length: 4 } },
        ],
        regions: [{
          polygon: [1, 1, 2, 1, 2, 2, 1, 2], wordIndices: [0, 1],
          lineIndices: [0, 0], paragraphIndex: 0,
        }],
      }], tables: [], paragraphs: [], styles: [],
    },
  },
};

function setPdfMetadata(store: ReturnType<typeof createStore>, document: FormDocument) {
  const pages = Array.from({ length: document.pages }, (_, index) => {
    const pageNumber = index + 1;
    const analysisPage = document.di.analyzeResult.pages.find(
      page => page.pageNumber === pageNumber
    );
    const scale = analysisPage?.unit === "pixel" ? 1 : 72;
    return {
      pageNumber,
      width: (analysisPage?.width ?? 612 / scale) * scale,
      height: (analysisPage?.height ?? 792 / scale) * scale,
      rotation: 0,
    };
  });
  store.set(stateAtom, {
    type: "setPdfPageMetadata",
    documentId: document.documentId,
    pageCount: document.pages,
    pages,
  });
}

let viewerHookRefs: Array<{ current: unknown }>;

function queueViewerHookRefs() {
  for (const ref of viewerHookRefs) {
    vi.mocked(useRef).mockReturnValueOnce(ref as never);
  }
}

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

function findElements(node: unknown, predicate: (element: ReactElement) => boolean): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(child => findElements(child, predicate));
  if (!isValidElement<{ children?: unknown }>(node)) return [];
  return [
    ...(predicate(node) ? [node] : []),
    ...findElements(node.props.children, predicate),
  ];
}

function renderComponent(element: ReactElement): ReactElement {
  let rendered = element;
  while (typeof rendered.type === "function") {
    rendered = (rendered.type as (props: typeof rendered.props) => ReactElement)(rendered.props);
  }
  return rendered;
}

function renderCitationOverlay(element: ReactElement): ReactElement {
  return (element.type as (props: typeof element.props) => ReactElement)(element.props);
}

function findElementInComponent(
  node: unknown,
  componentName: string,
  predicate: (element: ReactElement) => boolean
): ReactElement | undefined {
  const component = findElement(node, element =>
    typeof element.type === "function" && element.type.name === componentName);
  return component ? findElement(renderComponent(component), predicate) : undefined;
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
    queueViewerHookRefs();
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
    diMock.real = false;
    store = createStore();
    setMouseDown.mockReset();
    vi.mocked(useRef).mockReturnValue({
      current: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 576, height: 792 }) },
    });
    viewerHookRefs = [
      { current: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 576, height: 792 }) } },
      { current: undefined },
      { current: undefined },
      { current: undefined },
      { current: undefined },
      { current: false },
      { current: 0 },
    ];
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
    setPdfMetadata(store, doc);
  });

  it.each([-1, 1, 0.5, NaN, Infinity])(
    "rejects invalid initial question index %s",
    (questionIndex) => {
      const { questions, metadata } = loadedState();
      const result = appReducer({ formStatus: FormStatus.Loading }, {
        type: "loadFormSuccess",
        questionIndex,
        docs: [doc],
        form: { metadata, questions },
      });
      expect(result).toEqual({ formStatus: FormStatus.Error, error: "Invalid question index" });
    }
  );

  it("rejects initial navigation when the form has no questions", () => {
    const { metadata } = loadedState();
    const result = appReducer({ formStatus: FormStatus.Loading }, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [doc],
      form: { metadata, questions: [] },
    });
    expect(result).toEqual({ formStatus: FormStatus.Error, error: "Invalid question index" });
  });

  it.each([
    { label: "missing", bounds: undefined },
    { label: "empty", bounds: [] },
  ])("preserves initial selection for a citation with $label bounds", ({ bounds }) => {
    const { metadata, questions } = loadedState();
    const citation = { ...questions[0].citations[0], bounds };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], answer: "Answer", citations: [citation] }] },
    });
    expect(loadedState().ux).toEqual({
      mode: ApplicationMode.ViewingCitation, questionIndex: 0,
      documentId: citation.documentId, pageNumber: 1,
      citationId: citation.citationId, currentPassagePage: 1, largeAnswerPanel: true,
    });
    expect(loadedState().viewer).toEqual({
      documentId: citation.documentId, activePage: 1, pageGeometry: [],
      sourceReveal: {
        kind: "initial", revision: 1, documentId: citation.documentId,
        pageNumber: 1, citationId: citation.citationId, polygons: undefined,
      },
    });
  });

  it.each(["none", "reviewed"] as const)(
    "initializes an idle viewer when there are no unreviewed citations (%s)",
    kind => {
      const { metadata, questions } = loadedState();
      const citations = kind === "none"
        ? []
        : [{ ...questions[0].citations[0], review: Review.Approved }];
      store = createStore();
      store.set(stateAtom, { type: "loadForm" });
      store.set(stateAtom, {
        type: "loadFormSuccess", questionIndex: 0, docs: [doc],
        form: { metadata, questions: [{ ...questions[0], answer: "Answer", citations }] },
      });
      expect(loadedState().ux).toEqual({
        mode: ApplicationMode.Idle, questionIndex: 0, largeAnswerPanel: true,
      });
      expect(loadedState().viewer).toEqual({
        documentId: undefined, activePage: undefined, pageGeometry: [], sourceReveal: undefined,
      });
    }
  );

  it.each<Action>([
    { type: "gotoQuestion", questionIndex: -1 },
    { type: "gotoQuestion", questionIndex: 1 },
    { type: "gotoQuestion", questionIndex: 0.5 },
    { type: "gotoQuestion", questionIndex: NaN },
    { type: "gotoQuestion", questionIndex: Infinity },
    { type: "prevQuestion" },
    { type: "nextQuestion" },
  ])("rejects out-of-range question navigation: $type", (action) => {
    const previous = loadedState();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      store.set(stateAtom, action);
      expect(loadedState()).toBe(previous);
      expect(error).toHaveBeenCalledWith("Invalid question index", expect.any(Number));
    } finally {
      error.mockRestore();
    }
  });

  it("navigates to a valid question", () => {
    const { metadata, questions } = loadedState();
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [doc],
      form: {
        metadata,
        questions: [questions[0], { questionId: 2, text: "Next", citations: [] }],
      },
    });
    store.set(stateAtom, { type: "nextQuestion" });
    expect(loadedState().ux).toMatchObject({ questionIndex: 1, mode: ApplicationMode.Idle });
    store.set(stateAtom, { type: "prevQuestion" });
    expect(loadedState().ux.questionIndex).toBe(0);
  });

  it("uses numeric page order for document navigation and sidebar ranges", () => {
    const { metadata, questions } = loadedState();
    const citation: Citation = {
      citationId: "multi-page",
      documentId: 2,
      excerpt: "multiple pages",
      review: Review.Approved,
      bounds: [10, 2].map(pageNumber => ({ ...bounds[0], pageNumber })),
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [doc, { ...doc, documentId: 2, pages: 10 }, { ...doc, documentId: 3 }],
      form: { metadata, questions: [{ ...questions[0], citations: [questions[0].citations[0], citation] }] },
    });
    store.set(stateAtom, { type: "goto", documentId: 2 });
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingDocument, documentId: 2, pageNumber: 2,
    });

    updateHooks();
    const sidebarDocument = findElement(Sidebar(), element =>
      typeof element.type === "function" &&
      element.type.name === "SidebarDocument" &&
      element.props.group.doc.documentId === 2);
    expect(sidebarDocument?.props.group.pageGroups).toMatchObject([{ firstPage: 2, lastPage: 10 }]);

    store.set(stateAtom, { type: "goto", documentId: 3 });
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingDocument, documentId: 3, pageNumber: 1,
    });
  });

  it("uses the derived numeric page range for approved citations", () => {
    const { metadata, questions } = loadedState();
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [{ ...doc, pages: 10 }],
      form: {
        metadata,
        questions: [{
          ...questions[0],
          citations: [{
            citationId: "approved", documentId: 1, excerpt: "approved",
            review: Review.Approved,
            bounds: [10, 2].map(pageNumber => ({ ...bounds[0], pageNumber })),
          }],
        }],
      },
    });
    updateHooks();
    const tree = ApprovedCitations({ answer: undefined, addExcerptToAnswer: vi.fn() });
    const pageLink = findElement(tree, element =>
      element.type === "span" && element.props.className === "action");
    expect(pageLink?.props.children).toContain("Pages 2-10");
  });

  it("renders every active-question citation on its page with selected-only controls", () => {
    const otherCitation: Citation = {
      citationId: "other-page-citation",
      documentId: 1,
      excerpt: "another source",
      review: Review.Approved,
      bounds: [{ pageNumber: 1, polygon: [2, 2, 3, 2, 3, 3, 2, 3] }],
    };
    const otherDocumentCitation: Citation = {
      ...otherCitation,
      citationId: "other-document-citation",
      documentId: 2,
    };
    const invalidGeometryCitation: Citation = {
      ...otherCitation,
      citationId: "invalid-geometry-citation",
      bounds: [{ pageNumber: 1, polygon: [1, 2, 3] }],
    };
    const otherQuestionCitation: Citation = {
      ...otherCitation,
      citationId: "other-question-citation",
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [doc, { ...doc, documentId: 2 }],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [
          {
            questionId: 1,
            text: "Question",
            citations: [
              { citationId: "other", documentId: 1, excerpt: "selected", review: Review.Unreviewed, bounds },
              otherCitation,
              otherDocumentCitation,
              invalidGeometryCitation,
            ],
          },
          { questionId: 2, text: "Other question", citations: [otherQuestionCitation] },
        ],
      },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "selectCitation", citationId: "other" });

    const layersForPage = (pageNumber: number) => {
      const element = findElements(renderViewer(), candidate =>
        typeof candidate.type === "function" &&
        candidate.type.name === "CitationOverlay" &&
        candidate.props.pageNumber === pageNumber
      )[0];
      if (!element) throw new Error(`Missing overlay for page ${pageNumber}`);
      const overlay = (
        element.type as (props: typeof element.props) => ReactElement
      )(element.props);
      return findElements(overlay, layer =>
        typeof layer.props.className === "string" &&
        layer.props.className.includes("viewer-citation-layer")
      );
    };

    const selectedLayers = layersForPage(1);
    expect(selectedLayers.map(layer => layer.props["data-citation-id"])).toEqual([
      "other",
      "other-page-citation",
    ]);
    const selectedLayer = selectedLayers.find(
      layer => layer.props["data-citation-id"] === "other"
    )!;
    const unselectedLayer = selectedLayers.find(
      layer => layer.props["data-citation-id"] === "other-page-citation"
    )!;
    expect(selectedLayer.props.style.opacity).toBe(1);
    expect(unselectedLayer.props.style.opacity).toBe(0.25);
    expect(findElement(selectedLayer, child => child.props.id === "floater")).toBeDefined();
    expect(findElement(unselectedLayer, child => child.props.id === "floater")).toBeUndefined();
    expect(findElement(unselectedLayer, child => child.props.id === "start-resize")).toBeUndefined();

    store.set(stateAtom, { type: "selectCitation" });
    const unselectedLayers = layersForPage(1);
    expect(unselectedLayers).toHaveLength(2);
    expect(unselectedLayers.every(layer =>
      layer.props.className.includes("viewer-citation-unselected") &&
      layer.props.style.opacity === 0.25 &&
      findElement(layer, child => child.props.id === "floater") === undefined
    )).toBe(true);
  });

  it("previews another passage separately from another citation", () => {
    const citation: Citation = {
      citationId: "multi-passages",
      documentId: 1,
      excerpt: "multiple passages",
      review: Review.Unreviewed,
      bounds: [1, 2, 3].map(pageNumber => ({
        pageNumber,
        polygon: [1, 1, 2, 1, 2, 2, 1, 2],
      })),
    };
    const otherCitation: Citation = {
      ...citation,
      citationId: "another-citation",
      bounds: [citation.bounds![0]],
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [{ ...doc, pages: 3 }],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation, otherCitation] }],
      },
    });
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });

    const layer = (pageNumber: number, citationId = citation.citationId) => {
      updateHooks();
      const overlay = CitationOverlay({
        pageNumber,
        pageWidth: 576,
        pageHeight: 792,
        transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
        citationInteractionsEnabled: true,
      });
      const result = findElement(overlay, element => element.props["data-citation-id"] === citationId);
      if (!result) throw new Error(`Missing citation layer for page ${pageNumber}`);
      return result;
    };
    const outline = (element: ReactElement) => {
      const result = findElement(element, child =>
        typeof child.type === "function" && child.type.name === "HighlightSvg");
      if (!result) throw new Error("Missing citation outline");
      return result;
    };
    const floater = () => {
      const result = findElement(layer(1), child => child.props.id === "floater");
      if (!result) throw new Error("Missing citation controls");
      return result;
    };

    expect([1, 2, 3].map(page => layer(page).props.style.opacity)).toEqual([1, 1, 1]);
    expect(layer(1, otherCitation.citationId).props.style.opacity).toBe(0.25);
    expect([1, 2, 3].map(page => outline(layer(page)).props.dashed)).toEqual([false, true, true]);
    expect(floater().props.style.opacity).toBe(1);

    store.set(stateAtom, { type: "previewCitation", citationId: citation.citationId, passagePage: 2 });
    expect([1, 2, 3].map(page => layer(page).props.style.opacity)).toEqual([1, 1, 1]);
    expect([1, 2, 3].map(page => outline(layer(page)).props.dashed)).toEqual([true, false, true]);
    expect(floater().props.style.opacity).toBe(0.25);
    expect(loadedState().ux).toMatchObject({ currentPassagePage: 1 });

    store.set(stateAtom, { type: "previewCitation", citationId: citation.citationId, passagePage: 1 });
    expect(floater().props.style.opacity).toBe(1);
    expect([1, 2, 3].map(page => outline(layer(page)).props.dashed)).toEqual([false, true, true]);

    store.set(stateAtom, { type: "previewCitation", citationId: otherCitation.citationId, passagePage: 1 });
    expect([1, 2, 3].map(page => layer(page).props.style.opacity)).toEqual([0.25, 0.25, 0.25]);
    expect(layer(1, otherCitation.citationId).props.style.opacity).toBe(1);
    expect(floater().props.style.opacity).toBe(1);

    store.set(stateAtom, { type: "previewCitation" });
    expect([1, 2, 3].map(page => layer(page).props.style.opacity)).toEqual([1, 1, 1]);
    expect(floater().props.style.opacity).toBe(1);
  });

  it("changes the current passage directly without changing the source reveal", () => {
    const multiPageCitation: Citation = {
      citationId: "multi-passages",
      documentId: 1,
      excerpt: "multiple passages",
      review: Review.Unreviewed,
      bounds: [
        { pageNumber: 3, polygon: [3, 4, 4, 4, 4, 5, 3, 5] },
        { pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
      ],
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [doc],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [multiPageCitation] }],
      },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, {
      type: "selectCitation",
      citationId: multiPageCitation.citationId,
      pageNumber: 1,
    });
    const revealBefore = loadedState().viewer.sourceReveal;

    store.set(stateAtom, {
      type: "selectCitation",
      citationId: multiPageCitation.citationId,
      pageNumber: 3,
      reveal: false,
    });
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingCitation,
      citationId: multiPageCitation.citationId,
      pageNumber: 3,
      currentPassagePage: 3,
    });
    expect(loadedState().viewer.sourceReveal).toEqual(revealBefore);
  });

  it("limits mounted PDF canvases to the visible page range and one-page buffers", () => {
    const longDocument = { ...doc, pages: 6 };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [longDocument],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{
          questionId: 1,
          text: "Question",
          citations: [{ citationId: "other", documentId: 1, excerpt: "source", review: Review.Unreviewed, bounds }],
        }],
      },
    });
    setPdfMetadata(store, longDocument);

    for (const [firstVisiblePage, lastVisiblePage, expectedMounted] of [
      [1, 3, 4],
      [2, 4, 5],
      [4, 6, 4],
    ]) {
      store.set(stateAtom, {
        type: "setViewportPages",
        documentId: 1,
        activePage: firstVisiblePage,
        firstVisiblePage,
        lastVisiblePage,
      });
      const mountedPages = findElements(renderViewer(), element =>
        element.props.className === "viewer-page"
      );
      expect(mountedPages).toHaveLength(expectedMounted);
      expect(mountedPages.length).toBeLessThanOrEqual(
        lastVisiblePage - firstVisiblePage + 3
      );
    }
  });

  it("keeps raw PDF navigation available but disables citation overlays on page-count mismatch", () => {
    store.set(stateAtom, {
      type: "setPdfPageMetadata",
      documentId: 1,
      pageCount: 3,
      pages: [
        { pageNumber: 1, width: 576, height: 792, rotation: 0 },
        { pageNumber: 2, width: 612, height: 792, rotation: 0 },
        { pageNumber: 3, width: 612, height: 792, rotation: 0 },
      ],
    });
    const tree = renderViewer();
    const alert = findElement(tree, element => element.props.role === "alert");
    expect(alert?.props.children.join("")).toContain(
      "Page count mismatch: the PDF has 3 pages and its analysis has 2."
    );
    expect(findElements(tree, element => element.props.className === "viewer-page"))
      .toHaveLength(2);
    const overlays = findElements(tree, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay"
    );
    expect(overlays.length).toBeGreaterThan(0);
    expect(overlays.every(element =>
      (element.type as (props: typeof element.props) => ReactElement)(element.props) === null
    )).toBe(true);

    const previousUX = loadedState().ux;
    const viewer = findElement(tree, element => element.props.id === "viewer-viewport");
    viewer?.props.onMouseDown(mouse(10, 10));
    expect(loadedState().ux).toEqual(previousUX);
    store.set(stateAtom, { type: "goto", pageNumber: 3 });
    expect(loadedState().viewer.activePage).toBe(3);
  });

  describe("progressive PDF geometry", () => {
    function loadDocument(pageCount: number) {
      const { metadata, questions } = loadedState();
      store = createStore();
      store.set(stateAtom, { type: "loadForm" });
      store.set(stateAtom, {
        type: "loadFormSuccess", questionIndex: 0, docs: [{ ...doc, pages: pageCount }],
        form: { metadata, questions },
      });
    }

    function pdfPage() {
      return { rotate: 0, getViewport: () => ({ width: 576, height: 792 }) };
    }

    function documentElement() {
      const element = findElement(renderViewer(), candidate => !!candidate.props.onLoadSuccess);
      if (!element) throw new Error("Missing PDF document");
      return element;
    }

    it("renders immediately, prioritizes the visible window, and bounds background concurrency", async () => {
      loadDocument(12);
      store.set(stateAtom, { type: "goto", pageNumber: 8 });
      const pending = new Map<number, () => void>();
      let inFlight = 0;
      let maxInFlight = 0;
      const getPage = vi.fn((pageNumber: number) => new Promise<ReturnType<typeof pdfPage>>(resolve => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        pending.set(pageNumber, () => {
          pending.delete(pageNumber);
          inFlight -= 1;
          resolve(pdfPage());
        });
      }));
      const loading = documentElement().props.onLoadSuccess({ numPages: 12, getPage });
      expect(loadedState().viewer.pdfPageCount).toBe(12);
      expect(getPage.mock.calls.map(([page]) => page)).toEqual([7, 8, 9]);
      const tree = renderViewer();
      expect(findElements(tree, element => element.props.className === "viewer-page")
        .map(element => element.props.pageNumber)).toEqual([7, 8, 9]);
      expect(findElements(tree, element => element.type === CitationOverlay)
        .every(element => !element.props.citationInteractionsEnabled)).toBe(true);
      store.set(stateAtom, {
        type: "setViewportPages", documentId: 1,
        activePage: 8, firstVisiblePage: 7, lastVisiblePage: 9,
      });
      pending.get(8)!();
      await vi.waitFor(() => expect(loadedState().viewer.pageGeometry[7]).toEqual({
        pageNumber: 8, width: 576, height: 792, rotation: 0,
      }));
      expect(getPage).toHaveBeenCalledTimes(3);
      expect(loadedState().viewer.visiblePageRange).toEqual({ firstPage: 7, lastPage: 9 });
      pending.get(7)!();
      pending.get(9)!();
      let completed = 3;
      while (completed < 12) {
        await vi.waitFor(() => expect(pending.size).toBeGreaterThan(0));
        const finishPages = Array.from(pending.values());
        completed += finishPages.length;
        finishPages.forEach(finish => finish());
      }
      await loading;
      expect(maxInFlight).toBeLessThanOrEqual(4);
      expect(getPage).toHaveBeenCalledTimes(12);
      expect(new Set(getPage.mock.calls.map(([page]) => page)).size).toBe(12);
      expect(loadedState().viewer.pageGeometry.every(page => page.width === 576)).toBe(true);
      expect(loadedState().viewer).toMatchObject({
        activePage: 8, visiblePageRange: { firstPage: 7, lastPage: 9 },
      });
    });

    it("reports a page geometry failure without blocking other pages", async () => {
      loadDocument(2);
      const error = new Error("Cannot load page");
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await documentElement().props.onLoadSuccess({
          numPages: 2,
          getPage: (page: number) => page === 1 ? Promise.reject(error) : Promise.resolve(pdfPage()),
        });
        expect(log).toHaveBeenCalledWith("Unable to determine geometry for PDF page 1.", error);
        expect(loadedState().viewer.pageGeometry[0]).toMatchObject({
          pageNumber: 1, error: "Unable to determine PDF page 1 dimensions.",
        });
        expect(loadedState().viewer.pageGeometry[1]).toMatchObject({
          pageNumber: 2, width: 576, height: 792,
        });
        expect(findElements(renderViewer(), element => element.props.className === "viewer-page"))
          .toHaveLength(2);
      } finally {
        log.mockRestore();
      }
    });

    it("stops pending geometry publication and further requests after unmount", async () => {
      loadDocument(6);
      const finishPages: Array<() => void> = [];
      const getPage = vi.fn(() => new Promise<ReturnType<typeof pdfPage>>(resolve => {
        finishPages.push(() => resolve(pdfPage()));
      }));
      vi.mocked(useEffect).mockReset();
      const loading = documentElement().props.onLoadSuccess({ numPages: 6, getPage });
      const cleanup = vi.mocked(useEffect).mock.lastCall?.[0]();
      if (typeof cleanup !== "function") throw new Error("Missing PDF load cleanup");
      cleanup();
      finishPages.forEach(finish => finish());
      await loading;
      expect(getPage).toHaveBeenCalledTimes(2);
      expect(loadedState().viewer.pageGeometry.filter(Boolean)).toEqual([]);
    });
  });

  it("continues citations to their next region while page browsing retains citation identity", () => {
    const thirdPageDocument = { ...doc, pages: 3 };
    const citation: Citation = {
      citationId: "continued",
      documentId: 1,
      excerpt: "continued citation",
      review: Review.Unreviewed,
      bounds: [
        { pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
        { pageNumber: 3, polygon: [3, 4, 4, 4, 4, 5, 3, 5] },
      ],
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess",
      questionIndex: 0,
      docs: [thirdPageDocument],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation] }],
      },
    });
    expect(loadedState().viewer.sourceReveal).toEqual({
      kind: "initial", revision: 1, documentId: citation.documentId,
      citationId: citation.citationId, pageNumber: 1,
      polygons: [[1, 1, 2, 1, 2, 2, 1, 2]],
    });
    expect(loadedState().ux).toEqual({
      mode: ApplicationMode.ViewingCitation,
      questionIndex: 0,
      documentId: citation.documentId,
      pageNumber: 1,
      citationId: citation.citationId,
      currentPassagePage: 1,
      largeAnswerPanel: undefined,
    });
    setPdfMetadata(store, thirdPageDocument);
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });

    store.set(stateAtom, { type: "nextPage" });
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingCitation,
      citationId: citation.citationId,
    });
    expect(loadedState().viewer.sourceReveal).toEqual({
      kind: "page",
      pageNumber: 2,
      documentId: 1,
      revision: expect.any(Number),
    });
    store.set(stateAtom, {
      type: "setViewportPages",
      documentId: 1,
      activePage: 2,
      firstVisiblePage: 1,
      lastVisiblePage: 2,
    });

    store.set(stateAtom, { type: "nextCitationPage" });
    expect(loadedState().viewer).toMatchObject({
      activePage: 3,
      visiblePageRange: undefined,
      sourceReveal: {
        pageNumber: 3,
        citationId: citation.citationId,
        polygons: [citation.bounds![1].polygon],
      },
    });
  });

  it("measures and applies a passage reveal only once per revision", () => {
    const pageTop = 200;
    const bottom = 2;
    const adjustment = 63;
    const page = doc.di.analyzeResult.pages[0];
    const document: FormDocument = {
      ...doc,
      pages: 3,
      di: {
        ...doc.di,
        analyzeResult: {
          ...doc.di.analyzeResult,
          pages: [1, 2, 3].map(pageNumber => ({ ...page, pageNumber })),
        },
      },
    };
    const citation: Citation = {
      citationId: "continued", documentId: 1, excerpt: "continued",
      review: Review.Unreviewed,
      bounds: [
        { pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
        { pageNumber: 2, polygon: [1, 1, 2, 1, 2, bottom, 1, bottom] },
        { pageNumber: 3, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
      ],
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [document],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation] }],
      },
    });
    setPdfMetadata(store, document);
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });
    store.set(stateAtom, { type: "nextCitationPage" });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "passage", pageNumber: 2, passageDirection: 1,
    });

    const measureControls = vi.fn(() => ({ top: pageTop + 40, bottom: pageTop + 72 }));
    const measurePage = vi.fn(() => ({ top: pageTop, bottom: pageTop + 792 }));
    const floater = { getBoundingClientRect: measureControls };
    const layer = {
      dataset: { citationId: citation.citationId },
      querySelector: () => floater,
    };
    const slot = {
      getBoundingClientRect: measurePage,
      querySelectorAll: () => [layer],
    };
    const scrollRoot = {
      scrollTop: 1000,
      dispatchEvent: vi.fn(),
      getBoundingClientRect: () => ({ top: 0, bottom: 300 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 100 }) }),
    };
    viewerHookRefs[0].current = {
      parentElement: scrollRoot,
      querySelector: (selector: string) => selector.includes('data-page-number="3"')
        ? { getBoundingClientRect: () => ({ top: 5000, bottom: 5792 }) }
        : selector.includes('data-page-number="1"')
          ? { getBoundingClientRect: () => ({ top: pageTop - 808, bottom: pageTop - 16 }) }
          : slot,
    };
    vi.mocked(useEffect).mockReset();
    renderViewer();
    const reveal = vi.mocked(useEffect).mock.calls[1][0];
    reveal();
    reveal();
    expect(scrollRoot.scrollTop).toBe(1000 + adjustment);
    expect(scrollRoot.dispatchEvent).toHaveBeenCalledOnce();
    expect(scrollRoot.dispatchEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "scroll" }));
    expect(measureControls).toHaveBeenCalledOnce();
    expect(measurePage).toHaveBeenCalledOnce();
  });

  it.each<{ action: Action; from: number; to: number; direction: -1 | 1 }>([
    { action: { type: "nextCitationPage" }, from: 1, to: 2, direction: 1 },
    { action: { type: "prevCitationPage" }, from: 2, to: 1, direction: -1 },
    { action: { type: "setCurrentPassage", citationId: "continued", pageNumber: 2, reveal: true }, from: 1, to: 2, direction: 1 },
    { action: { type: "setCurrentPassage", citationId: "continued", pageNumber: 1, reveal: true }, from: 2, to: 1, direction: -1 },
    { action: { type: "selectCitation", citationId: "continued", pageNumber: 2 }, from: 1, to: 2, direction: 1 },
    { action: { type: "selectCitation", citationId: "continued", pageNumber: 1 }, from: 2, to: 1, direction: -1 },
    { action: { type: "selectCitation", citationId: "continued", pageNumber: 1, focusPassage: true }, from: 2, to: 1, direction: -1 },
  ])("requests a directional passage reveal for $action.type from $from", ({ action, from, to, direction }) => {
    const citation: Citation = {
      citationId: "continued", documentId: 1, excerpt: "continued",
      review: Review.Unreviewed,
      bounds: [
        { pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
        { pageNumber: 2, polygon: [1, 1, 2, 1, 2, 2, 1, 2] },
      ],
    };
    const { metadata, questions } = loadedState();
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], citations: [citation] }] },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });
    expect(loadedState().viewer.sourceReveal?.kind).toBe("citation");
    if (from === 2) {
      store.set(stateAtom, { type: "setCurrentPassage", citationId: citation.citationId, pageNumber: 2 });
    }
    store.set(stateAtom, action);
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: action.type === "selectCitation" && to === 1 ? "citation" : "passage",
      citationId: citation.citationId, pageNumber: to, passageDirection: direction,
    });
  });

  it("requests a passage reveal when clicking another passage of the selected citation", () => {
    const page = doc.di.analyzeResult.pages[0];
    const document: FormDocument = {
      ...doc,
      di: {
        ...doc.di,
        analyzeResult: {
          ...doc.di.analyzeResult,
          pages: [page, { ...page, pageNumber: 2 }],
        },
      },
    };
    const citation: Citation = {
      citationId: "continued", documentId: 1, excerpt: "continued",
      review: Review.Unreviewed,
      bounds: [1, 2].map(pageNumber => ({
        pageNumber, polygon: [1, 1, 2, 1, 2, 2, 1, 2],
      })),
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [document],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation] }],
      },
    });
    setPdfMetadata(store, document);
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });
    const slot = {
      dataset: { pageNumber: "2" },
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
    };
    viewerHookRefs[0].current = { querySelector: () => slot };
    renderViewer().props.onMouseDown({
      clientX: 100, clientY: 100, button: 0,
      target: { closest: () => slot },
    });
    renderViewer().props.onMouseUp();
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "passage", citationId: citation.citationId, pageNumber: 2,
      origin: [{ pageNumber: 1 }],
    });
  });

  it.each([
    { sourceTop: 1, targetTop: 4, direction: 1, adjustment: 79, via: "sidebar" },
    { sourceTop: 4, targetTop: 1, direction: -1, adjustment: -76, via: "sidebar" },
    { sourceTop: 1, targetTop: 4, direction: 1, adjustment: 79, via: "document" },
    { sourceTop: 4, targetTop: 1, direction: -1, adjustment: -76, via: "document" },
    { sourceTop: 4, targetTop: 1, direction: -1, adjustment: -76, via: "keyboard" },
  ])("reveals another citation via $via in direction $direction", ({
    sourceTop, targetTop, direction, adjustment, via,
  }) => {
    const makeCitation = (citationId: string, top: number): Citation => ({
      citationId, documentId: 1, excerpt: citationId, review: Review.Unreviewed,
      bounds: [{ pageNumber: 1, polygon: [1, top, 2, top, 2, top + 1, 1, top + 1] }],
    });
    const source = makeCitation("source", sourceTop);
    const target = makeCitation("target", targetTop);
    target.bounds!.push({ pageNumber: 2, polygon: [1, 1, 2, 1, 2, 2, 1, 2] });
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [source, target] }],
      },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "selectCitation", citationId: source.citationId });
    if (via === "keyboard") {
      store.set(stateAtom, { type: "previewCitation", citationId: source.citationId, passagePage: 1 });
    }

    if (via === "document") {
      const slot = {
        dataset: { pageNumber: "1" },
        getBoundingClientRect: () => ({ left: 0, top: 0 }),
      };
      viewerHookRefs[0].current = { querySelector: () => slot };
      renderViewer().props.onMouseDown({
        clientX: 108, clientY: targetTop * 72 + 10, button: 0,
        target: { closest: () => slot },
      });
      renderViewer().props.onMouseUp();
    } else {
      updateHooks();
      const sidebarDocument = findElement(Sidebar(), element =>
        typeof element.type === "function" && element.type.name === "SidebarDocument");
      if (!sidebarDocument) throw new Error("Missing sidebar document");
      const targetGroup = findElement(renderComponent(sidebarDocument), element =>
        typeof element.type === "function" &&
        element.type.name === "PageGroupHeader" &&
        element.props.citationId === target.citationId);
      if (!targetGroup) throw new Error("Missing target sidebar citation");
      if (via === "keyboard") {
        targetGroup.props.onKeyDown({ key: "Enter", preventDefault: vi.fn() });
      } else {
        targetGroup.props.onClick({ stopPropagation: vi.fn() });
      }
    }

    expect(loadedState().viewer.sourceReveal).toMatchObject({
      citationId: target.citationId, pageNumber: 1,
      kind: "citation", passageDirection: direction,
    });
    updateHooks();
    const overlay = CitationOverlay({
      pageNumber: 1, pageWidth: 576, pageHeight: 792,
      transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
      citationInteractionsEnabled: true,
    });
    const targetLayer = findElement(overlay, element => element.props["data-citation-id"] === target.citationId);
    expect(findElement(targetLayer, element => element.props.id === "floater")).toBeDefined();

    const floater = {
      getBoundingClientRect: () => ({ top: targetTop * 72 - 32, bottom: targetTop * 72 }),
    };
    const layer = { dataset: { citationId: target.citationId }, querySelector: () => floater };
    const slot = {
      getBoundingClientRect: () => ({ top: 0, bottom: 792 }),
      querySelectorAll: () => [layer],
      querySelector: () => ({ focus: vi.fn() }),
    };
    const scrollRoot = {
      scrollTop: 1000,
      dispatchEvent: vi.fn(),
      getBoundingClientRect: () => ({ top: 0, bottom: 300 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 100 }) }),
    };
    viewerHookRefs[0].current = {
      parentElement: scrollRoot,
      querySelector: (selector: string) => selector.includes('data-page-number="2"')
        ? { getBoundingClientRect: () => ({ top: 5000, bottom: 5792 }) }
        : slot,
    };
    vi.mocked(useEffect).mockReset();
    renderViewer();
    vi.mocked(useEffect).mock.calls[1][0]();
    expect(scrollRoot.scrollTop).toBe(1000 + adjustment);
  });

  it("uses page order between citations and no direction across documents", () => {
    const source: Citation = {
      citationId: "source", documentId: 1, excerpt: "source", review: Review.Unreviewed,
      bounds: [{ pageNumber: 1, polygon: [1, 4, 2, 4, 2, 5, 1, 5] }],
    };
    const later: Citation = {
      citationId: "later", documentId: 1, excerpt: "later", review: Review.Unreviewed,
      bounds: [{ pageNumber: 2, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }],
    };
    const otherDocument = { ...later, citationId: "other-document", documentId: 2 };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc, { ...doc, documentId: 2 }],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [source, later, otherDocument] }],
      },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "selectCitation", citationId: source.citationId });
    store.set(stateAtom, { type: "selectCitation", citationId: later.citationId });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "citation", citationId: later.citationId, passageDirection: 1,
    });
    store.set(stateAtom, { type: "selectCitation", citationId: source.citationId });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "citation", passageDirection: -1,
    });
    store.set(stateAtom, { type: "selectCitation", citationId: otherDocument.citationId });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "citation", citationId: otherDocument.citationId, passageDirection: undefined,
    });
  });

  it.each([
    { context: "none", pageTop: 0, adjustment: 124, centered: true, keyboard: false },
    { context: "none", pageTop: 0, adjustment: 124, centered: true, keyboard: true },
    { context: "other-document", pageTop: 0, adjustment: 124, centered: true, keyboard: false },
    // The source's last line and the whole destination cannot both fit, so center.
    { context: "selected", pageTop: 211, adjustment: 335, centered: false, keyboard: false },
    { context: "selected", pageTop: 212, adjustment: 336, centered: false, keyboard: false },
    // Moving down: both fit, so keep the source's last line in view.
    { context: "selected", pageTop: 200, viewportBottom: 358, adjustment: 205, centered: false, keyboard: false },
    { context: "selected", pageTop: 200, viewportBottom: 358, adjustment: 205, centered: false, keyboard: true },
    { context: "selected", pageTop: 200, viewportBottom: 374, adjustment: 205, centered: false, keyboard: false },
    { context: "selected", pageTop: 200, viewportBottom: 357, adjustment: 295.5, centered: false, keyboard: false },
    // Moving up: the same for the source's first line.
    { context: "selected", sourceTop: 7, pageTop: -300, viewportBottom: 387, adjustment: -144, centered: false, keyboard: false },
    { context: "selected", sourceTop: 7, pageTop: -300, viewportBottom: 387, adjustment: -144, centered: false, keyboard: true },
    { context: "selected", sourceTop: 7, pageTop: -300, viewportBottom: 410, adjustment: -160, centered: false, keyboard: false },
    { context: "selected", sourceTop: 7, pageTop: -300, viewportBottom: 386, adjustment: -219, centered: false, keyboard: false },
    // Scrolled away from the source, or with the destination already showing:
    // still bring both into view.
    { context: "selected", pageTop: -100, viewportBottom: 410, adjustment: -95, centered: false, keyboard: false },
    { context: "selected", sourceTop: 7, pageTop: 100, viewportBottom: 410, adjustment: 233, centered: false, keyboard: false },
    // Too tall, with the next passage too far to show: still keep the place.
    { context: "selected", pageTop: 200, viewportBottom: 358, adjustment: 205, centered: false, keyboard: false, farPassage: true },
  ])("reveals a sidebar citation from $context at page top $pageTop (keyboard=$keyboard)", ({
    context, pageTop, adjustment, centered, keyboard, viewportBottom = 300, sourceTop = 1,
    farPassage,
  }) => {
    const source: Citation = {
      citationId: "source", documentId: 1, excerpt: "source", review: Review.Unreviewed,
      bounds: [0, 0.5].map(line => {
        const top = sourceTop + line;
        return { pageNumber: 1, polygon: [1, top, 2, top, 2, top + 0.5, 1, top + 0.5] };
      }),
    };
    const target: Citation = {
      citationId: "target", documentId: context === "other-document" ? 2 : 1,
      excerpt: "target", review: Review.Unreviewed,
      bounds: (farPassage ? [1, 2] : [1]).map(pageNumber => ({
        pageNumber, polygon: [1, 4, 2, 4, 2, 5, 1, 5],
      })),
    };
    const page = doc.di.analyzeResult.pages[0];
    const firstDocument: FormDocument = farPassage
      ? {
          ...doc,
          di: {
            ...doc.di,
            analyzeResult: {
              ...doc.di.analyzeResult,
              pages: [page, { ...page, pageNumber: 2 }],
            },
          },
        }
      : doc;
    const secondDocument = { ...doc, documentId: 2 };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [firstDocument, secondDocument],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [source, target] }],
      },
    });
    setPdfMetadata(store, firstDocument);
    if (context === "none") {
      store.set(stateAtom, { type: "selectCitation" });
    } else {
      store.set(stateAtom, { type: "selectCitation", citationId: source.citationId });
    }

    updateHooks();
    const sidebarDocument = findElement(Sidebar(), element =>
      typeof element.type === "function" &&
      element.type.name === "SidebarDocument" &&
      element.props.group.doc.documentId === target.documentId);
    if (!sidebarDocument) throw new Error("Missing sidebar document");
    const targetGroup = findElement(renderComponent(sidebarDocument), element =>
      typeof element.type === "function" &&
      element.type.name === "PageGroupHeader" &&
      element.props.citationId === target.citationId);
    if (!targetGroup) throw new Error("Missing target sidebar citation");
    if (keyboard) {
      targetGroup.props.onKeyDown({ key: "Enter", preventDefault: vi.fn() });
    } else {
      targetGroup.props.onClick({ stopPropagation: vi.fn() });
    }
    if (context === "other-document") setPdfMetadata(store, secondDocument);
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      citationId: target.citationId,
      kind: "citation",
      placement: centered ? "center" : "contextual",
    });

    const floater = {
      getBoundingClientRect: () => ({ top: pageTop + 256, bottom: pageTop + 288 }),
    };
    const layer = { dataset: { citationId: target.citationId }, querySelector: () => floater };
    const navigationReveal = loadedState().viewer.sourceReveal;
    let viewer: ReactElement;
    const focusPassage = () => {
      const stopPropagation = vi.fn();
      viewer.props.onFocusCapture({ stopPropagation });
      if (stopPropagation.mock.calls.length > 0) return;
      updateHooks();
      const overlay = CitationOverlay({
        pageNumber: 1, pageWidth: 576, pageHeight: 792,
        transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
        citationInteractionsEnabled: true,
      });
      const passageStop = findElement(overlay, element =>
        element.props["data-citation-passage-id"] === `${target.citationId}-1`);
      if (!passageStop) throw new Error("Missing passage focus stop");
      passageStop.props.onFocus();
    };
    const focus = vi.fn(focusPassage);
    const slot = {
      getBoundingClientRect: () => ({ top: pageTop, bottom: pageTop + 792 }),
      querySelectorAll: () => [layer],
      querySelector: () => ({ focus }),
    };
    const scrollRoot = {
      scrollTop: 1000,
      dispatchEvent: vi.fn(),
      getBoundingClientRect: () => ({ top: 0, bottom: viewportBottom }),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 100 }) }),
    };
    viewerHookRefs[0].current = {
      parentElement: scrollRoot,
      querySelector: (selector: string) => selector.includes('data-page-number="2"')
        ? { getBoundingClientRect: () => ({ top: pageTop + 808, bottom: pageTop + 1600 }) }
        : slot,
    };
    vi.mocked(useEffect).mockReset();
    viewer = renderViewer();
    vi.mocked(useEffect).mock.calls[1][0]();
    expect(scrollRoot.scrollTop).toBe(1000 + adjustment);
    if (keyboard) {
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
      expect(loadedState().viewer.sourceReveal).toBe(navigationReveal);
      vi.mocked(useEffect).mockReset();
      viewer = renderViewer();
      vi.mocked(useEffect).mock.calls[1][0]();
      expect(focus).toHaveBeenCalledOnce();
      expect(scrollRoot.scrollTop).toBe(1000 + adjustment);

      focusPassage();
      expect(loadedState().viewer.sourceReveal).toMatchObject({
        kind: "passage", citationId: target.citationId, pageNumber: 1,
        revision: navigationReveal!.revision + 1, passageDirection: undefined,
      });
    }
  });

  it.each([
    { viewportBottom: 1500, targetPage: 1, adjustment: -288 },
    { viewportBottom: 300, targetPage: 1, adjustment: -92 },
    { viewportBottom: 1500, targetPage: 2, adjustment: -288 },
    { viewportBottom: 300, targetPage: 2, adjustment: 716 },
    // Tall enough for the next passage to appear below the destination.
    { viewportBottom: 1000, targetPage: 1, adjustment: -76 },
    // Reselected just off-screen, less than a viewport away.
    { viewportBottom: 300, targetPage: 1, shift: -100, adjustment: -192 },
    // Just off-screen, so centered even though it is less than a viewport away.
    { viewportBottom: 1100, targetPage: 1, shift: 1100, adjustment: 1012 },
    // The chosen passage is off-screen but the whole citation is not.
    { viewportBottom: 1100, targetPage: 1, shift: -100, adjustment: -176 },
    // Partly showing and the whole citation fits, so all of it is shown.
    { viewportBottom: 1100, targetPage: 1, shift: 220, adjustment: 91 },
  ])("reveals citation page $targetPage in a viewport ending at $viewportBottom", ({
    viewportBottom, targetPage, shift = 0, adjustment,
  }) => {
    const page = doc.di.analyzeResult.pages[0];
    const document: FormDocument = {
      ...doc,
      di: {
        ...doc.di,
        analyzeResult: {
          ...doc.di.analyzeResult,
          pages: [page, { ...page, pageNumber: 2 }],
        },
      },
    };
    const citation: Citation = {
      citationId: "multi-page", documentId: 1, excerpt: "multi-page",
      review: Review.Unreviewed,
      bounds: [1, 2].map(pageNumber => ({
        pageNumber, polygon: [1, 1, 2, 1, 2, 2, 1, 2],
      })),
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [document],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [{ questionId: 1, text: "Question", citations: [citation] }],
      },
    });
    setPdfMetadata(store, document);
    store.set(stateAtom, { type: "selectCitation" });
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId, pageNumber: targetPage });
    if (shift) store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });

    const targetPageTop = (targetPage === 1 ? 0 : 808) + shift;
    const floater = {
      getBoundingClientRect: () => ({ top: targetPageTop + 40, bottom: targetPageTop + 72 }),
    };
    const layer = { dataset: { citationId: citation.citationId }, querySelector: () => floater };
    const firstSlot = {
      getBoundingClientRect: () => ({ top: shift, bottom: shift + 792 }),
      querySelectorAll: () => [layer],
    };
    const secondSlot = {
      getBoundingClientRect: () => ({ top: shift + 808, bottom: shift + 1600 }),
      querySelectorAll: () => [layer],
    };
    const scrollRoot = {
      scrollTop: 1000,
      dispatchEvent: vi.fn(),
      getBoundingClientRect: () => ({ top: 0, bottom: viewportBottom }),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 100 }) }),
    };
    viewerHookRefs[0].current = {
      parentElement: scrollRoot,
      querySelector: (selector: string) => selector.includes('data-page-number="2"')
        ? secondSlot
        : firstSlot,
    };
    vi.mocked(useEffect).mockReset();
    renderViewer();
    vi.mocked(useEffect).mock.calls[1][0]();
    expect(scrollRoot.scrollTop).toBe(1000 + adjustment);
  });

  it("uses citation positions when navigating to a citation in another question", () => {
    const citation = (citationId: string, top: number): Citation => ({
      citationId, documentId: 1, excerpt: citationId, review: Review.Unreviewed,
      bounds: [{ pageNumber: 1, polygon: [1, top, 2, top, 2, top + 1, 1, top + 1] }],
    });
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: {
        metadata: { formId: 1, formName: "test", templateName: "test" },
        questions: [
          { questionId: 1, text: "First", citations: [citation("source", 4)] },
          { questionId: 2, text: "Second", answer: "Answer", citations: [citation("target", 1)] },
        ],
      },
    });
    setPdfMetadata(store, doc);
    const origin = getCitationPassages(loadedState());
    store.set(stateAtom, { type: "nextQuestion" });
    expect(loadedState().ux).toEqual({
      mode: ApplicationMode.ViewingCitation,
      questionIndex: 1,
      documentId: 1,
      pageNumber: 1,
      citationId: "target",
      currentPassagePage: 1,
      largeAnswerPanel: true,
    });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "citation", citationId: "target", passageDirection: -1,
      placement: "contextual", origin,
    });
    store.set(stateAtom, { type: "selectCitation" });
    store.set(stateAtom, { type: "selectCitation", citationId: "target" });
    expect(loadedState().ux.largeAnswerPanel).toBe(true);
    store.set(stateAtom, { type: "selectCitation" });
    store.set(stateAtom, { type: "selectCitation", citationId: "target", reviewCitation: true });
    expect(loadedState().ux.largeAnswerPanel).toBeUndefined();
  });

  it("shows the top of the page when browsing to a cited page", () => {
    store.set(stateAtom, { type: "selectCitation", citationId: "other" });
    store.set(stateAtom, { type: "goto", pageNumber: 1 });
    expect(loadedState().ux).toMatchObject({ citationId: "other" });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "page", pageNumber: 1,
    });
  });

  it("keeps raw page navigation available when PDF and analysis page counts differ", () => {
    const citation: Citation = {
      citationId: "continued", documentId: 1, excerpt: "continued",
      review: Review.Unreviewed,
      bounds: [1, 2].map(pageNumber => ({
        pageNumber, polygon: [1, 1, 2, 1, 2, 2, 1, 2],
      })),
    };
    const { metadata, questions } = loadedState();
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], citations: [citation] }] },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "selectCitation", citationId: citation.citationId });
    store.set(stateAtom, {
      type: "setPdfPageMetadata",
      documentId: 1,
      pageCount: 3,
      pages: [1, 2, 3].map(pageNumber => ({
        pageNumber, width: 576, height: 792, rotation: 0,
      })),
    });
    store.set(stateAtom, { type: "goto", pageNumber: 2 });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "page", pageNumber: 2,
    });
  });

  it("returns to the first passage when the selected sidebar citation is clicked", () => {
    const { metadata, questions } = loadedState();
    const citation: Citation = {
      citationId: "continued", documentId: 1, excerpt: "continued",
      review: Review.Unreviewed,
      bounds: [1, 2].map(pageNumber => ({
        pageNumber, polygon: [1, 1, 2, 1, 2, 2, 1, 2],
      })),
    };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], citations: [citation] }] },
    });
    setPdfMetadata(store, doc);
    store.set(stateAtom, { type: "setCurrentPassage", citationId: "continued", pageNumber: 2 });
    updateHooks();
    const header = findElementInComponent(Sidebar(), "SidebarDocument", element =>
      element.props.citationId === "continued")!;
    header.props.onClick({ stopPropagation: vi.fn() });
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "citation", pageNumber: 1, passageDirection: -1,
    });
  });

  it("selects a sidebar citation on keyboard focus, but not on click focus", () => {
    const { metadata, questions } = loadedState();
    const first = questions[0].citations[0];
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], citations: [first, { ...first, citationId: "second" }] }] },
    });
    const focus = (keyboard: boolean) => {
      updateHooks();
      const header = findElementInComponent(Sidebar(), "SidebarDocument", element =>
        element.props.citationId === "second")!;
      renderComponent(header).props.onFocus({ currentTarget: { matches: () => keyboard } });
    };

    focus(false);
    expect(loadedState().ux).toMatchObject({ citationId: "other" });
    focus(true);
    expect(loadedState().ux).toMatchObject({ citationId: "second" });
  });

  it("reverts an optimistic review to the state before the save", () => {
    const previous = loadedState();
    store.set(stateAtom, {
      type: "reviewCitation",
      citationId: "other",
      review: Review.Approved,
    });
    expect(loadedState().questions[0].citations[0].review).toBe(Review.Approved);
    expect(previous.questions[0].citations[0].review).toBe(Review.Unreviewed);

    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncError", error: "Save failed" });
    store.set(stateAtom, { type: "asyncRevert" });

    expect(loadedState()).toEqual(previous);
    expect(loadedState().questions[0].citations[0].review).toBe(Review.Unreviewed);
  });

  it.each(["asyncRevert", "asyncRetry"] as const)("never navigates on review, failure or %s", outcome => {
    const { metadata, questions } = loadedState();
    const first = questions[0].citations[0];
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [doc],
      form: { metadata, questions: [{ ...questions[0], citations: [first, { ...first, citationId: "second" }] }] },
    });
    const selected = loadedState();
    store.set(stateAtom, { type: "reviewCitation", citationId: "second", review: Review.Approved });
    expect(loadedState().ux).toEqual(selected.ux);
    expect(loadedState().viewer).toEqual(selected.viewer);

    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncError", error: "Save failed" });
    store.set(stateAtom, { type: "selectCitation", citationId: "second" });
    const moved = loadedState();
    store.set(stateAtom, { type: outcome });
    if (outcome === "asyncRetry") {
      store.set(stateAtom, { type: "asyncLoading" });
      store.set(stateAtom, { type: "asyncSuccess" });
    }

    expect(loadedState().ux).toEqual(moved.ux);
    expect(loadedState().viewer).toEqual(moved.viewer);
  });

  describe("saved citation resizing", () => {
      let store: ReturnType<typeof createStore>;
      const rect = (left: number, top: number, right: number, bottom: number) =>
        [left, top, right, top, right, bottom, left, bottom];
      const originalBounds = [
        { pageNumber: 1, polygon: rect(2, 1, 3.8, 1.5) },
        { pageNumber: 1, polygon: rect(1, 2, 1.8, 2.5) },
      ];
      const original: Citation = {
        citationId: "saved", documentId: 1, review: Review.Unreviewed,
        excerpt: "Manually edited excerpt", bounds: originalBounds,
      };
      const originalWithBaseline = {
        ...original,
        baseline: { bounds: originalBounds, excerpt: original.excerpt },
      };
      const fixture: FormDocument = {
        ...doc,
        di: {
          ...doc.di,
          analyzeResult: {
            ...doc.di.analyzeResult,
            pages: [{
              pageNumber: 1, width: 8, height: 11, unit: "inch", angle: 0, spans: [], lines: [],
              words: ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"].map((content, i) => ({
                content, polygon: rect(i % 3 + 1, i < 3 ? 1 : 2, i % 3 + 1.8, i < 3 ? 1.5 : 2.5),
                confidence: 1, span: { offset: i * 10, length: content.length },
              })),
              regions: [
                { polygon: [1, 1, 3.8, 1, 3.8, 1.5, 1, 1.5], wordIndices: [0, 2], lineIndices: [0, 0], paragraphIndex: 0 },
                { polygon: [1, 2, 3.8, 2, 3.8, 2.5, 1, 2.5], wordIndices: [3, 5], lineIndices: [1, 1], paragraphIndex: 1 },
              ],
            }],
          },
        },
      };
      const send = (action: Action) => store.set(stateAtom, action);
      function loaded() {
        const state = store.get(stateAtom);
        if (state.formStatus !== FormStatus.Loaded) throw new Error("Form not loaded");
        return state;
      }
      function load(citation = original, document = fixture) {
        store = createStore();
        send({ type: "loadForm" });
        send({
          type: "loadFormSuccess", questionIndex: 0, docs: [document],
          form: {
            metadata: { formId: 1, formName: "test", templateName: "test" },
            questions: [0, 1].map(questionId => ({ questionId, text: "Question", citations: [{ ...citation }] })),
          },
        });
        send({ type: "selectCitation", citationId: citation.citationId });
        setPdfMetadata(store, document);
      }
      function move(x: number, y: number) {
        send({ type: "updateResizeDrag", currentPointerPosition: { x, y } });
      }
      function pending() {
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(2.4, 2.25);
        send({ type: "stopResizeDrag" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
      }
      function finishSave() {
        send({ type: "asyncLoading" });
        send({ type: "asyncSuccess" });
      }
      function unapprove() {
        send({ type: "reviewCitation", citationId: "saved", review: Review.Unreviewed });
        finishSave();
      }
      function viewer() {
        vi.mocked(useState).mockReturnValue([setMouseDown.mock.lastCall?.[0], setMouseDown]);
        vi.mocked(useAppState).mockReturnValue([loaded(), send]);
        vi.mocked(useAppStateValue).mockReturnValue(loaded());
        vi.mocked(useDispatchAppState).mockReturnValue(send);
        queueViewerHookRefs();
        return Viewer();
      }
      function overlay() {
        const element = findElement(viewer(), element =>
          typeof element.type === "function" && element.type.name === "CitationOverlay");
        if (!element) throw new Error("Missing citation overlay");
        const rendered = renderCitationOverlay(element);
        return findElement(rendered, layer =>
          typeof layer.props.className === "string" &&
          layer.props.className.includes("viewer-citation-layer") &&
          !layer.props.className.includes("viewer-citation-unselected")
        ) ?? rendered;
      }
      beforeEach(() => {
        diMock.real = true;
        vi.mocked(useEffect).mockReset();
        load();
      });

      it("derives the selected passages from a resize draft without changing saved bounds", () => {
        const savedPassages = passagesFromBounds(originalBounds);
        expect(getCitationPassages(loaded())).toEqual(savedPassages);
        pending();
        const state = loaded();
        if (state.ux.mode !== ApplicationMode.ResizePending) throw new Error("No resize draft");
        const draftPassages = passagesFromBounds(state.ux.currentBounds);
        expect(draftPassages).not.toEqual(savedPassages);
        expect(getCitationPassages(state)).toEqual(draftPassages);
        expect(state.questions[0].citations[0].bounds).toEqual(originalBounds);
        send({ type: "cancelResize" });
        expect(getCitationPassages(loaded())).toEqual(savedPassages);
        expect(loaded().ux).toEqual({
          mode: ApplicationMode.ViewingCitation,
          questionIndex: state.ux.questionIndex,
          documentId: original.documentId,
          pageNumber: state.ux.pageNumber,
          citationId: original.citationId,
          currentPassagePage: state.ux.pageNumber,
          largeAnswerPanel: state.ux.largeAnswerPanel,
        });
        expect(loaded().viewer).toBe(state.viewer);
      });

      it("keeps a fixed opposite endpoint across repeated and alternate multi-polygon drags", () => {
        expect(loaded().questions[0].citations[0].baseline).toEqual(originalWithBaseline.baseline);
        expect(original.baseline).toBeUndefined();
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizingCitation);
        move(1.4, 1.25);
        expect(loaded().ux).toMatchObject({
          selectedExcerpt: "Alpha Bravo Charlie Delta",
          currentBounds: [
            { pageNumber: 1, polygon: rect(1, 1, 3.8, 1.5) },
            { pageNumber: 1, polygon: rect(1, 2, 1.8, 2.5) },
          ],
        });
        move(3.4, 1.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Charlie Delta" });
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        expect(loaded().ux).toMatchObject({
          selectedExcerpt: "Charlie Delta Echo Foxtrot", originalExcerpt: original.excerpt,
          originalBounds,
        });
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        send({ type: "stopResizeDrag" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
        expect(loaded().asyncState.status).toBe("idle");
      });

      it.each([
        {
          expand: ResizeHandle.End, expanded: [3.4, 2.25], shrink: ResizeHandle.Start,
          outside: [3.4, 2.25], boundary: "Delta Echo Foxtrot",
          inside: [3.4, 1.25], recovered: "Charlie Delta Echo Foxtrot",
        },
        {
          expand: ResizeHandle.Start, expanded: [1.4, 1.25], shrink: ResizeHandle.End,
          outside: [1.4, 1.25], boundary: "Alpha Bravo",
          inside: [3.4, 1.25], recovered: "Alpha Bravo Charlie",
        },
      ])("clamps $shrink at a baseline word across saved resizes", ({
        expand, expanded, shrink, outside, boundary, inside, recovered,
      }) => {
        send({ type: "selectResizeHandle", handle: expand });
        move(expanded[0], expanded[1]);
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        finishSave();
        unapprove();

        send({ type: "selectResizeHandle", handle: shrink });
        move(outside[0], outside[1]);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: boundary });
        move(inside[0], inside[1]);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: recovered });
        move(outside[0], outside[1]);
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        finishSave();
        unapprove();
        send({ type: "selectResizeHandle", handle: shrink });
        move(outside[0], outside[1]);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: boundary });
      });

      it("uses document positions rather than matching word text", () => {
        const repeated = structuredClone(fixture);
        repeated.di.analyzeResult.pages[0].words[5].content = "Bravo";
        load(original, repeated);
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(3.4, 2.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Delta Echo Bravo" });
      });

      it("does not approve a proposal that omits the session baseline", () => {
        pending();
        const state = loaded();
        if (state.ux.mode !== ApplicationMode.ResizePending) throw new Error("Missing resize draft");
        const invalid = {
          ...state,
          ux: {
            ...state.ux,
            currentBounds: [{ pageNumber: 1, polygon: rect(3, 2, 3.8, 2.5) }],
            selectedExcerpt: "Foxtrot",
          },
        };
        const result = appReducer(invalid, { type: "completeResize" });
        if (result.formStatus !== FormStatus.Loaded) throw new Error("Form not loaded");
        expect(result.asyncState.status).toBe("idle");
      });

      it("does not constrain a citation added in this session", () => {
        send({
          type: "setSelectionStart",
          documentId: 1,
          pageNumber: 1,
          start: { x: 2.4, y: 1.25 }, end: { x: 3.4, y: 1.25 },
        });
        send({ type: "endSelection" });
        send({ type: "confirmSelection" });
        finishSave();
        const added = loaded().questions[0].citations[1];
        send({ type: "reviewCitation", citationId: added.citationId, review: Review.Unreviewed });
        finishSave();
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(3.4, 2.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Foxtrot" });
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        expect(loaded().asyncState).toMatchObject({
          status: "pending", event: { type: "updateBounds", excerpt: "Foxtrot" },
        });
      });

      it.each([
        { handle: ResizeHandle.Start, pointer: { x: 5.4, y: 1.25 }, excerpt: "Bravo Charlie Delta Echo Foxtrot" },
        { handle: ResizeHandle.End, pointer: { x: 1.4, y: 3.25 }, excerpt: "Alpha Bravo Charlie Delta Echo" },
      ])("keeps the opposite word fixed for multiline bounds when dragging $handle", ({ handle, pointer, excerpt }) => {
        const multiline = structuredClone(fixture);
        const page = multiline.di.analyzeResult.pages[0];
        const polygons = [
          rect(4, 1, 4.8, 1.5), rect(5, 1, 5.8, 1.5),
          rect(1, 2, 1.8, 2.5), rect(7, 2, 7.8, 2.5),
          rect(1, 3, 1.8, 3.5), rect(2, 3, 2.8, 3.5),
        ];
        page.words.forEach((word, index) => { word.polygon = polygons[index]; });
        page.regions = [{
          polygon: [1, 1, 7.8, 1, 7.8, 3.5, 1, 3.5],
          wordIndices: [0, 5], lineIndices: [0, 2], paragraphIndex: 0,
        }];
        load({ ...original, bounds: [{ pageNumber: 1, polygon: rect(1, 1, 7.8, 3.5) }] }, multiline);
        send({ type: "selectResizeHandle", handle });
        move(pointer.x, pointer.y);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: excerpt });
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle });
        move(pointer.x, pointer.y);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: excerpt });
      });

      it.each(["click", "original", "cancel", "selectCitation", "nextPage", "gotoQuestion", "setSelectionStart"] as const)(
        "discards without changing saved data or emitting events on %s", action => {
          if (action === "click") {
            send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
            send({ type: "stopResizeDrag" });
          } else {
            pending();
            if (action === "original") {
              send({ type: "selectResizeHandle", handle: ResizeHandle.End });
              move(1.4, 2.25);
              send({ type: "stopResizeDrag" });
            } else if (action === "cancel") send({ type: "cancelResize" });
            else if (action === "gotoQuestion") send({ type: action, questionIndex: 1 });
            else if (action === "setSelectionStart") send({
              type: action, documentId: 1, pageNumber: 1,
              start: { x: 1.4, y: 1.25 }, end: { x: 2.4, y: 1.25 },
            });
            else send({ type: action });
          }
          expect(loaded().ux.mode).not.toBe(ApplicationMode.ResizePending);
          expect(loaded().ux.mode).not.toBe(ApplicationMode.ResizingCitation);
          expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
          expect(loaded().asyncState.status).toBe("idle");
        },
      );

      it.each([Review.Approved, Review.Rejected, "invalid"] as const)(
        "rejects ineligible entry for %s", eligibility => {
          const citation = { ...original };
          if (typeof eligibility === "number") citation.review = eligibility;
          else citation.bounds = [{ pageNumber: 1, polygon: [NaN] }];
          load(citation);
          const before = loaded();
          send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
          send({ type: "enterResizingCitationMode" });
          expect(loaded()).toEqual(before);
        },
      );

      it("rejects unresolved endpoints and wordless pages while retaining the last proposal", () => {
        pending();
        send({ type: "goto", pageNumber: 1 });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        const before = loaded();
        move(NaN, 1);
        expect(loaded()).toEqual(before);
        const wordless = structuredClone(fixture);
        wordless.di.analyzeResult.pages[0].words = [];
        load(original, wordless);
        const noWords = loaded();
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        expect(loaded()).toEqual(noWords);
        expect(loaded().asyncState.status).toBe("idle");
        const incomplete = structuredClone(fixture);
        incomplete.di.analyzeResult.pages[0].regions![1].wordIndices = [3, 4];
        for (const handle of [ResizeHandle.Start, ResizeHandle.End]) {
          load(original, incomplete);
          pending();
          send({ type: "selectResizeHandle", handle });
          const previous = loaded();
          move(3.4, 2.25);
          expect(loaded()).toEqual(previous);
        }
      });

      it.each([Review.Unreviewed, Review.Approved, Review.Rejected, "multi-page"] as const)(
        "renders saved handles only when eligible: %s", eligibility => {
          const citation = { ...original };
          if (typeof eligibility === "number") citation.review = eligibility;
          else citation.bounds = [1, 2, 3].map(pageNumber => ({ ...originalBounds[0], pageNumber }));
          load(citation, { ...fixture, pages: eligibility === "multi-page" ? 3 : fixture.pages });
          for (const pageNumber of eligibility === "multi-page" ? [1, 2, 3] : [1]) {
            send({ type: "setCurrentPassage", citationId: "saved", pageNumber });
            vi.mocked(useAppStateValue).mockReturnValue(loaded());
            vi.mocked(useDispatchAppState).mockReturnValue(send);
            const pageOverlay = CitationOverlay({
              pageNumber, pageWidth: 576, pageHeight: 792,
              transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
              citationInteractionsEnabled: true,
            });
            expect(!!findElement(pageOverlay, element => element.props.id === "start-resize"))
              .toBe(eligibility === Review.Unreviewed || (eligibility === "multi-page" && pageNumber === 1));
            expect(!!findElement(pageOverlay, element => element.props.id === "end-resize"))
              .toBe(eligibility === Review.Unreviewed || (eligibility === "multi-page" && pageNumber === 3));
          }
        },
      );

      it.each([
        { page: 1, handle: ResizeHandle.Start, pointer: [3.4, 2.25], excerpt: "Delta Bravo Charlie Bravo Charlie Delta" },
        { page: 3, handle: ResizeHandle.End, pointer: [1.4, 1.25], excerpt: "Bravo Charlie Delta Bravo Charlie Bravo" },
      ])("clamps the outer endpoint on page $page and preserves the other passages", ({ page, handle, pointer, excerpt }) => {
        const document = structuredClone(fixture);
        const source = document.di.analyzeResult.pages[0];
        document.di.analyzeResult.pages = [1, 2, 3].map(pageNumber => ({ ...structuredClone(source), pageNumber }));
        document.pages = 3;
        const multiBounds = [
          ...originalBounds,
          { pageNumber: 2, polygon: rect(2, 1, 3.8, 1.5) },
          ...originalBounds.map(bound => ({ ...bound, pageNumber: 3 })),
        ];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectCitation", citationId: "saved", pageNumber: page });
        send({ type: "selectResizeHandle", handle });
        move(pointer[0], pointer[1]);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: excerpt });
        send({ type: "stopResizeDrag" });
        const draft = loaded().ux;
        if (draft.mode !== ApplicationMode.ResizePending) throw new Error("Missing resize draft");
        expect(draft.currentBounds.filter(bound => bound.pageNumber !== page))
          .toEqual(multiBounds.filter(bound => bound.pageNumber !== page));
        expect(loaded().viewer.sourceReveal).toMatchObject({ kind: "controls", pageNumber: page });
        send({ type: "completeResize" });
        expect(loaded().asyncState).toMatchObject({
          status: "pending", event: { type: "updateBounds", bounds: draft.currentBounds, excerpt, review: Review.Approved },
        });
        finishSave();
        expect(loaded().questions[0].citations[0]).toMatchObject({ bounds: draft.currentBounds, excerpt });
      });

      it("extends both outer passages across saved resizes without adding uncited pages", () => {
        const document = structuredClone(fixture);
        const source = document.di.analyzeResult.pages[0];
        document.di.analyzeResult.pages = [1, 2, 3].map(pageNumber => ({ ...structuredClone(source), pageNumber }));
        document.pages = 3;
        const multiBounds = [...originalBounds, ...originalBounds.map(bound => ({ ...bound, pageNumber: 3 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Alpha Bravo Charlie Delta Bravo Charlie Delta" });
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        finishSave();
        unapprove();
        send({ type: "selectCitation", citationId: "saved", pageNumber: 3 });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Alpha Bravo Charlie Delta Bravo Charlie Delta Echo Foxtrot" });
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        finishSave();
        expect(loaded().questions[0].citations[0].bounds?.map(bound => bound.pageNumber))
          .toEqual([1, 1, 3, 3]);
        unapprove();
        send({ type: "revertSavedResize" });
        expect(loaded().asyncState).toMatchObject({
          status: "pending", event: { bounds: multiBounds, excerpt: original.excerpt, review: Review.Unreviewed },
        });
      });

      it.each(["setCurrentPassage", "selectCitation", "goto"] as const)(
        "keeps a resize draft when navigating to another passage with %s", action => {
        const document = structuredClone(fixture);
        document.di.analyzeResult.pages.push({ ...structuredClone(document.di.analyzeResult.pages[0]), pageNumber: 2 });
        const multiBounds = [...originalBounds, ...originalBounds.map(bound => ({ ...bound, pageNumber: 2 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(3.4, 1.25);
        send({ type: "stopResizeDrag" });
        const draft = loaded().ux;
        if (draft.mode !== ApplicationMode.ResizePending) throw new Error("Missing resize draft");
        if (action === "goto") send({ type: action, pageNumber: 2 });
        else send({ type: action, citationId: "saved", pageNumber: 2 });
        expect(loaded().ux).toMatchObject({
          mode: ApplicationMode.ResizePending, pageNumber: 2, currentPassagePage: 2,
          currentBounds: draft.currentBounds, selectedExcerpt: draft.selectedExcerpt,
        });
        expect(loaded().questions[0].citations[0].bounds).toEqual(multiBounds);
      });

      it.each([1, 3])("resizes both ends in one draft starting on page %s", firstPage => {
        const document = structuredClone(fixture);
        const source = document.di.analyzeResult.pages[0];
        document.di.analyzeResult.pages = [1, 2, 3].map(pageNumber => ({ ...structuredClone(source), pageNumber }));
        document.pages = 3;
        const multiBounds = [...originalBounds, ...originalBounds.map(bound => ({ ...bound, pageNumber: 3 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectCitation", citationId: "saved", pageNumber: firstPage });
        send({ type: "selectResizeHandle", handle: firstPage === 1 ? ResizeHandle.Start : ResizeHandle.End });
        move(firstPage === 1 ? 1.4 : 3.4, firstPage === 1 ? 1.25 : 2.25);
        send({ type: "stopResizeDrag" });
        expect(loaded().asyncState.status).toBe("idle");
        send({ type: "previewCitation", citationId: "saved", passagePage: firstPage === 1 ? 3 : 1 });
        vi.mocked(useAppStateValue).mockReturnValue(loaded());
        vi.mocked(useDispatchAppState).mockReturnValue(send);
        const pageOverlay = CitationOverlay({
          pageNumber: firstPage, pageWidth: 576, pageHeight: 792,
          transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
          citationInteractionsEnabled: true,
        });
        const selectedLayer = findElement(pageOverlay, element => element.props["data-citation-id"] === "saved");
        expect(selectedLayer?.props.className).toContain("resize-draft");
        send({ type: "previewCitation" });
        const control = findElement(pageOverlay, element =>
          typeof element.type === "function" && element.type.name === (firstPage === 1 ? "Next" : "Prev"));
        if (!control) throw new Error("Missing passage navigation");
        renderComponent(control).props.onClick({ stopPropagation: vi.fn() });
        expect(loaded().ux).toMatchObject({
          mode: ApplicationMode.ResizePending, pageNumber: firstPage === 1 ? 3 : 1,
        });
        send({ type: "selectResizeHandle", handle: firstPage === 1 ? ResizeHandle.End : ResizeHandle.Start });
        move(firstPage === 1 ? 3.4 : 1.4, firstPage === 1 ? 2.25 : 1.25);
        send({ type: "stopResizeDrag" });
        const draft = loaded().ux;
        if (draft.mode !== ApplicationMode.ResizePending) throw new Error("Missing resize draft");
        expect(draft.selectedExcerpt).toBe("Alpha Bravo Charlie Delta Bravo Charlie Delta Echo Foxtrot");
        expect(loaded().questions[0].citations[0].bounds).toEqual(multiBounds);
        send({ type: "completeResize" });
        expect(loaded().asyncState).toMatchObject({
          status: "pending", event: { type: "updateBounds", bounds: draft.currentBounds, excerpt: draft.selectedExcerpt, review: Review.Approved },
        });
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Save failed" });
        expect(loaded().ux).toEqual(draft);
        send({ type: "asyncRetry" });
        finishSave();
        expect(loaded().questions[0].citations[0]).toMatchObject({
          bounds: draft.currentBounds, excerpt: draft.selectedExcerpt, review: Review.Approved,
        });
      });

      it("discards the whole draft after both endpoints are restored", () => {
        const document = structuredClone(fixture);
        document.di.analyzeResult.pages.push({ ...structuredClone(document.di.analyzeResult.pages[0]), pageNumber: 2 });
        const nonCanonical = [
          { pageNumber: 1, polygon: rect(1.9, 0.9, 3.9, 1.6) },
          originalBounds[1],
        ];
        const multiBounds = [...nonCanonical, ...nonCanonical.map(bound => ({ ...bound, pageNumber: 2 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        send({ type: "stopResizeDrag" });
        send({ type: "nextCitationPage" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        send({ type: "stopResizeDrag" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(1.4, 2.25);
        send({ type: "stopResizeDrag" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        send({ type: "prevCitationPage" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(2.4, 1.25);
        send({ type: "stopResizeDrag" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
        expect(loaded().questions[0].citations[0].bounds).toEqual(multiBounds);
        expect(loaded().asyncState.status).toBe("idle");
      });

      it("keeps a draft while browsing an uncited page and can revert both edits", () => {
        const document = structuredClone(fixture);
        const source = document.di.analyzeResult.pages[0];
        document.di.analyzeResult.pages = [1, 2, 3].map(pageNumber => ({ ...structuredClone(source), pageNumber }));
        document.pages = 3;
        const multiBounds = [...originalBounds, ...originalBounds.map(bound => ({ ...bound, pageNumber: 3 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        send({ type: "stopResizeDrag" });
        send({ type: "nextPage" });
        expect(loaded().viewer.activePage).toBe(2);
        expect(loaded().ux).toMatchObject({ mode: ApplicationMode.ResizePending, currentPassagePage: 1 });
        send({ type: "nextPage" });
        expect(loaded().ux).toMatchObject({ mode: ApplicationMode.ResizePending, pageNumber: 3 });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        send({ type: "stopResizeDrag" });
        vi.mocked(useAppStateValue).mockReturnValue(loaded());
        vi.mocked(useDispatchAppState).mockReturnValue(send);
        const pageOverlay = CitationOverlay({
          pageNumber: 3, pageWidth: 576, pageHeight: 792,
          transform: { scaleX: 72, scaleY: 72, sourceWidth: 8, sourceHeight: 11 },
          citationInteractionsEnabled: true,
        });
        const revert = findElement(pageOverlay, element =>
          typeof element.type === "function" && element.type.name === "RevertResize");
        if (!revert) throw new Error("Missing revert control");
        renderComponent(revert).props.onClick({ stopPropagation: vi.fn() });
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
        expect(loaded().questions[0].citations[0].bounds).toEqual(multiBounds);
        expect(loaded().asyncState.status).toBe("idle");
      });

      it("approves a two-ended draft from an interior passage without changing that passage", () => {
        const document = structuredClone(fixture);
        const source = document.di.analyzeResult.pages[0];
        document.di.analyzeResult.pages = [1, 2, 3].map(pageNumber => ({ ...structuredClone(source), pageNumber }));
        document.pages = 3;
        const middle = { pageNumber: 2, polygon: rect(2, 1, 3.8, 1.5) };
        const multiBounds = [...originalBounds, middle, ...originalBounds.map(bound => ({ ...bound, pageNumber: 3 }))];
        load({ ...original, bounds: multiBounds }, document);
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        send({ type: "stopResizeDrag" });
        send({ type: "nextCitationPage" });
        send({ type: "nextCitationPage" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(3.4, 2.25);
        send({ type: "stopResizeDrag" });
        send({ type: "prevCitationPage" });
        const draft = loaded().ux;
        if (draft.mode !== ApplicationMode.ResizePending) throw new Error("Missing resize draft");
        expect(draft.currentBounds.filter(bound => bound.pageNumber === 2)).toEqual([middle]);
        const state = loaded();
        const invalid = {
          ...state,
          ux: {
            ...draft,
            currentBounds: draft.currentBounds.map(bound =>
              bound.pageNumber === 2 ? { ...bound, polygon: rect(1, 1, 3.8, 1.5) } : bound),
          },
        };
        const result = appReducer(invalid, { type: "completeResize" });
        if (result.formStatus !== FormStatus.Loaded) throw new Error("Form not loaded");
        expect(result.asyncState.status).toBe("idle");
        send({ type: "completeResize" });
        expect(loaded().asyncState).toMatchObject({ status: "pending", event: { bounds: draft.currentBounds } });
      });

      it("wires handle propagation, mode-specific controls, and outside release cleanup", () => {
        const listeners = new Map<string, () => void>();
        const removeEventListener = vi.fn();
        const cleanups: (() => void)[] = [];
        vi.stubGlobal("window", {
          addEventListener: (name: string, handler: () => void) => listeners.set(name, handler),
          removeEventListener,
        });
        vi.mocked(useEffect).mockImplementation(effect => {
          const cleanup = effect();
          if (cleanup) cleanups.push(cleanup);
        });
        const event = { stopPropagation: vi.fn() };
        expect(overlay().props.className).not.toContain("resize-dragging");
        const handle = findElement(overlay(), element => element.props.id === "end-resize")!;
        handle.props.onMouseDown(event);
        expect(event.stopPropagation).toHaveBeenCalledOnce();
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizingCitation);
        expect(overlay().props.className).toContain("resize-dragging");
        expect(findElement(overlay(), element => element.props["aria-label"] === "Approve resize")).toBeUndefined();
        expect(findElement(overlay(), element => element.props.className === "highlight-svg resize-original-svg")).toBeDefined();
        move(2.4, 2.25);
        listeners.get("mouseup")!();
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        expect(overlay().props.className).not.toContain("resize-dragging");
        const floater = findElement(overlay(), element => element.props.id === "floater")!;
        const buttons = floater.props.children
          .filter((element: ReactElement) => typeof element.type === "function")
          .map(renderComponent)
          .filter((element: ReactElement) => element.type === "button");
        expect(buttons.map((button: ReactElement) => button.props["aria-label"])).toEqual([
          "Approve resize", "Revert resize",
        ]);
        const revert = buttons.find((button: ReactElement) => button.props["aria-label"] === "Revert resize")!;
        expect(revert.props.className).toContain("revert-resize");
        const preview = findElement(overlay(), element => element.props.className === "highlight-svg resize-original-svg")!;
        const proposed = findElement(overlay(), element => element.props.className === "highlight-svg resize-proposed-svg")!;
        expect(preview.props.polygons).toEqual(originalBounds.map(bound => bound.polygon));
        expect(proposed.props.polygons).not.toEqual(preview.props.polygons);
        revert.props.onClick(event);
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
        expect(overlay().props.className).not.toContain("resize-dragging");
        for (const cleanup of cleanups) cleanup();
        expect(removeEventListener).toHaveBeenCalledWith("mouseup", expect.any(Function));
        vi.unstubAllGlobals();
      });

      it("requests a controls-only reveal when a resize needs approval", () => {
        pending();
        expect(loaded().viewer.sourceReveal).toEqual({
          kind: "controls", citationId: "saved", pageNumber: 1,
          documentId: 1, revision: expect.any(Number),
        });
      });

      it("ends a resize drag released over the page", () => {
        const listeners = new Map<string, (event: unknown) => void>();
        vi.stubGlobal("window", {
          addEventListener: (name: string, handler: (event: unknown) => void) => listeners.set(name, handler),
          removeEventListener: vi.fn(),
        });
        class FakeNode {}
        vi.stubGlobal("Node", FakeNode);
        Object.assign(viewerHookRefs[0].current as object, { contains: () => true });
        vi.mocked(useEffect).mockImplementation(effect => { effect(); });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        move(2.4, 2.25);
        viewer();
        listeners.get("mouseup")!({ type: "mouseup", target: new FakeNode() });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        vi.unstubAllGlobals();
      });

      it("preserves inside clicks and cancels outside selection before starting a new drag", () => {
        pending();
        viewer().props.onMouseDown({ clientX: 2.4 * 72, clientY: 1.25 * 72 });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        viewer().props.onMouseDown({ clientX: 0, clientY: 0 });
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingDocument);
        viewer().props.onMouseMove({ clientX: 100, clientY: 100 });
        expect(loaded().ux.mode).toBe(ApplicationMode.SelectingNewCitation);
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
        expect(loaded().asyncState.status).toBe("idle");
      });

      it("sends exactly one combined approval and commits the same citation only on success", async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response("", { status: 200 }));
        vi.stubGlobal("fetch", fetchMock);
        vi.mocked(useEffect).mockImplementation(effect => { effect(); });
        vi.mocked(useRef).mockReturnValue({ current: false });
        useAtomMock.mockImplementation(() => [loaded(), send]);
        send({ type: "completeResize" });
        send({ type: "selectResizeHandle", handle: ResizeHandle.End });
        send({ type: "completeResize" });
        useAsyncStateMachine();
        expect(fetchMock).not.toHaveBeenCalled();
        move(2.4, 2.25);
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        const saving = loaded();
        expect(saving.ux.mode).toBe(ApplicationMode.ResizePending);
        expect(saving.questions[0].citations[0]).toEqual(originalWithBaseline);
        for (const action of [{ type: "completeResize" }, { type: "nextPage" }, { type: "selectCitation" }] as const) {
          send(action);
          expect(loaded()).toEqual(saving);
        }
        useAsyncStateMachine();
        await vi.waitFor(() => expect(loaded().asyncState.status).toBe("idle"));
        expect(fetchMock).toHaveBeenCalledOnce();
        const body = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(body).toEqual([{
          type: "updateBounds", citationId: "saved", creator: "client",
          excerpt: "Bravo Charlie Delta Echo", review: Review.Approved,
          bounds: [
            { pageNumber: 1, polygon: rect(2, 1, 3.8, 1.5) },
            { pageNumber: 1, polygon: rect(1, 2, 2.8, 2.5) },
          ],
        }]);
        expect(loaded().questions[0].citations).toHaveLength(1);
        expect(loaded().viewer.sourceReveal).toEqual(saving.viewer.sourceReveal);
        expect(loaded().questions[0].citations[0]).toEqual({
          ...originalWithBaseline, bounds: body[0].bounds, excerpt: body[0].excerpt, review: Review.Approved,
        });
        expect(loaded().ux).toMatchObject({
          mode: ApplicationMode.ViewingCitation, citationId: "saved", documentId: 1,
        });
        expect(getCitationPassages(loaded())).toEqual(passagesFromBounds(body[0].bounds));
        vi.unstubAllGlobals();
      });

      it("requires reverting to the session baseline before rejecting, even after multiple resizes", () => {
        pending();
        send({ type: "completeResize" });
        finishSave();
        unapprove();
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        send({ type: "stopResizeDrag" });
        send({ type: "completeResize" });
        finishSave();
        unapprove();

        send({ type: "gotoQuestion", questionIndex: 1 });
        send({ type: "gotoQuestion", questionIndex: 0 });
        send({ type: "selectCitation", citationId: "saved" });
        expect(findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "Reject")).toBeUndefined();
        const revert = findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "RevertResize");
        if (!revert) throw new Error("Missing revert control");

        const before = loaded().questions[0].citations[0];
        send({ type: "reviewCitation", citationId: "saved", review: Review.Rejected });
        expect(loaded().questions[0].citations[0]).toEqual(before);
        expect(loaded().asyncState.status).toBe("idle");
        renderComponent(revert).props.onClick({ stopPropagation: vi.fn() });
        expect(loaded().asyncState).toMatchObject({
          status: "pending",
          event: {
            type: "updateBounds", citationId: "saved", bounds: originalBounds,
            excerpt: original.excerpt, review: Review.Unreviewed, creator: "client",
          },
        });
        expect(loaded().questions[0].citations[0]).toEqual(before);
        finishSave();
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
        expect(findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "Reject")).toBeDefined();
        expect(findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "RevertResize")).toBeUndefined();
        send({ type: "reviewCitation", citationId: "saved", review: Review.Rejected });
        expect(loaded().questions[0].citations[0].review).toBe(Review.Rejected);
      });

      it("keeps the saved resize after a failed revert, and retries the same operation", () => {
        pending();
        send({ type: "completeResize" });
        finishSave();
        unapprove();
        const resized = loaded().questions[0].citations[0];
        send({ type: "revertSavedResize" });
        const saving = loaded().asyncState;
        if (saving.status !== "pending") throw new Error("Missing revert event");
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Network failure" });
        send({ type: "errorUpdateBounds", citationId: "saved", questionIndex: 0 });
        expect(loaded().questions[0].citations[0]).toEqual(resized);
        viewer();
        const alert = findElementInComponent(Sidebar(), "AsyncErrorActions",
          element => element.props.role === "alert");
        expect(alert?.props.children.join("")).toContain("Citation revert save failed: Network failure");
        send({ type: "asyncRevert" });
        expect(loaded().questions[0].citations[0]).toEqual(resized);
        expect(loaded().asyncState.status).toBe("idle");
        send({ type: "revertSavedResize" });
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Retryable" });
        send({ type: "asyncRetry" });
        expect(loaded().asyncState).toMatchObject({ status: "pending", event: saving.event });
        finishSave();
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
      });

      it("discards a pending resize while preserving an earlier saved resize", () => {
        pending();
        send({ type: "completeResize" });
        finishSave();
        unapprove();
        const saved = loaded().questions[0].citations[0];
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(1.4, 1.25);
        send({ type: "stopResizeDrag" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ResizePending);
        const preview = findElement(overlay(), element => element.props.className === "highlight-svg resize-original-svg");
        expect(preview?.props.polygons).toEqual(originalBounds.map(bound => bound.polygon));
        const revert = findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "RevertResize");
        if (!revert) throw new Error("Missing revert control");
        renderComponent(revert).props.onClick({ stopPropagation: vi.fn() });
        expect(loaded().asyncState.status).toBe("idle");
        expect(loaded().questions[0].citations[0]).toEqual(saved);
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
      });

      it("does not delete a loaded citation during a resize", () => {
        pending();
        const draft = loaded().ux;
        send({ type: "deleteCitation" });
        expect(loaded().ux).toEqual(draft);
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
        expect(loaded().asyncState.status).toBe("idle");
      });

      it("treats a reloaded citation as the new baseline", () => {
        pending();
        send({ type: "completeResize" });
        finishSave();
        const resized = loaded().questions[0].citations[0];
        load({ ...resized, userAdded: true });
        expect(loaded().questions[0].citations[0].baseline).toEqual({
          bounds: resized.bounds,
          excerpt: resized.excerpt,
        });
        expect(loaded().questions[0].citations[0].userAdded).toBeUndefined();
        unapprove();
        expect(findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "Reject")).toBeDefined();
        expect(findElement(overlay(), element =>
          typeof element.type === "function" && element.type.name === "RevertResize")).toBeUndefined();
        send({ type: "selectResizeHandle", handle: ResizeHandle.Start });
        move(2.4, 2.25);
        expect(loaded().ux).toMatchObject({ selectedExcerpt: "Echo" });
      });

      it("retains a failed draft with a resize alert, retries the same event, and supports two-stage revert", () => {
        pending();
        const draft = loaded().ux;
        send({ type: "completeResize" });
        const saving = loaded().asyncState;
        if (saving.status !== "pending") throw new Error("Missing resize event");
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Resize network failure" });
        send({ type: "errorUpdateBounds", citationId: "saved", questionIndex: 0 });
        expect(loaded().ux).toEqual(draft);
        viewer();
        const alert = findElementInComponent(
          Sidebar(),
          "AsyncErrorActions",
          element => element.props.role === "alert"
        );
        expect(alert?.props.children.join("")).toContain("Citation resize save failed: Resize network failure");
        send({ type: "asyncRetry" });
        expect(loaded().asyncState).toMatchObject({ status: "pending", event: saving.event });
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Still unavailable" });
        send({ type: "asyncRevert" });
        expect(loaded().ux).toEqual(draft);
        expect(loaded().asyncState.status).toBe("idle");
        send({ type: "cancelResize" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
        expect(loaded().questions[0].citations[0]).toEqual(originalWithBaseline);
        pending();
        send({ type: "completeResize" });
        send({ type: "asyncLoading" });
        send({ type: "asyncError", error: "Retryable" });
        send({ type: "asyncRetry" });
        send({ type: "asyncLoading" });
        send({ type: "asyncSuccess" });
        expect(loaded().ux.mode).toBe(ApplicationMode.ViewingCitation);
        expect(loaded().questions[0].citations[0].review).toBe(Review.Approved);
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

  it("keeps question citations outlined while dragging a new selection", () => {
    store.set(stateAtom, { type: "selectCitation" });
    store.set(stateAtom, {
      type: "setSelectionStart", documentId: 1, pageNumber: 1,
      start: { x: 1, y: 1 }, end: { x: 2, y: 2 },
    });
    const viewer = renderViewer();
    const element = findElement(viewer, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay");
    if (!element) throw new Error("Missing citation overlay");
    const overlay = renderCitationOverlay(element);
    const layers = findElements(overlay, layer =>
      typeof layer.props.className === "string" &&
      layer.props.className.includes("viewer-citation-layer")
    );
    expect(layers).toHaveLength(2);
    const draftLayer = layers.find(layer =>
      !layer.props.className.includes("viewer-citation-unselected")
    );
    const existingLayer = layers.find(layer =>
      layer.props.className.includes("viewer-citation-unselected")
    );
    expect(findElement(draftLayer, element => element.props.className === "highlight-svg")?.props.polygons)
      .toEqual([[1, 1, 2, 1, 2, 2, 1, 2]]);
    expect(findElement(existingLayer, element => element.props.className.includes("highlight-svg"))?.props.polygons)
      .toEqual([bounds[0].polygon]);
    expect(findElement(overlay, element => element.props.id === "floater")).toBeUndefined();
    expect(findElement(overlay, element => element.props.id === "start-resize")).toBeDefined();
    expect(draftLayer?.props.className).toContain("resize-dragging");
  });

  it("deletes a pending citation without deleting a saved citation", () => {
    draft();
    const viewer = renderViewer();
    const element = findElement(viewer, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay");
    if (!element) throw new Error("Missing citation overlay");
    const overlay = renderCitationOverlay(element);
    const remove = findElement(overlay, element =>
      typeof element.type === "function" && element.type.name === "Delete");
    if (!remove) throw new Error("Missing delete control");
    const removeElement = remove!;
    const icon = renderComponent(removeElement);
    expect(icon.type).toBe("button");
    expect(icon.props["aria-label"]).toBe("Delete citation");
    icon.props.onClick({ stopPropagation: vi.fn() });
    expect(loadedState().ux.mode).toBe(ApplicationMode.ViewingDocument);
    expect(loadedState().questions[0].citations.map(citation => citation.citationId)).toEqual(["other"]);
    expect(loadedState().asyncState.status).toBe("idle");
  });

  it.each([
    { handle: ResizeHandle.Start, handleId: "start-resize", anchor: { x: 1.8, y: 1.8 } },
    { handle: ResizeHandle.End, handleId: "end-resize", anchor: { x: 1.2, y: 1.2 } },
  ])("keeps the opposite endpoint fixed when resizing pending handle $handle", ({ handleId, anchor }) => {
    draft();
    const viewer = renderViewer();
    const draftElement = findElement(viewer, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay");
    if (!draftElement) throw new Error("Missing pending citation");
    const controls = renderCitationOverlay(draftElement);
    const resizeHandle = findElement(controls, element => element.props.id === handleId);
    if (!resizeHandle) throw new Error(`Missing ${handleId}`);
    const event = { stopPropagation: vi.fn() };
    resizeHandle.props.onMouseDown(event);
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    const ux = loadedState().ux;
    expect(ux.mode).toBe(ApplicationMode.SelectingNewCitation);
    if (ux.mode !== ApplicationMode.SelectingNewCitation) throw new Error("Resize did not start");
    expect(ux.start.x).toBeCloseTo(anchor.x);
    expect(ux.start.y).toBeCloseTo(anchor.y);
  });

  it("saves one approved citation on explicit acceptance and selects it on success", () => {
    draft();
    const viewer = renderViewer();
    const draftElement = findElement(viewer, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay");
    expect(draftElement).toBeDefined();
    const controls = renderCitationOverlay(draftElement!);
    const approve = findElement(controls, element =>
      typeof element.type === "function" && element.type.name === "Approve");
    expect(approve).toBeDefined();
    const approveElement = approve!;
    const accept = renderComponent(approveElement);
    expect(accept.type).toBe("button");
    expect(accept.props["aria-label"]).toBe("Confirm citation");
    expect(accept.props.disabled).toBe(false);
    accept.props.onClick({ stopPropagation: vi.fn() });
    const pending = loadedState().asyncState;
    expect(pending.status).toBe("pending");
    const pendingViewer = renderViewer();
    const pendingOverlayElement = findElement(pendingViewer, element =>
      typeof element.type === "function" && element.type.name === "CitationOverlay");
    if (!pendingOverlayElement) throw new Error("Missing pending citation overlay");
    const pendingOverlay = renderCitationOverlay(pendingOverlayElement);
    const pendingApprove = findElement(pendingOverlay, element =>
      typeof element.type === "function" && element.type.name === "Approve");
    if (!pendingApprove) throw new Error("Missing pending approval control");
    expect(renderComponent(pendingApprove).props.disabled).toBe(true);
    if (pending.status !== "pending") throw new Error("No add event");
    if (pending.event.type !== "addCitation") throw new Error("Unexpected event");
    expect(pending.event).toMatchObject({
      type: "addCitation", review: Review.Approved, excerpt: "draft text",
    });
    expect(loadedState().questions[0].citations).toHaveLength(1);
    store.set(stateAtom, { type: "confirmSelection" });
    expect(loadedState().asyncState).toEqual(pending);
    store.set(stateAtom, { type: "asyncLoading" });
    const saving = loadedState().viewer.sourceReveal;
    store.set(stateAtom, { type: "asyncSuccess" });
    expect(loadedState().viewer.sourceReveal).toEqual(saving);
    expect(loadedState().questions[0].citations).toHaveLength(2);
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingCitation, citationId: pending.event.citationId,
    });
  });

  it.each(["revert", "approve"] as const)("offers accept or revert for a user-added resize: %s", choice => {
    draft();
    store.set(stateAtom, { type: "confirmSelection" });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    const added = loadedState().questions[0].citations[1];
    expect(added.baseline).toBeUndefined();
    store.set(stateAtom, { type: "reviewCitation", citationId: added.citationId, review: Review.Unreviewed });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, { type: "asyncSuccess" });
    store.set(stateAtom, { type: "reviewCitation", citationId: added.citationId, review: Review.Rejected });
    store.set(stateAtom, { type: "revertSavedResize" });
    expect(loadedState().questions[0].citations[1].review).toBe(Review.Unreviewed);
    expect(loadedState().asyncState.status).toBe("idle");
    diMock.real = true;
    store.set(stateAtom, { type: "selectResizeHandle", handle: ResizeHandle.Start });
    store.set(stateAtom, { type: "updateResizeDrag", currentPointerPosition: { x: 1.8, y: 1.8 } });
    store.set(stateAtom, { type: "stopResizeDrag" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.ResizePending);
    const renderOverlay = () => {
      const element = findElement(renderViewer(), element =>
        typeof element.type === "function" && element.type.name === "CitationOverlay");
      if (!element) throw new Error("Missing citation overlay");
      return renderCitationOverlay(element);
    };
    const overlay = renderOverlay();
    const control = findElement(overlay, element =>
      typeof element.type === "function" && element.type.name === (choice === "revert" ? "RevertResize" : "ApproveResize"));
    if (!control) throw new Error("Missing resize control");
    renderComponent(control).props.onClick({ stopPropagation: vi.fn() });
    if (choice === "revert") {
      expect(loadedState().asyncState.status).toBe("idle");
      expect(loadedState().ux.mode).toBe(ApplicationMode.ViewingCitation);
      expect(loadedState().questions[0].citations[1]).toEqual({ ...added, review: Review.Unreviewed });
    } else {
      store.set(stateAtom, { type: "asyncLoading" });
      store.set(stateAtom, { type: "asyncSuccess" });
      expect(loadedState().questions[0].citations[1]).toMatchObject({ review: Review.Approved, userAdded: true });
      expect(loadedState().questions[0].citations[1].baseline).toBeUndefined();
      store.set(stateAtom, { type: "reviewCitation", citationId: added.citationId, review: Review.Unreviewed });
      store.set(stateAtom, { type: "asyncLoading" });
      store.set(stateAtom, { type: "asyncSuccess" });
      const viewed = renderOverlay();
      expect(findElement(viewed, element =>
        typeof element.type === "function" && element.type.name === "Delete")).toBeDefined();
      expect(findElement(viewed, element =>
        typeof element.type === "function" && element.type.name === "RevertResize")).toBeUndefined();
    }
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

  it("keeps the live page render window and geometry when reverting a failed add save", () => {
    const { metadata, questions } = loadedState();
    const longDocument = { ...doc, pages: 6 };
    store = createStore();
    store.set(stateAtom, { type: "loadForm" });
    store.set(stateAtom, {
      type: "loadFormSuccess", questionIndex: 0, docs: [longDocument],
      form: { metadata, questions },
    });
    setPdfMetadata(store, longDocument);
    store.set(stateAtom, {
      type: "setViewportPages", documentId: 1,
      activePage: 1, firstVisiblePage: 1, lastVisiblePage: 1,
    });
    draft();
    const draftState = loadedState();
    store.set(stateAtom, { type: "confirmSelection" });
    store.set(stateAtom, { type: "asyncLoading" });
    store.set(stateAtom, {
      type: "setViewportPages", documentId: 1,
      activePage: 5, firstVisiblePage: 5, lastVisiblePage: 5,
    });
    store.set(stateAtom, {
      type: "setPdfPageMetadata", documentId: 1, pageCount: 6,
      pages: [{ pageNumber: 5, width: 700, height: 900, rotation: 0 }],
    });
    store.set(stateAtom, { type: "asyncError", error: "failed" });
    const liveViewer = loadedState().viewer;
    store.set(stateAtom, { type: "asyncRevert" });
    expect(loadedState().ux).toEqual(draftState.ux);
    expect(loadedState().questions).toEqual(draftState.questions);
    expect(loadedState().asyncState.status).toBe("idle");
    expect(loadedState().viewer).toMatchObject({
      activePage: 5, visiblePageRange: { firstPage: 5, lastPage: 5 },
      sourceReveal: draftState.viewer.sourceReveal,
    });
    expect(loadedState().viewer.pageGeometry).toBe(liveViewer.pageGeometry);
    expect(findElements(renderViewer(), element => element.props.className === "viewer-page")
      .map(element => element.props.pageNumber)).toEqual([4, 5, 6]);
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

  it("previews the hovered citation in place of the draft", () => {
    draft();
    const layers = () => {
      const element = findElement(renderViewer(), element =>
        typeof element.type === "function" && element.type.name === "CitationOverlay")!;
      return findElements(renderCitationOverlay(element), layer => !!layer.props["data-citation-id"])
        .map(layer => [layer.props["data-citation-id"], layer.props.style.opacity]);
    };
    expect(layers()).toEqual([["other", 0.25], ["pending", 1]]);
    store.set(stateAtom, { type: "previewCitation", citationId: "other" });
    expect(layers()).toEqual([["other", 1]]);
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
  });

  it("selects an outline on click but starts a new citation on drag", () => {
    renderViewer().props.onMouseDown(mouse(10, 10));
    renderViewer().props.onMouseUp();
    expect(loadedState().ux).toMatchObject({
      mode: ApplicationMode.ViewingCitation, citationId: "other",
    });
    drag();
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
  });

  it.each([false, true])("starts a citation after holding, but not a quick click (over citation=%s)", overCitation => {
    vi.useFakeTimers();
    try {
      const { metadata, questions } = loadedState();
      const citation = {
        ...questions[0].citations[0],
        bounds: overCitation
          ? [{ pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }]
          : bounds,
      };
      store = createStore();
      store.set(stateAtom, { type: "loadForm" });
      store.set(stateAtom, {
        type: "loadFormSuccess", questionIndex: 0, docs: [doc],
        form: { metadata, questions: [{ ...questions[0], citations: [citation] }] },
      });
      setPdfMetadata(store, doc);
      store.set(stateAtom, { type: "selectCitation" });
      renderViewer().props.onMouseDown(mouse(86, 86));
      renderViewer().props.onMouseUp();
      vi.runAllTimers();
      expect(loadedState().ux.mode).toBe(
        overCitation ? ApplicationMode.ViewingCitation : ApplicationMode.ViewingDocument
      );
      renderViewer().props.onMouseDown(mouse(86, 86));
      vi.advanceTimersByTime(199);
      expect(loadedState().ux.mode).not.toBe(ApplicationMode.SelectingNewCitation);
      vi.advanceTimersByTime(1);
      expect(loadedState().ux.mode).toBe(ApplicationMode.SelectingNewCitation);
      renderViewer().props.onMouseUp();
      expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
    } finally {
      vi.useRealTimers();
    }
  });

  it("discards the draft on a click, but not on empty sidebar selection", () => {
    draft();
    store.set(stateAtom, { type: "selectCitation" });
    expect(loadedState().ux.mode).toBe(ApplicationMode.PendingCitation);
    renderViewer().props.onMouseDown(mouse(300, 300));
    renderViewer().props.onMouseMove(mouse(302, 302));
    renderViewer().props.onMouseUp();
    expect(loadedState().ux.mode).toBe(ApplicationMode.ViewingDocument);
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

  it("renders a separate sidebar control that reveals the draft without discarding it", () => {
    draft();
    const previous = loadedState();
    renderViewer();
    const button = findElementInComponent(
      Sidebar(),
      "SidebarDocument",
      element => element.type === "button" && element.props.className === "pending-citation"
    );
    expect(button).toBeDefined();
    const event = { stopPropagation: vi.fn() };
    button!.props.onClick(event);
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(loadedState().ux).toEqual(previous.ux);
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      citationId: "pending",
      pageNumber: 1,
      polygons: [[1, 1, 2, 1, 2, 2, 1, 2]],
      kind: "passage",
    });
    expect(loadedState().asyncState.status).toBe("idle");
  });

  it("requests a controls-only reveal when a drag creates a draft", () => {
    draft();
    expect(loadedState().viewer.sourceReveal).toMatchObject({
      kind: "controls", citationId: "pending", pageNumber: 1,
    });
  });

  it("reveals the selected citation again instead of deselecting it", () => {
    store.set(stateAtom, { type: "selectCitation", citationId: "other" });
    const previous = loadedState();
    store.set(stateAtom, { type: "selectCitation", citationId: "other" });
    expect(loadedState().ux).toEqual(previous.ux);
    expect(loadedState().viewer.sourceReveal?.revision)
      .toBe(previous.viewer.sourceReveal!.revision + 1);
  });
});

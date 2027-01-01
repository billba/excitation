import { Bounds, DocIntResponse, Point } from "./di";
import type { Passage } from "./Passages";
import type { FormAction, ViewerAction } from "./State";
import type { AnswerAction } from "./state/answers";
import type { AsyncAction } from "./state/async";
import type { CitationReviewAction } from "./state/citation-review";
import type { NavigationAction } from "./state/navigation";
import type { ResizeAction } from "./state/citation-resize";
import type { SelectionAction } from "./state/citation-add";

export type Action =
  | FormAction
  | ViewerAction
  | AnswerAction
  | AsyncAction
  | CitationReviewAction
  | NavigationAction
  | ResizeAction
  | SelectionAction;

export type AsyncIdleState = {
  status: "idle";
};

export type AsyncPendingState = {
  status: "pending";
  prevState: State;
  event: Event;
  onError?: Action;
  uxAtError?: UXState;
};

export type AsyncLoadingState = {
  status: "loading";
  prevState: State;
  event: Event;
  onError?: Action;
  uxAtError?: UXState;
};

export type AsyncErrorState = {
  status: "error";
  prevState: State;
  event: Event;
  onError?: Action;
  error: string;
  uxAtError: UXState;
};

export type AsyncState =
  | AsyncIdleState
  | AsyncPendingState
  | AsyncLoadingState
  | AsyncErrorState;

export enum FormStatus {
  None,
  Loading,
  Error,
  Loaded,
}

// Application modes
export enum ApplicationMode {
  Idle,                  // Renamed from Default
  ViewingDocument,
  ViewingCitation,
  SelectingNewCitation,  // User is actively dragging to create a new citation
  PendingCitation,       // User has completed drag, shown pending citation with accept/delete buttons
  ResizingCitation,
  ResizePending
}

// Enum for citation resize handles
export enum ResizeHandle {
  Start,
  End
}

// Base state properties shared by all modes
export interface BaseUXState {
  questionIndex: number;
  largeAnswerPanel?: true;
}

// Idle mode - no document or page selected
export interface IdleModeState extends BaseUXState {
  mode: ApplicationMode.Idle;
}

// Base state for all modes except Idle - includes document and page
export interface BaseDocumentModeState extends BaseUXState {
  documentId: number;
  pageNumber: number;
}

// Document viewing mode - viewing a PDF document
export interface ViewingDocumentModeState extends BaseDocumentModeState {
  mode: ApplicationMode.ViewingDocument;
}

// Base citation state shared by citation-related modes
export interface BaseCitationModeState extends BaseDocumentModeState {
  citationId: string;
  currentPassagePage: number;
}

// Viewing an existing citation
export interface ViewingCitationModeState extends BaseCitationModeState {
  mode: ApplicationMode.ViewingCitation;
}

// Selecting a new citation area - now a dedicated mode for text selection
export interface SelectingNewCitationModeState extends BaseDocumentModeState {
  mode: ApplicationMode.SelectingNewCitation;
  start: Point;
  excerpt?: string;
  bounds?: Bounds[];
}

export interface PendingCitationModeState extends BaseDocumentModeState {
  mode: ApplicationMode.PendingCitation;
  excerpt: string;
  bounds: Bounds[];
}

// Resizing an existing citation
export interface ResizeDraftState extends BaseCitationModeState {
  originalBounds: Bounds[];
  originalExcerpt: string;
  originalCanonicalBounds: Bounds[];
  currentBounds: Bounds[];
  selectedExcerpt: string;
}

export interface ResizingCitationModeState extends ResizeDraftState {
  mode: ApplicationMode.ResizingCitation;
  activeHandle: ResizeHandle;
  anchor: Point;
}

export interface ResizePendingModeState extends ResizeDraftState {
  mode: ApplicationMode.ResizePending;
}

// Union type of all possible mode states
export type UXState = 
  | IdleModeState 
  | ViewingDocumentModeState 
  | ViewingCitationModeState 
  | SelectingNewCitationModeState
  | PendingCitationModeState
  | ResizingCitationModeState
  | ResizePendingModeState;

export enum Review {
  Unreviewed,
  Approved,
  Rejected,
}

export interface FormDocument {
  diUrl: string;
  name?: string;
  pdfUrl: string;
  documentId: number;
  pages: number;
  di: DocIntResponse;
}

export interface Citation {
  excerpt: string;
  documentId: number;
  review: Review;
  citationId: string;
  bounds?: Bounds[];
  userAdded?: true;
  baseline?: CitationBaseline;
}

export interface CitationBaseline {
  excerpt: string;
  bounds: Bounds[];
}

export interface Question {
  questionId: number;
  prefix?: string;
  text: string;
  citations: Citation[];
  answer?: string;
}

interface CitationRevealTarget {
  pageNumber: number;
  citationId: string;
  polygons?: number[][];
  focusPassageId?: string;
}

interface RevealNavigationContext {
  passageDirection?: -1 | 1;
  origin?: Passage[];
}

export type SourceRevealIntent =
  | { kind: "page"; pageNumber: number }
  | { kind: "controls"; pageNumber: number; citationId: string }
  | (CitationRevealTarget & { kind: "initial" })
  | (CitationRevealTarget & RevealNavigationContext & {
      kind: "citation";
      placement: "center" | "contextual";
    })
  | (CitationRevealTarget & RevealNavigationContext & { kind: "passage" });

export type SourceReveal = SourceRevealIntent & {
  revision: number;
  documentId: number;
};

export interface ViewerState {
  documentId?: number;
  // The citation under the pointer, shown as if it were selected.
  previewCitationId?: string;
  previewPassagePage?: number;
  pdfPageCount?: number;
  documentError?: string;
  pageGeometry: ViewerPageGeometry[];
  activePage?: number;
  visiblePageRange?: {
    firstPage: number;
    lastPage: number;
  };
  sourceReveal?: SourceReveal;
}

export interface ViewerPageGeometry {
  pageNumber: number;
  width: number;
  height: number;
  rotation: number;
  error?: string;
}

export interface FormMetadata {
  templateName: string;
  formName: string;
  formId: number;
}

export interface Form {
  metadata: FormMetadata;
  questions: Question[];
}

export interface LoadForm extends Form {
  documents: FormDocument[];
}

export type LoadedState = {
  formStatus: FormStatus.Loaded;
  ux: UXState;
  asyncState: AsyncState;
  viewer: ViewerState;
  docs: FormDocument[];
} & Form;

export type State =
  | {
    formStatus: FormStatus.None;
  }
  | {
    formStatus: FormStatus.Loading;
  }
  | {
    formStatus: FormStatus.Error;
    error: string;
  }
  | LoadedState;

export type Event =
  | {
    type: "addCitation";
    formId: number;
    questionId: number;
    documentId: number;
    citationId: string;
    excerpt: string;
    bounds: Bounds[];
    review: Review;
    creator: string;
  }
  | {
    type: "updateReview";
    citationId: string;
    review: Review;
    creator: string;
  }
  | {
    type: "updateExcerpt";
    citationId: string;
    excerpt: string;
    creator: string;
  }
  | {
    type: "updateAnswer";
    formId: number;
    questionId: number;
    answer: string;
    creator: string;
  }
  | {
    type: "deleteCitation";
    citationId: string;
    creator: string;
  }
  | {
    type: "updateBounds";
    citationId: string;
    bounds: Bounds[];
    creator: string;
  } & ({ excerpt?: never; review?: never } | { excerpt: string; review: Review });

import { describe, expect, it, vi } from "vitest";
import { FormQuestion } from "./App";
import { useAppStateValue } from "./State";
import { ApplicationMode, FormStatus, type LoadedState } from "./Types";
import { useParams } from "react-router";

vi.mock("react-router", async (importOriginal) => ({
  ...await importOriginal<typeof import("react-router")>(),
  useParams: vi.fn(),
}));
vi.mock("./State", () => ({
  useLoadForm: vi.fn(),
  useAppStateValue: vi.fn(),
  useAsyncStateMachine: vi.fn(),
  useDispatchAppState: vi.fn(),
}));

const loadedState: LoadedState = {
  formStatus: FormStatus.Loaded,
  metadata: { formId: 1, formName: "test", templateName: "test" },
  questions: [{ questionId: 1, text: "Question", citations: [] }],
  ux: { mode: ApplicationMode.Idle, questionIndex: 0 },
  asyncState: { status: "idle" },
  viewer: { width: 1024, height: 768 },
  docs: [],
};

describe("question routes", () => {
  it.each(["-1", "1", "0.5", "invalid"])(
    "shows an error instead of the previous question for index %s",
    (questionId) => {
      vi.mocked(useParams).mockReturnValue({ formId: "1", questionId });
      vi.mocked(useAppStateValue).mockReturnValue(loadedState);
      expect(FormQuestion().props.children).toBe("ERROR: Invalid question index");
    }
  );

  it("shows the invalid-index error from an initial form load", () => {
    vi.mocked(useParams).mockReturnValue({ formId: "1", questionId: "-1" });
    vi.mocked(useAppStateValue).mockReturnValue({
      formStatus: FormStatus.Error,
      error: "Invalid question index",
    });
    expect(FormQuestion().props.children).toEqual(["ERROR: ", "Invalid question index"]);
  });

  it("renders the question for a valid index", () => {
    vi.mocked(useParams).mockReturnValue({ formId: "1", questionId: "0" });
    vi.mocked(useAppStateValue).mockReturnValue(loadedState);
    expect(FormQuestion().type).toBeTypeOf("function");
  });
});

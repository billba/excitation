import { assertEquals, assertRejects } from "@std/assert";
import { dispatchEvent, forms, getClientForm, getClientFormFromBootstrap } from "./excitation.ts";

const bounds = [{ pageNumber: 1, polygon: [1, 1, 2, 1, 2, 2, 1, 2] }];

function fixture() {
  const formId = getClientFormFromBootstrap(0, 0);
  const citation = forms[formId].citations.flat()[0];
  if (!citation?.citationId) throw new Error("Missing bootstrap citation");
  return { formId, citation, citationId: citation.citationId };
}

Deno.test("combined resize persists bounds, excerpt, and approval on the same citation", async () => {
  const { formId, citation, citationId } = fixture();
  const before = structuredClone(citation);
  const count = forms[formId].citations.flat().length;
  await dispatchEvent({
    type: "updateBounds", citationId, bounds,
    excerpt: "Resized excerpt", review: 1, creator: "test",
  });
  const refreshed = getClientForm(formId).questions.flatMap(question => question.citations);
  assertEquals(refreshed.length, count);
  assertEquals(refreshed.find(citation => citation.citationId === citationId), {
    ...before,
    bounds, excerpt: "Resized excerpt", review: 1, citationId,
  });
});

Deno.test("legacy bounds-only updates preserve excerpt and review", async () => {
  const { citation, citationId } = fixture();
  const { excerpt, review } = citation;
  await dispatchEvent({ type: "updateBounds", citationId, bounds, creator: "test" });
  assertEquals(citation.bounds, bounds);
  assertEquals(citation.excerpt, excerpt);
  assertEquals(citation.review, review);
});

Deno.test("missing citations and malformed paired updates are rejected without mutation", async () => {
  await assertRejects(() => dispatchEvent({
    type: "updateBounds", citationId: "missing", bounds,
    excerpt: "Missing", review: 1, creator: "test",
  }), Error, "not found");
  const { citation, citationId } = fixture();
  const before = structuredClone(citation);
  for (const fields of [{ excerpt: "Unpaired" }, { review: 1 }, { excerpt: "Invalid", review: 99 }]) {
    await assertRejects(() => dispatchEvent(JSON.parse(JSON.stringify({
      type: "updateBounds", citationId, bounds, creator: "test", ...fields,
    }))), Error, "require both");
    assertEquals(citation, before);
  }
});

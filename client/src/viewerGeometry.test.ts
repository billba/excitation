import { describe, expect, it } from "vitest";
import type { Bounds, Page } from "./di";
import {
  activePageForViewport,
  citationAtPoint,
  citationVerticalBounds,
  citationTransformForPage,
  pageNumbersInRenderWindow,
  pointOnPage,
  scrollAdjustmentToReveal,
  scrollAdjustmentToCenterCitation,
  scrollAdjustmentToShowNeighbor,
  scrollAdjustmentToRevealPassage,
  validCitationPolygonsForPage,
} from "./viewerGeometry";

const analysisPage: Page = {
  pageNumber: 1,
  angle: 0,
  width: 8.5,
  height: 11,
  unit: "inch",
  words: [],
  lines: [],
  spans: [],
};

describe("citation at a point", () => {
  const box = (left: number, top: number, right: number, bottom: number) =>
    [left, top, right, top, right, bottom, left, bottom];
  const citations = [
    { citationId: "large", polygons: [box(0, 0, 10, 10)] },
    { citationId: "small", polygons: [box(1, 1, 3, 3)] },
  ];

  it("prefers the smallest of overlapping citations", () => {
    expect(citationAtPoint(citations, { x: 2, y: 2 })).toBe("small");
    expect(citationAtPoint(citations, { x: 5, y: 5 })).toBe("large");
    expect(citationAtPoint(citations, { x: 11, y: 5 })).toBeUndefined();
  });
});

describe("viewer page geometry", () => {
  it("returns valid polygons for a page and an empty list for missing bounds", () => {
    const bounds: Bounds[] = [
      { pageNumber: 1, polygon: [0, 0, 10, 0, 10, 10, 0, 10] },
      { pageNumber: 2, polygon: [1, 1, 11, 1, 11, 11, 1, 11] },
      { pageNumber: 1, polygon: [0, 0, 10] },
      { pageNumber: 1, polygon: [0, 0, Number.NaN, 0, 10, 10, 0, 10] },
    ];

    expect(validCitationPolygonsForPage(bounds, 1)).toEqual([
      [0, 0, 10, 0, 10, 10, 0, 10],
    ]);
    expect(validCitationPolygonsForPage(undefined, 1)).toEqual([]);
  });

  it("renders visible pages plus one buffer page on either side", () => {
    expect(pageNumbersInRenderWindow(4, 6, 10)).toEqual([3, 4, 5, 6, 7]);
    expect(pageNumbersInRenderWindow(1, 2, 3)).toEqual([1, 2, 3]);
  });

  it("chooses the page with the greatest visible area and favors earlier ties", () => {
    expect(activePageForViewport([
      { pageNumber: 3, area: 200 },
      { pageNumber: 2, area: 400 },
      { pageNumber: 1, area: 400 },
    ])).toBe(1);
    expect(activePageForViewport([])).toBeUndefined();
  });

  describe("revealing a citation", () => {
    const viewport = { top: 100, bottom: 300 };
    const tallPage = { top: 150, bottom: 750 };
    const reveal = (top: number, bottom: number, page = tallPage) =>
      scrollAdjustmentToReveal({ top, bottom }, page, viewport, 8);

    it("stays put when controls and citation are fully visible", () => {
      expect(reveal(102, 298)).toBe(0);
    });

    describe("centering a citation", () => {
      const viewport = { top: 100, bottom: 300 };

      it("centers the citation while keeping its controls visible", () => {
        expect(scrollAdjustmentToCenterCitation(
          { top: 180, bottom: 243 }, { top: 200, bottom: 240 },
          { top: 180, bottom: 200 }, viewport
        )).toBe(20);
        expect(scrollAdjustmentToCenterCitation(
          { top: 100, bottom: 293 }, { top: 132, bottom: 290 },
          { top: 100, bottom: 132 }, viewport
        )).toBe(0);
      });

      it("prioritizes the controls and citation top if the citation does not fit", () => {
        expect(scrollAdjustmentToCenterCitation(
          { top: 150, bottom: 500 }, { top: 180, bottom: 500 },
          { top: 150, bottom: 180 }, viewport
        )).toBe(50);
        expect(scrollAdjustmentToCenterCitation(
          { top: 150, bottom: 500 }, { top: 150, bottom: 500 },
          { top: 450, bottom: 480 }, viewport
        )).toBe(180);
      });

      it("centers the destination passage when only it fits", () => {
        expect(scrollAdjustmentToCenterCitation(
          { top: 150, bottom: 700 }, { top: 180, bottom: 700 },
          { top: 450, bottom: 480 }, viewport,
          { target: { top: 450, bottom: 540 }, citation: { top: 480, bottom: 540 } }
        )).toBe(310);
      });
    });

    describe("showing a neighboring passage", () => {
      const viewport = { top: 100, bottom: 300 };
      const target = { top: 500, bottom: 600 };
      const show = (top: number, bottom: number) =>
        scrollAdjustmentToShowNeighbor(target, { top, bottom }, viewport, 350, 16);

      it("moves up toward the next passage, keeping room above the destination", () => {
        expect(show(620, 900)).toBe(384);
        expect(show(620, 660)).toBe(376);
        expect(show(620, 630)).toBe(350);
      });

      it("mirrors for the previous passage", () => {
        expect(show(200, 480)).toBe(316);
        expect(show(440, 480)).toBe(324);
      });

      it("stays centered when none of the neighbor can appear", () => {
        expect(show(684, 900)).toBe(350);
        expect(show(0, 416)).toBe(350);
      });
    });

    describe("revealing a passage with directional spacing", () => {
      const viewport = { top: 100, bottom: 300 };
      const reveal = (
        top: number, bottom: number, controlsTop: number, controlsBottom: number, direction: -1 | 1
      ) => scrollAdjustmentToRevealPassage(
        { top, bottom }, { top: controlsTop, bottom: controlsBottom }, viewport, direction, 16
      );

      it("adds space on the side in the direction of travel, even when already visible", () => {
        expect(reveal(180, 295, 180, 200, 1)).toBe(11);
        expect(reveal(105, 220, 105, 125, -1)).toBe(-11);
        expect(reveal(140, 250, 140, 160, 1)).toBe(0);
      });

      it("without a direction, leaves room only on a side that was cut off", () => {
        const revisit = (top: number, bottom: number) => scrollAdjustmentToRevealPassage(
          { top, bottom }, { top, bottom: top + 20 }, viewport, undefined, 16
        );
        expect(revisit(220, 320)).toBe(36);
        expect(revisit(80, 180)).toBe(-36);
        expect(revisit(200, 300)).toBe(0);
      });

      it("reduces spacing to keep a nearly viewport-sized passage fully visible", () => {
        expect(reveal(140, 330, 140, 160, 1)).toBe(40);
        expect(reveal(70, 260, 70, 90, -1)).toBe(-40);
        expect(reveal(140, 340, 140, 160, 1)).toBe(40);
      });

      it("prioritizes controls and the top when the passage is too tall", () => {
        expect(reveal(150, 500, 150, 180, 1)).toBe(50);
        expect(reveal(150, 500, 150, 180, -1)).toBe(50);
        expect(reveal(150, 350, 150, 180, -1)).toBe(50);
        expect(reveal(150, 351, 150, 180, -1)).toBe(50);
        expect(reveal(150, 500, 450, 480, 1)).toBe(180);
        expect(reveal(150, 500, 450, 480, -1)).toBe(180);
      });
    });

    it("scrolls as little as possible without a page", () => {
      const nudge = (top: number, bottom: number) =>
        scrollAdjustmentToReveal({ top, bottom }, undefined, viewport, 8);
      expect(nudge(80, 120)).toBe(-28);
      expect(nudge(290, 320)).toBe(28);
      expect(nudge(102, 142)).toBe(0);
    });

    it("shows the whole page when it fits", () => {
      expect(reveal(450, 470, { top: 400, bottom: 550 })).toBe(292);
    });

    it("shows the top of a tall page when the citation still fits", () => {
      expect(reveal(290, 320)).toBe(42);
    });

    it("scrolls minimally when the page top cannot be shown", () => {
      expect(reveal(500, 540)).toBe(248);
      expect(reveal(80, 120, { top: -400, bottom: 200 })).toBe(-28);
    });

    it("puts the controls at the top when the citation is too tall", () => {
      expect(reveal(150, 600)).toBe(42);
      expect(reveal(500, 900)).toBe(392);
      expect(reveal(40, 500)).toBe(-68);
      expect(reveal(108, 600)).toBe(0);
    });
  });

  it("computes citation bounds across page positions", () => {
    expect(citationVerticalBounds(
      [
        { pageNumber: 1, polygons: [[0, 10, 1, 10, 1, 30, 0, 30]] },
        { pageNumber: 2, polygons: [[0, 20, 1, 20, 1, 50, 0, 50]] },
      ],
      new Map([
        [1, { top: 100, scaleY: 2 }],
        [2, { top: 500, scaleY: 2 }],
      ])
    )).toEqual({ top: 120, bottom: 600 });
  });

  it.each([
    { unit: "inch", width: 8.5, height: 11, scale: 72 },
    { unit: "pixel", width: 612, height: 792, scale: 1 },
  ])("maps $unit citation coordinates to the page dimensions", ({ unit, width, height, scale }) => {
    const page = { ...analysisPage, unit, width, height };
    const transform = citationTransformForPage(
      page,
      { pageNumber: 1, width: 612, height: 792, rotation: 0 },
      612,
      792
    );
    expect(transform).toEqual({
      scaleX: scale,
      scaleY: scale,
      sourceWidth: width,
      sourceHeight: height,
    });
  });

  it("fails closed for unknown units, rotated pages, and mismatched dimensions", () => {
    expect(citationTransformForPage(
      { ...analysisPage, unit: "point" },
      { pageNumber: 1, width: 612, height: 792, rotation: 0 },
      612,
      792
    )).toContain("Unsupported");
    expect(citationTransformForPage(
      analysisPage,
      { pageNumber: 1, width: 792, height: 612, rotation: 90 },
      792,
      612
    )).toContain("Rotated");
    expect(citationTransformForPage(
      analysisPage,
      { pageNumber: 1, width: 612, height: 792, rotation: 0 },
      612,
      700
    )).toContain("do not align");
  });

  it("maps pointer positions into page coordinates and clamps cross-page drags", () => {
    const transform = {
      scaleX: 72,
      scaleY: 72,
      sourceWidth: 8.5,
      sourceHeight: 11,
    };
    expect(pointOnPage(172, 244, { left: 100, top: 100, width: 612, height: 792 }, transform))
      .toEqual({ x: 1, y: 2 });
    expect(pointOnPage(1000, 1000, { left: 100, top: 100, width: 612, height: 792 }, transform, true))
      .toEqual({ x: 8.5, y: 11 });
  });
});

import polygonClipping from "polygon-clipping";

export const multiple = 72;
const outlinePadding = 2 / multiple;

interface HighlightSvgProps {
  polygons: number[][];
  className?: string;
}

export const HighlightSvg = ({ polygons, className }: HighlightSvgProps) => {
  className = className || "highlight-svg";

  const ringToPath = (ring: number[][]) => {
    return (
      ring
        .map(
          (coords, i) =>
            `${i === 0 ? "M" : "L"} ${coords[0] * multiple},${coords[1] * multiple
            }`
        )
        .join(" ") + " Z"
    );
  };
  const pathsForPadding = (padding: number) => {
    const rectangles: [number, number][][][] = polygons.map((poly) => {
      const x1 = poly[0] - padding;
      const y1 = poly[1] - padding;
      const x2 = poly[4] + padding;
      const y2 = poly[5] + padding;
      return [
        [
          [x1, y1],
          [x2, y1],
          [x2, y2],
          [x1, y2],
        ],
      ];
    });
    return polygonClipping.union(rectangles).flatMap((polygon) =>
      polygon.map(ringToPath)
    );
  };
  const areaPaths = pathsForPadding(0);
  const outlinePaths = pathsForPadding(outlinePadding);

  return (
    <svg className={className}>
      <g className="citation-group">
        {/* First render all the fill areas that capture hover events */}
        {areaPaths.map((d, i) => (
          <path
            key={`area-${i}`}
            d={d}
            className="citation-area-highlight"
          />
        ))}
        {/* Then render all the visible outlines */}
        {outlinePaths.map((d, i) => (
          <path
            key={`outline-${i}`}
            d={d}
            className="citation-path-highlight"
            pointerEvents="none"
          />
        ))}
      </g>
    </svg>
  );
};

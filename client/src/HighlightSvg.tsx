import polygonClipping from "polygon-clipping";

export const multiple = 72;

interface HighlightSvgProps {
  polygons: number[][];
  className?: string;
}

export const HighlightSvg = ({ polygons, className }: HighlightSvgProps) => {
  className = className || "highlight-svg";

  const rectsForUnion: [number, number][][][] = polygons.map((poly) => {
    const x1 = poly[0];
    const y1 = poly[1];
    const x2 = poly[4];
    const y2 = poly[5];
    return [
      [
        [x1, y1],
        [x2, y1],
        [x2, y2],
        [x1, y2],
      ],
    ];
  });
  const unioned = polygonClipping.union(rectsForUnion);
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
  const allPaths: string[] = [];
  unioned.forEach((polygon) => {
    polygon.forEach((ring) => {
      allPaths.push(ringToPath(ring));
    });
  });

  return (
    <svg className={className}>
      <g className="citation-group">
        {/* First render all the fill areas that capture hover events */}
        {allPaths.map((d, i) => (
          <path
            key={`area-${i}`}
            d={d}
            className="citation-area-highlight"
          />
        ))}
        {/* Then render all the visible outlines */}
        {allPaths.map((d, i) => (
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

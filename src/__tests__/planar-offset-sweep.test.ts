import { describe, expect, it } from "vitest";
import { parseRelGeo, resolveGeometry } from "@relgeo/core";
import { renderToSVG } from "../index";

describe("planar geometry rendering", () => {
  it("preserves sweep holes in exported and preview SVG", () => {
    const doc = parseRelGeo(`version: 0.5
objects:
  box: { type: rect, size: [10, 10] }
  ring: { type: sweep, of: box, width: 2, side: center, result: { mode: single } }
  copy: { type: clone, of: ring }`);
    const scene = resolveGeometry(doc);
    for (const options of [{}, { physicalMode: true }]) {
      const svg = renderToSVG(scene, options);
      expect(svg.match(/fill-rule="evenodd"/g)).toHaveLength(2);
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
  });
});

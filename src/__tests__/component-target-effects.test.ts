import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileRelGeo } from "@relgeo/core";
import { renderToSVG } from "../index";

describe("component target effects in SVG", () => {
  it("exports the cut in the target while keeping the tool hidden", () => {
    const fixture = fileURLToPath(new URL("../../../fixtures/component-target-effects/clamp.yaml", import.meta.url));
    const scene = compileRelGeo(readFileSync(fixture, "utf8"));
    for (const mode of ["ShadedView", "RenderedView"] as const) {
      const svg = renderToSVG(scene, { mode });
      expect(svg).toContain('fill-rule="evenodd"');
      expect(svg).not.toMatch(/NaN|Infinity/);
      expect(svg).not.toContain("__rg_");
    }
  });
  it("renders both islands of a wall split by a door", () => {
    const fixture = fileURLToPath(new URL("../../../fixtures/component-target-effects/door.yaml", import.meta.url));
    const scene = compileRelGeo(readFileSync(fixture, "utf8"));
    const svg = renderToSVG(scene, { mode: "RenderedView" });
    expect(svg).toContain('id="wall[0]"');
    expect(svg).toContain('id="wall[1]"');
    expect(svg).not.toMatch(/NaN|Infinity/);
  });
});

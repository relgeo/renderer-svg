import { describe, expect, it } from "vitest";
import { renderToSVG } from "../index";

function rectScene(overrides: Record<string, unknown> = {}) {
  return {
    unit: "px",
    objects: {
      plate: { id: "plate", type: "rect", x: 0, y: 0, width: 100, height: 50, meta: {} },
    },
    parameters: {},
    values: {},
    bbox: { x: 0, y: 0, width: 100, height: 50 },
    ...overrides,
  } as any;
}

describe("scene presentation rendering", () => {
  it("keeps physical stroke widths independent of scene and view scale", () => {
    const scene = rectScene({
      unit: "cm",
      scale: "1:4",
      scaleFactor: 0.25,
      objects: {
        plate: { id: "plate", type: "rect", x: 0, y: 0, width: 10, height: 5, meta: { stroke: "black", strokeWidth: "1mm" } },
      },
    });
    const view = {
      id: "detail", target: "plate", scale: "2:1", scaleFactor: 2,
      objects: scene.objects, bbox: { x: 0, y: 0, width: 20, height: 10 },
    };
    scene.views = { detail: view };
    const preview = { mode: "RenderedView", preview: {} } as const;
    expect(renderToSVG(scene, preview)).toContain('stroke-width="0.4"');
    expect(renderToSVG(scene, { ...preview, viewId: "detail" })).toContain('stroke-width="0.05"');
    expect(renderToSVG(scene, { export: { format: "svg" } })).toContain('stroke-width="1mm"');
    expect(renderToSVG(scene, { export: { format: "svg" }, nonScalingStroke: false })).toContain('stroke-width="0.4"');
  });
  it("scales the presentation frame without changing world-space geometry", () => {
    const svg = renderToSVG(rectScene({
      scale: "1:4",
      widthExplicit: false,
      heightExplicit: false,
      padding: 5,
    }));

    expect(svg).toContain('viewBox="0 0 35 22.5"');
    expect(svg).toContain('transform="translate(5, 5) scale(1, 1) translate(0, 0) scale(0.25)"');
    expect(svg).toContain('<rect x="0" y="0" width="100" height="50"');
  });

  it("keeps explicit frame dimensions and renders overflow without clipping", () => {
    const svg = renderToSVG(rectScene({
      width: 40,
      height: 30,
      widthExplicit: true,
      heightExplicit: true,
      alignment: "topLeft",
      padding: 5,
    }));

    expect(svg).toContain('viewBox="0 0 40 30"');
    expect(svg).toContain('overflow="visible"');
    expect(svg).toContain('transform="translate(5, 5) scale(1, 1) translate(0, 0) scale(1)"');
    expect(svg).not.toContain("clipPath");
    expect(svg).toContain('width="100" height="50"');
  });

  it("derives a partial frame dimension from the scaled aspect ratio", () => {
    const svg = renderToSVG(rectScene({
      width: 50,
      widthExplicit: true,
      heightExplicit: false,
      padding: 5,
    }));

    expect(svg).toContain('viewBox="0 0 50 30"');
  });

  it("uses minAutoSize for empty whole-scene content", () => {
    const svg = renderToSVG({
      unit: "px",
      objects: {},
      parameters: {},
      values: {},
      bbox: { x: 0, y: 0, width: 0, height: 0 },
    } as any, { minAutoSize: 24, padding: 10 });

    expect(svg).toContain('viewBox="0 0 44 44"');
  });

  it("uses ExportConfig values only when the DSL did not author them", () => {
    const implicit = rectScene({ scale: "1:1", scaleFactor: 1, scaleExplicit: false, alignmentExplicit: false });
    const fromExport = renderToSVG(implicit, {
      request: {
        export: {
          scale: "1:2",
          frame: { width: 120, height: 90, padding: 5, alignment: "topLeft" },
        },
      },
    });
    expect(fromExport).toContain('viewBox="0 0 120 90"');
    expect(fromExport).toContain("scale(0.5)");
    expect(fromExport).toContain('transform="translate(5, 5) scale(1, 1) translate(0, 0) scale(0.5)"');

    const explicit = rectScene({
      scale: "1:1",
      scaleFactor: 1,
      scaleExplicit: true,
      alignment: "bottomRight",
      alignmentExplicit: true,
      width: 120,
      height: 90,
      widthExplicit: true,
      heightExplicit: true,
    });
    const fromDsl = renderToSVG(explicit, {
      request: {
        export: {
          scale: "1:2",
          frame: { width: 300, height: 200, alignment: "topLeft" },
        },
      },
    });
    expect(fromDsl).toContain('viewBox="0 0 120 90"');
    expect(fromDsl).toContain('transform="translate(0, 20) scale(1, 1) translate(0, 0) scale(1)"');
  });

  it("selects a matching view scale independently and falls back for an unknown view", () => {
    const svg = renderToSVG({
      ...rectScene({ scale: "1:4", scaleFactor: 0.25, padding: 5 }),
      views: {
        detail: {
          id: "detail",
          target: "plate",
          scale: "2:1",
          scaleFactor: 2,
          objects: {
            plate: { id: "plate", type: "rect", x: 0, y: 0, width: 20, height: 10, meta: {} },
          },
          bbox: { x: 0, y: 0, width: 20, height: 10 },
        },
      },
    } as any, { viewId: "detail" });
    const fallback = renderToSVG(rectScene({ scale: "1:4", scaleFactor: 0.25, padding: 5 }), { viewId: "missing" });

    expect(svg).toContain("scale(2)");
    expect(svg).not.toContain("scale(0.25)");
    expect(fallback).toContain("scale(0.25)");
  });

  it("applies nine-point alignment and keeps annotations readable after scaling", () => {
    const svg = renderToSVG({
      ...rectScene({
        scale: 0.5,
        scaleFactor: 0.5,
        width: 100,
        height: 80,
        widthExplicit: true,
        heightExplicit: true,
        alignment: "bottomRight",
        padding: 10,
      }),
      objects: {
        plate: { id: "plate", type: "rect", x: 0, y: 0, width: 20, height: 10, meta: {} },
        note: {
          id: "note",
          type: "annotation",
          text: "Scaled note",
          place: { x: 0, y: 0, width: 20, height: 10 },
          meta: { role: "annotation", fontSize: 8 },
        },
      },
      bbox: { x: 0, y: 0, width: 20, height: 10 },
    } as any);

    expect(svg).toContain('viewBox="0 0 100 80"');
    expect(svg).toContain('transform="translate(80, 65) scale(1, 1) translate(0, 0) scale(0.5)"');
    expect(svg).toContain('font-size="16px"');
  });
});

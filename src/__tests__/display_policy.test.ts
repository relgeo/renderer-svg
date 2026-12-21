import { describe, expect, it } from "vitest";
import {
  SVG_RENDERER_CAPABILITIES,
  SVGRenderError,
  renderToSVG,
} from "../index";

function scene(overrides: Record<string, unknown> = {}): any {
  return {
    unit: "mm",
    scale: "1:4",
    scaleFactor: 0.25,
    objects: {
      authored: {
        id: "authored",
        type: "rect",
        x: 0,
        y: 0,
        width: 20,
        height: 10,
        meta: { stroke: "#123456", fill: "#abcdef", dash: "7 3", strokeWidth: "1mm", visible: true },
      },
      hiddenLine: {
        id: "hiddenLine",
        type: "line",
        x1: 0,
        y1: 5,
        x2: 20,
        y2: 5,
        meta: { role: "hidden", visible: true },
      },
      guide: {
        id: "guide",
        type: "line",
        x1: 0,
        y1: 8,
        x2: 20,
        y2: 8,
        meta: { role: "guide" },
      },
      mark: {
        id: "mark",
        type: "point",
        x: 4,
        y: 4,
        meta: { visible: true, pointShape: "diamond" },
      },
    },
    parameters: {},
    values: {},
    bbox: { x: 0, y: 0, width: 20, height: 10 },
    ...overrides,
  };
}

describe("Plan 17 SVG render/export contract", () => {
  it("declares modes, formats, policies, targets, overlays, and point shapes", () => {
    expect(SVG_RENDERER_CAPABILITIES.modes).toEqual(["Linework", "ShadedView", "RenderedView"]);
    expect(SVG_RENDERER_CAPABILITIES.formats).toEqual(["svg"]);
    expect(SVG_RENDERER_CAPABILITIES.screenSpacePolicies).toEqual(["Static", "Relative"]);
    expect(SVG_RENDERER_CAPABILITIES.physicalPreviewStrokes).toBe(true);
    expect(SVG_RENDERER_CAPABILITIES.authoredPointShapes).toEqual(["dot", "cross", "plus", "circle", "square", "diamond"]);
  });

  it("Linework recolors authored paint while retaining dash and applying screen-space width", () => {
    const svg = renderToSVG(scene(), {
      request: {
        mode: "Linework",
        preview: {
          screenSpace: { policy: "Static", strokeWidth: 3 },
          linework: { color: "#f8fafc", fillOpacity: 0.5 },
        },
      },
    });
    expect(svg).toContain('stroke="#f8fafc"');
    expect(svg).toContain('fill="#f8fafc"');
    expect(svg).toContain('fill-opacity="0.5"');
    expect(svg).toContain('stroke-dasharray="7 3"');
    expect(svg).toContain('stroke-width="3"');
    expect(svg).toContain('vector-effect="non-scaling-stroke"');
    expect(svg).not.toContain('stroke="#123456"');
  });

  it("Linework does not add fill to objects without an authored fill", () => {
    const svg = renderToSVG(scene(), {
      request: {
        mode: "Linework",
        preview: {
          linework: { color: "#f8fafc", fillOpacity: 0.5 },
          visibility: { roles: { guide: true } },
        },
      },
    });

    expect(svg).toMatch(/id="hiddenLine"[^>]*fill="none"/);
    expect(svg).toMatch(/id="guide"[^>]*fill="none"/);
    expect(svg).toMatch(/id="authored"[^>]*fill="#f8fafc"[^>]*fill-opacity="0.5"/);
  });

  it("ShadedView preserves authored color and pattern while sharing screen-space sizing", () => {
    const svg = renderToSVG(scene(), {
      mode: "ShadedView",
      preview: { screenSpace: { policy: "Relative", relativeFactor: 2, minStrokeWidth: 1, maxStrokeWidth: 4 } },
    });
    expect(svg).toContain('stroke="#123456"');
    expect(svg).toContain('fill="#abcdef"');
    expect(svg).toContain('stroke-dasharray="7 3"');
    expect(svg).toContain('stroke-width="2"');
  });

  it("RenderedView applies DSL style before ExportConfig and preserves authored physical stroke", () => {
    const svg = renderToSVG(scene(), {
      export: {
        format: "svg",
        style: { stroke: "red", fill: "yellow", strokeWidth: "9mm" },
        frame: { padding: 0 },
        metadata: { title: "Exported", description: "Stable output" },
      },
    });
    expect(svg).toContain('stroke="#123456"');
    expect(svg).toContain('fill="#abcdef"');
    expect(svg).toContain('stroke-width="1mm"');
    expect(svg).toContain("<title>Exported</title>");
    expect(svg).toContain("<desc>Stable output</desc>");
  });

  it("RenderedView applies fallback stroke width to unstyled final geometry", () => {
    const svg = renderToSVG(scene({
      objects: {
        outline: {
          id: "outline",
          type: "rect",
          x: 0,
          y: 0,
          width: 20,
          height: 10,
          meta: { visible: true },
        },
      },
    }), {
      mode: "RenderedView",
      preview: { renderedStyle: { strokeWidth: 0.7 } },
    });

    expect(svg).toContain('id="outline"');
    // The 0.7 mm fallback is compensated for the 1:4 presentation transform.
    expect(svg).toMatch(/id="outline"[^>]*stroke-width="2\.8"/);
  });

  it("uses one RenderedView point size across point shapes", () => {
    const svg = renderToSVG(scene({
      objects: {
        round: {
          id: "round",
          type: "point",
          x: 5,
          y: 5,
          meta: { pointShape: "circle", visible: true },
        },
        cross: {
          id: "cross",
          type: "point",
          x: 10,
          y: 5,
          meta: { pointShape: "cross", visible: true },
        },
      },
    }), {
      mode: "RenderedView",
      preview: { renderedStyle: { pointSize: 4, markerSize: 30 } },
    });

    expect(svg).toMatch(/<circle[^>]*cx="5"[^>]*cy="5" r="8"[^>]*id="round"/);
    expect(svg).toMatch(/<path[^>]*d="M 2 -3 L 18 13 M 18 -3 L 2 13"[^>]*id="cross"/);
  });

  it("uses Marker size for annotation leader dots and Arrowhead size for arrowheads", () => {
    const svg = renderToSVG(scene({
      scale: "1:1",
      scaleFactor: 1,
      objects: {
        note: {
          id: "note",
          type: "annotation",
          text: "Note",
          leader: { from: { x: 5, y: 5 }, to: { x: 20, y: 5 } },
          meta: { visible: true },
        },
      },
    }), {
      mode: "RenderedView",
      preview: { renderedStyle: { markerSize: 6, arrowheadSize: 12 } },
    });

    expect(svg).toContain('<circle cx="5" cy="5" r="3"');
    expect(svg).toContain('M 5 5 L 17 1 L 17 9 Z');
  });

  it("uses work-view Marker size for annotation leader dots independent of zoom", () => {
    const svg = renderToSVG(scene({
      objects: {
        note: {
          id: "note",
          type: "annotation",
          text: "Note",
          leader: { from: { x: 5, y: 5 }, to: { x: 20, y: 5 } },
          meta: { visible: true },
        },
      },
    }), {
      mode: "Linework",
      preview: { screenSpace: { markerSize: 10 } },
    });

    expect(svg).toContain('<circle data-screen-space-size="marker" cx="5" cy="5" r="5"');
  });

  it("uses configured arrowhead size only for work preview", () => {
    const dimensionScene = scene({
      objects: {
        dim: {
          id: "dim",
          type: "dimension",
          kind: "linear",
          from: { x: 0, y: 0 },
          to: { x: 20, y: 0 },
          offset: 5,
          text: "20mm",
          meta: { role: "dimension" },
        },
      },
    });
    const preview = renderToSVG(dimensionScene, {
      mode: "Linework",
      preview: { screenSpace: { arrowheadSize: 12 } },
    });
    const output = renderToSVG(dimensionScene, { mode: "RenderedView" });

    expect(preview.match(/data-screen-space-size="arrowhead"/g)).toHaveLength(2);
    expect(output).not.toContain('data-screen-space-size="arrowhead"');
  });

  it("uses configured screen-space text and linework color for dimension and annotation labels", () => {
    const drawing = scene({
      objects: {
        dim: {
          id: "dim",
          type: "dimension",
          kind: "linear",
          from: { x: 0, y: 0 },
          to: { x: 20, y: 0 },
          offset: 5,
          text: "20mm",
          meta: { role: "dimension", fontSize: 99, fill: "none" },
        },
        note: {
          id: "note",
          type: "annotation",
          leader: { from: { x: 20, y: 0 }, to: { x: 30, y: 5 } },
          text: "Check edge",
          meta: { role: "annotation", fontSize: 99, fill: "none" },
        },
      },
    });
    const preview = renderToSVG(drawing, {
      mode: "Linework",
      preview: {
        screenSpace: { nonObjectTextSize: 18 },
        linework: { color: "#ff0000" },
      },
    });
    const exported = renderToSVG(drawing, { mode: "RenderedView" });

    expect(preview.match(/data-screen-space-size="text"/g)).toHaveLength(2);
    expect(preview.match(/font-size="18px"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(preview.match(/fill="#ff0000"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(exported).not.toContain('data-screen-space-size="text"');
    // The exported physical layout compensates for the scene's 1:4 scale in
    // source coordinates, preserving the authored 99-unit physical text size.
    expect(exported).toContain('font-size="396px"');
  });

  it("uses configured screen-space size for renderer anchors and labels", () => {
    const svg = renderToSVG(scene(), {
      mode: "Linework",
      preview: { screenSpace: { markerSize: 10, nonObjectTextSize: 18 }, linework: { color: "#ff0000" } },
      showAnchors: true,
      showLabels: true,
    });

    expect(svg).toContain('data-screen-space-size="marker"');
    const markerRadius = Number(
      svg.match(/data-screen-space-size="marker"[^>]*\br="([^"]+)"/)?.[1],
    );
    // Screen-space markers are tagged for browser compensation, so their
    // source-space radius stays at half the configured CSS-pixel diameter.
    expect(markerRadius).toBe(5);
    expect(svg).toContain('data-screen-space-size="text"');
    const textSize = Number(svg.match(/data-screen-space-size="text"[^>]*font-size="([^"]+)px"/)?.[1]);
    expect(textSize).toBe(18);
    expect(svg).toContain('font-size="18px" fill="#ff0000"');
  });

  it("explicit DSL visibility wins over role configuration, while hidden remains a line", () => {
    const svg = renderToSVG(scene({
      objects: {
        forced: { id: "forced", type: "line", x1: 0, y1: 0, x2: 20, y2: 0, meta: { role: "guide", visible: true } },
        suppressed: { id: "suppressed", type: "line", x1: 0, y1: 1, x2: 20, y2: 1, meta: { role: "final", visible: false } },
        hiddenLine: { id: "hiddenLine", type: "line", x1: 0, y1: 2, x2: 20, y2: 2, meta: { role: "hidden" } },
      },
    }), {
      exportConfig: { visibility: { roles: { guide: false, hidden: true } } },
    });
    expect(svg).toContain('id="forced"');
    expect(svg).not.toContain('id="suppressed"');
    expect(svg).toContain('id="hiddenLine"');
    expect(svg).toContain('stroke-dasharray="6, 4"');
  });

  it("renders every authored pointShape distinctly and keeps it separate from overlays", () => {
    for (const shape of ["dot", "cross", "plus", "circle", "square", "diamond"] as const) {
      const svg = renderToSVG({
        ...scene({
          scale: undefined,
          scaleFactor: undefined,
          objects: { mark: { id: "mark", type: "point", x: 5, y: 5, meta: { visible: true, pointShape: shape } } },
          bbox: { x: 5, y: 5, width: 0, height: 0 },
        }),
      }, { mode: "RenderedView", preview: { visibility: { overlays: { anchors: false } } } });
      expect(svg).toContain('id="mark"');
      expect(svg).not.toContain('class="role-anchor"');
    }
  });

  it("rejects unsupported format before producing any partial SVG", () => {
    expect(() => renderToSVG(scene(), { export: { format: "pdf" } })).toThrowError(
      expect.objectContaining<Partial<SVGRenderError>>({ code: "UNSUPPORTED_EXPORT_FORMAT" }),
    );
  });

  it("is deterministic and does not read theme or zoom from the scene", () => {
    const base = scene({ theme: "dark", zoom: 2 });
    const first = renderToSVG(base, { mode: "RenderedView" });
    const second = renderToSVG({ ...base, theme: "light", zoom: 0.2 }, { mode: "RenderedView" });
    expect(first).toBe(second);
  });
});

import type { ResolvedObject, ResolvedScene, TechnicalRole } from "@relgeo/geometry";
import type { RenderOptions } from "./types";

export const SVG_RENDERER_CAPABILITIES = {
  backend: "@relgeo/renderer-svg",
  compatibilityLine: "0.5",
  modes: ["Linework", "ShadedView", "RenderedView"] as const,
  formats: ["svg"] as const,
  screenSpacePolicies: ["Static", "Relative"] as const,
  physicalPreviewStrokes: true,
  targets: ["scene", "view", "sheet"] as const,
  overlays: ["anchors", "labels", "bounds", "diagnostics"] as const,
  authoredPointShapes: ["dot", "cross", "plus", "circle", "square", "diamond"] as const,
} as const;

export function getSVGRendererCapabilities() {
  return SVG_RENDERER_CAPABILITIES;
}

export type RenderMode = typeof SVG_RENDERER_CAPABILITIES.modes[number];
export type ScreenSpacePolicyName = typeof SVG_RENDERER_CAPABILITIES.screenSpacePolicies[number];
export type PointShape = typeof SVG_RENDERER_CAPABILITIES.authoredPointShapes[number];
export type TriState = boolean | null;

export interface ScreenSpaceConfig {
  policy?: ScreenSpacePolicyName;
  strokeWidth?: number;
  helperStrokeWidth?: number;
  pointSize?: number;
  arrowheadSize?: number;
  markerSize?: number;
  nonObjectTextSize?: number;
  relativeFactor?: number;
  minStrokeWidth?: number;
  maxStrokeWidth?: number;
}

export interface VisibilityConfig {
  roles?: Partial<Record<TechnicalRole | string, TriState>>;
  overlays?: {
    enabled?: boolean;
    anchors?: boolean;
    labels?: boolean;
    bounds?: boolean;
    diagnostics?: boolean;
  };
}

export interface PreviewConfig {
  mode?: Extract<RenderMode, "Linework" | "ShadedView" | "RenderedView">;
  screenSpace?: ScreenSpaceConfig;
  visibility?: VisibilityConfig;
  /** RenderedView fallback style shared by the on-screen result preview. */
  renderedStyle?: NonNullable<ExportConfig["style"]>;
  linework?: {
    color?: string;
    fillOpacity?: number;
  };
  target?: {
    viewId?: string;
    sheetId?: string;
  };
  frame?: {
    width?: number;
    height?: number;
    padding?: number;
    minAutoSize?: number;
    alignment?: string;
  };
}

export interface ExportConfig {
  format?: "svg" | string;
  target?: {
    viewId?: string;
    sheetId?: string;
  };
  frame?: {
    width?: number;
    height?: number;
    padding?: number;
    minAutoSize?: number;
    alignment?: string;
  };
  scale?: string | number;
  visibility?: VisibilityConfig;
  style?: {
    stroke?: string;
    fill?: string;
    opacity?: number;
    /** Fallback physical output widths and symbol sizes are expressed in mm. */
    strokeWidth?: number | string;
    helperStrokeWidth?: number | string;
    pointSize?: number | string;
    arrowheadSize?: number | string;
    markerSize?: number | string;
    dash?: string;
    /** Typography fallback is expressed in CSS px at the renderer boundary. */
    fontSize?: number | string;
  };
  metadata?: {
    title?: string;
    description?: string;
  };
  /** Optional page fill; omitted means transparent SVG background. */
  background?: string;
}

export interface RenderRequest {
  mode?: RenderMode;
  preview?: PreviewConfig;
  export?: ExportConfig;
}

export interface ResolvedRenderPolicy {
  mode: RenderMode;
  preview: boolean;
  screenSpace: Required<Pick<ScreenSpaceConfig, "policy" | "strokeWidth" | "helperStrokeWidth" | "pointSize" | "arrowheadSize" | "markerSize" | "nonObjectTextSize" | "relativeFactor" | "minStrokeWidth" | "maxStrokeWidth">>;
  visibility: VisibilityConfig;
  linework: Required<Pick<NonNullable<PreviewConfig["linework"]>, "color" | "fillOpacity">>;
  exportStyle: NonNullable<ExportConfig["style"]>;
  overlayEnabled: boolean;
}

export interface InternalRenderOptions extends RenderOptions {
  __policy?: ResolvedRenderPolicy;
  __viewScale?: number;
  __physicalPreview?: boolean;
  __export?: boolean;
  __background?: string;
}

const DEFAULT_SCREEN_SPACE = {
  policy: "Static" as ScreenSpacePolicyName,
  strokeWidth: 2,
  helperStrokeWidth: 1,
  pointSize: 4,
  arrowheadSize: 8,
  markerSize: 5,
  nonObjectTextSize: 12,
  relativeFactor: 1,
  minStrokeWidth: 0.5,
  maxStrokeWidth: 12,
};

const DEFAULT_LINEWORK = {
  color: "#1f2937",
  fillOpacity: 0.5,
};

function finitePositive(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}

function finiteOpacity(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

function validateRecord(value: unknown, label: string): void {
  if (value !== undefined && (!value || typeof value !== "object" || Array.isArray(value))) {
    throw new Error(`${label} must be an object`);
  }
}

export function validateRenderRequest(request: RenderRequest): void {
  if (request.mode !== undefined && !SVG_RENDERER_CAPABILITIES.modes.includes(request.mode)) {
    throw new Error(`Unsupported render mode "${String(request.mode)}"`);
  }
  validateRecord(request.preview, "PreviewConfig");
  validateRecord(request.export, "ExportConfig");
  if (request.export?.format !== undefined && request.export.format !== "svg") {
    throw new Error(`Unsupported export format "${request.export.format}"; supported formats: svg`);
  }
  const outputStyle = request.export?.style ?? request.preview?.renderedStyle;
  for (const key of ["strokeWidth", "helperStrokeWidth", "pointSize", "arrowheadSize", "markerSize", "fontSize"] as const) {
    const value = outputStyle?.[key];
    if (value === undefined) continue;
    const parsed = typeof value === "number" ? value : Number.parseFloat(value);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new Error(`RenderedView style.${key} must be a finite positive number`);
    }
  }
  const outputOpacity = outputStyle?.opacity;
  if (outputOpacity !== undefined && (!Number.isFinite(outputOpacity) || outputOpacity < 0 || outputOpacity > 1)) {
    throw new Error("RenderedView style.opacity must be between 0 and 1");
  }
  const policy = request.preview?.screenSpace?.policy;
  if (policy !== undefined && !SVG_RENDERER_CAPABILITIES.screenSpacePolicies.includes(policy)) {
    throw new Error(`Unsupported screen-space policy "${String(policy)}"`);
  }
  const screenSpace = request.preview?.screenSpace;
  for (const key of ["strokeWidth", "helperStrokeWidth", "pointSize", "arrowheadSize", "markerSize", "nonObjectTextSize", "relativeFactor", "minStrokeWidth", "maxStrokeWidth"] as const) {
    const value = screenSpace?.[key];
    if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
      throw new Error(`PreviewConfig screenSpace.${key} must be a finite positive number`);
    }
  }
  if (screenSpace?.maxStrokeWidth !== undefined && screenSpace.minStrokeWidth !== undefined && screenSpace.maxStrokeWidth < screenSpace.minStrokeWidth) {
    throw new Error("PreviewConfig screenSpace maxStrokeWidth must be >= minStrokeWidth");
  }
  const fillOpacity = request.preview?.linework?.fillOpacity;
  if (fillOpacity !== undefined && (!Number.isFinite(fillOpacity) || fillOpacity < 0 || fillOpacity > 1)) {
    throw new Error("PreviewConfig linework.fillOpacity must be between 0 and 1");
  }
  for (const [role, value] of Object.entries(request.preview?.visibility?.roles ?? request.export?.visibility?.roles ?? {})) {
    if (value !== null && typeof value !== "boolean") throw new Error(`Visibility override for role "${role}" must be true, false, or null`);
  }
  for (const [label, value] of Object.entries(request.export?.frame ?? {})) {
    if (["width", "height", "padding", "minAutoSize"].includes(label) && value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value < 0)) {
      throw new Error(`ExportConfig frame.${label} must be a finite non-negative number`);
    }
  }
}

export function resolveRenderPolicy(scene: ResolvedScene, request: RenderRequest = {}): ResolvedRenderPolicy {
  validateRenderRequest(request);
  const preview = request.preview;
  const exportConfig = request.export;
  const mode = request.mode ?? preview?.mode ?? (exportConfig ? "RenderedView" : "RenderedView");
  const screenSpace = {
    policy: preview?.screenSpace?.policy ?? DEFAULT_SCREEN_SPACE.policy,
    strokeWidth: finitePositive(preview?.screenSpace?.strokeWidth, DEFAULT_SCREEN_SPACE.strokeWidth),
    helperStrokeWidth: finitePositive(preview?.screenSpace?.helperStrokeWidth, DEFAULT_SCREEN_SPACE.helperStrokeWidth),
    pointSize: finitePositive(preview?.screenSpace?.pointSize, DEFAULT_SCREEN_SPACE.pointSize),
    arrowheadSize: finitePositive(preview?.screenSpace?.arrowheadSize, DEFAULT_SCREEN_SPACE.arrowheadSize),
    markerSize: finitePositive(preview?.screenSpace?.markerSize, DEFAULT_SCREEN_SPACE.markerSize),
    nonObjectTextSize: finitePositive(preview?.screenSpace?.nonObjectTextSize, DEFAULT_SCREEN_SPACE.nonObjectTextSize),
    relativeFactor: finitePositive(preview?.screenSpace?.relativeFactor, DEFAULT_SCREEN_SPACE.relativeFactor),
    minStrokeWidth: finitePositive(preview?.screenSpace?.minStrokeWidth, DEFAULT_SCREEN_SPACE.minStrokeWidth),
    maxStrokeWidth: finitePositive(preview?.screenSpace?.maxStrokeWidth, DEFAULT_SCREEN_SPACE.maxStrokeWidth),
  };
  if (screenSpace.maxStrokeWidth < screenSpace.minStrokeWidth) {
    throw new Error("PreviewConfig screenSpace maxStrokeWidth must be >= minStrokeWidth");
  }
  const visibility = preview?.visibility ?? exportConfig?.visibility ?? {};
  const overlays = visibility.overlays;
  const overlayEnabled = overlays?.enabled === true;
  return {
    mode,
    preview: mode !== "RenderedView" || request.preview !== undefined,
    screenSpace,
    visibility,
    linework: {
      color: preview?.linework?.color ?? DEFAULT_LINEWORK.color,
      fillOpacity: finiteOpacity(preview?.linework?.fillOpacity, DEFAULT_LINEWORK.fillOpacity),
    },
    exportStyle: exportConfig?.style ?? preview?.renderedStyle ?? {},
    overlayEnabled,
  };
}

function roleForObject(obj: ResolvedObject): string {
  if (obj.type === "point" && obj.meta?.role === undefined) return "point";
  if (obj.type === "dimension") return obj.meta?.role ?? "dimension";
  if (obj.type === "annotation") return obj.meta?.role ?? "annotation";
  return obj.meta?.role ?? "final";
}

export function isObjectVisible(obj: ResolvedObject, policy: ResolvedRenderPolicy, legacy: RenderOptions = {}): boolean {
  const meta = obj.meta ?? {};
  if (meta.visible === false) return false;
  if (meta.visible === true) return true;
  const role = roleForObject(obj);
  const configured = policy.visibility.roles?.[role];
  if (configured !== undefined && configured !== null) return configured;

  const legacyKey = `show${role.charAt(0).toUpperCase()}${role.slice(1)}` as keyof RenderOptions;
  if (legacy[legacyKey] !== undefined) return legacy[legacyKey] !== false;

  if (obj.type === "point" || role === "point" || role === "guide" || role === "construction") return false;
  return true;
}

export function roleStrokeWidth(obj: ResolvedObject, policy: ResolvedRenderPolicy, sceneUnit = "px"): number | undefined {
  const role = roleForObject(obj);
  const helper = role === "construction" || role === "guide" || role === "centerline" || role === "hidden";
  if (policy.mode === "RenderedView") return undefined;
  const authored = authoredStrokeWidth(obj.meta?.strokeWidth ?? obj.meta?.width, sceneUnit);
  if (policy.screenSpace.policy === "Relative") {
    const relative = (authored ?? policy.screenSpace.strokeWidth) * policy.screenSpace.relativeFactor;
    return Math.min(policy.screenSpace.maxStrokeWidth, Math.max(policy.screenSpace.minStrokeWidth, relative));
  }
  return helper ? policy.screenSpace.helperStrokeWidth : policy.screenSpace.strokeWidth;
}

export function authoredStrokeWidth(value: unknown, unit: string, outputUnit = unit): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" && typeof value !== "string") return undefined;
  const pxPerUnit: Record<string, number> = { px: 1, in: 96, mm: 96 / 25.4, cm: 96 / 2.54, m: 96 / 0.0254 };
  const toPx = pxPerUnit[outputUnit.toLowerCase()] ?? 1;
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0) return undefined;
    return Number((value * (pxPerUnit[unit.toLowerCase()] ?? 1) / toPx).toPrecision(12));
  }
  const match = value.trim().match(/^(-?(?:\d+\.?\d*|\.\d+))\s*(px|mm|cm|m|in)?$/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  const from = (match[2] ?? unit).toLowerCase();
  const to = outputUnit.toLowerCase();
  const fromPx = pxPerUnit[from] ?? 1;
  const targetPx = pxPerUnit[to] ?? 1;
  const converted = amount * fromPx / targetPx;
  // Keep unit conversions such as 2 mm -> 0.2 cm readable in generated SVG
  // instead of leaking binary floating-point noise into presentation attrs.
  return Number(converted.toPrecision(12));
}

export function resolveObjectMeta(obj: ResolvedObject, scene: ResolvedScene, policy: ResolvedRenderPolicy): Record<string, unknown> {
  const authored = { ...(obj.meta ?? {}) } as Record<string, unknown>;
  const outputStyle = policy.mode === "RenderedView" ? policy.exportStyle : {};
  for (const key of ["stroke", "fill", "opacity", "dash", "fontSize"] as const) {
    if (authored[key] === undefined && outputStyle[key] !== undefined) authored[key] = outputStyle[key];
  }
  if (obj.meta?.fontSize === undefined && outputStyle.fontSize !== undefined) {
    // RenderedView's fallback font size is a CSS-pixel setting. Keep its unit
    // explicit for text objects; authored DSL font sizes retain their own
    // existing user-unit semantics.
    authored.__renderedStyleFontSize = true;
  }
  const role = roleForObject(obj);
  const helperRole = ["construction", "guide", "centerline", "hidden"].includes(role);
  if (authored.strokeWidth === undefined && authored.width === undefined) {
    const width = helperRole
      ? outputStyle.helperStrokeWidth ?? outputStyle.strokeWidth
      : outputStyle.strokeWidth;
    if (width !== undefined) authored.strokeWidth = typeof width === "number" ? `${width}mm` : width;
  }
  if (obj.type === "point" && authored.pointSize === undefined) {
    // RenderedView point size is shape-agnostic. `markerSize` is retained in
    // the style contract for non-point marker features, never as a point-size
    // fallback.
    const size = outputStyle.pointSize;
    if (size !== undefined) {
      const diameter = authoredStrokeWidth(typeof size === "number" ? `${size}mm` : size, scene.unit, scene.unit);
      if (diameter !== undefined) authored.pointSize = diameter / 2;
    }
  }
  if ((obj.type === "dimension" || obj.type === "annotation") && authored.arrowSize === undefined && outputStyle.arrowheadSize !== undefined) {
    const arrowSize = outputStyle.arrowheadSize;
    authored.arrowSize = authoredStrokeWidth(typeof arrowSize === "number" ? `${arrowSize}mm` : arrowSize, scene.unit, scene.unit);
  }
  if (obj.type === "annotation" && authored.markerSize === undefined) {
    if (policy.mode === "RenderedView" && outputStyle.markerSize !== undefined) {
      authored.markerSize = authoredStrokeWidth(
        typeof outputStyle.markerSize === "number" ? `${outputStyle.markerSize}mm` : outputStyle.markerSize,
        scene.unit,
        scene.unit,
      );
    } else if (policy.preview && policy.mode !== "RenderedView") {
      authored.markerSize = policy.screenSpace.markerSize;
      authored.screenSpaceMarker = true;
    }
  }
  if (policy.mode === "Linework") {
    if (authored.stroke !== "none") authored.stroke = policy.linework.color;
    // Linework recolors fills that the document explicitly authored, but must
    // preserve the renderer's no-fill default for outlines and open geometry.
    if (authored.fill !== undefined && authored.fill !== "none") {
      authored.fill = policy.linework.color;
      authored.fillOpacity = policy.linework.fillOpacity;
    }
  } else if (policy.mode === "ShadedView" && authored.stroke === undefined) {
    // Unspecified ShadedView strokes follow the active work-view theme ink.
    // Explicit DSL colors and `stroke: none` remain authoritative.
    authored.stroke = policy.linework.color;
  }
  const screenWidth = roleStrokeWidth(obj, policy, scene.unit);
  if (screenWidth !== undefined) authored.strokeWidth = screenWidth;
  if (obj.type === "point" && policy.mode !== "RenderedView" && authored.pointSize === undefined) {
    authored.pointSize = policy.screenSpace.pointSize;
  }
  if (obj.type === "text" && policy.mode !== "RenderedView" && authored.fontSize === undefined) {
    authored.fontSize = policy.screenSpace.nonObjectTextSize;
  }
  if ((obj.type === "dimension" || obj.type === "annotation") && policy.preview && policy.mode !== "RenderedView") {
    // Dimension and annotation captions are presentation text in work previews.
    // The SVG consumer compensates their SVG transforms to keep this configured
    // screen-space size stable across scene/view scale and viewport zoom.
    authored.fontSize = policy.screenSpace.nonObjectTextSize;
  }
  if (policy.mode === "Linework" && (obj.type === "dimension" || obj.type === "annotation")) {
    // Text in these compound primitives is drawn by the renderer directly,
    // rather than inheriting SVG fill from the parent group.
    authored.fill = policy.linework.color;
  }
  if (policy.mode === "RenderedView") {
    const widthKey = authored.strokeWidth !== undefined ? "strokeWidth" : "width";
    const rawWidth = authored[widthKey];
    if (rawWidth !== undefined) {
      // Preview follows the scene transform, so keep the physical width in
      // scene units. Export preserves the declared physical unit in SVG.
      const sourceWidth = typeof rawWidth === "number" ? `${rawWidth}${scene.unit}` : rawWidth;
      const outputUnit = policy.preview ? scene.unit : "mm";
      const converted = authoredStrokeWidth(sourceWidth, scene.unit, outputUnit);
      if (converted !== undefined) {
        authored[widthKey] = converted;
        if (!policy.preview) authored.__renderedStyleStrokeWidthMm = true;
      }
    }
  }
  return authored;
}

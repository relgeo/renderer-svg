import { ResolvedScene, ResolvedObject, calculateBoundingBox } from "@relgeo/geometry";
import { Renderer, RenderOptions, SVGRenderError } from "./types";
import { getSVGRendererCapabilities, isObjectVisible, resolveObjectMeta, resolveRenderPolicy, validateRenderRequest, type InternalRenderOptions, type RenderRequest } from "./policy";
import { getPhysicalPresentationalScale, renderPrimitive } from "./primitives";
import { getCommonAttributes, getMetadataAttributes, getSafeOpacity, getTransformString, renderAnchors } from "./utils";
import { escapeXml } from "./escape";

const ACTIVE_REL_GEO_VERSION = "0.5";

type SceneWithAuthorship = ResolvedScene & {
  scaleExplicit?: boolean;
  alignmentExplicit?: boolean;
};

function withAuthorship(scene: ResolvedScene): SceneWithAuthorship {
  return scene as SceneWithAuthorship;
}

function renderAccessibleMetadata(options: RenderOptions): string {
  const title = options.title?.trim();
  const description = options.description?.trim();
  return [
    title ? `  <title>${escapeXml(title)}</title>` : "",
    description ? `  <desc>${escapeXml(description)}</desc>` : "",
  ].filter(Boolean).join("\n");
}

function validateRenderOptions(options: RenderOptions): void {
  if (options.padding !== undefined && (!Number.isFinite(options.padding) || options.padding < 0)) {
    throw new SVGRenderError("INVALID_RENDER_OPTIONS", "Render option \"padding\" must be a finite non-negative number");
  }

  if (options.minAutoSize !== undefined && (!Number.isFinite(options.minAutoSize) || options.minAutoSize < 0)) {
    throw new SVGRenderError("INVALID_RENDER_OPTIONS", "Render option \"minAutoSize\" must be a finite non-negative number");
  }

  if (options.hairlineWidth !== undefined) {
    const parsed = typeof options.hairlineWidth === "number"
      ? options.hairlineWidth
      : parseFloat(options.hairlineWidth);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      throw new SVGRenderError("INVALID_RENDER_OPTIONS", "Render option \"hairlineWidth\" must be a finite positive number");
    }
  }
}

export * from "./types";
export * from "./escape";
export * from "./utils";
export * from "./primitives";
export * from "./semantic";
export * from "./policy";

function normalizeRequest(options: RenderOptions): RenderRequest {
  const request = options.request ?? {};
  return {
    ...request,
    ...(options.mode === undefined ? {} : { mode: options.mode }),
    ...(options.preview === undefined && options.previewConfig === undefined
      ? {}
      : { preview: options.preview ?? options.previewConfig }),
    ...(options.export === undefined && options.exportConfig === undefined
      ? {}
      : { export: options.export ?? options.exportConfig }),
  };
}

function requestOptions(scene: ResolvedScene, options: RenderOptions, request: RenderRequest): { scene: ResolvedScene; options: InternalRenderOptions } {
  const preview = request.preview;
  const exportConfig = request.export;
  const target = exportConfig?.target ?? preview?.target;
  const frame = exportConfig?.frame ?? preview?.frame;
  const mapped: InternalRenderOptions = { ...options };
  if (target?.viewId !== undefined) mapped.viewId = target.viewId;
  if (target?.sheetId !== undefined) mapped.sheetId = target.sheetId;
  if (frame?.padding !== undefined) mapped.padding = frame.padding;
  if (frame?.minAutoSize !== undefined) mapped.minAutoSize = frame.minAutoSize;
  if (preview?.visibility?.overlays) {
    const overlay = preview.visibility.overlays;
    if (overlay.anchors !== undefined || overlay.enabled === true) mapped.showAnchors = overlay.anchors ?? true;
    if (overlay.labels !== undefined || overlay.enabled === true) mapped.showLabels = overlay.labels ?? true;
    if (overlay.bounds !== undefined || overlay.enabled === true) mapped.showBoundingBox = overlay.bounds ?? true;
  }
  const metadata = exportConfig?.metadata;
  if (metadata?.title !== undefined && mapped.title === undefined) mapped.title = metadata.title;
  if (metadata?.description !== undefined && mapped.description === undefined) mapped.description = metadata.description;
  if (exportConfig?.background !== undefined) mapped.__background = exportConfig.background;

  const sceneWithAuthorship = withAuthorship(scene);
  const nextScene: SceneWithAuthorship = { ...sceneWithAuthorship };
  const dslWidthExplicit = scene.widthExplicit ?? scene.width !== undefined;
  const dslHeightExplicit = scene.heightExplicit ?? scene.height !== undefined;
  const dslScaleExplicit = sceneWithAuthorship.scaleExplicit ?? (scene.scale !== undefined && scene.scale !== '1:1');
  const dslAlignmentExplicit = sceneWithAuthorship.alignmentExplicit ?? (scene.alignment !== undefined && scene.alignment !== 'center');
  if (frame?.width !== undefined && !dslWidthExplicit) {
    nextScene.width = frame.width;
    nextScene.widthExplicit = true;
  }
  if (frame?.height !== undefined && !dslHeightExplicit) {
    nextScene.height = frame.height;
    nextScene.heightExplicit = true;
  }
  if (frame?.alignment !== undefined && !dslAlignmentExplicit) {
    nextScene.alignment = frame.alignment as ResolvedScene["alignment"];
    nextScene.alignmentExplicit = true;
  }
  if (exportConfig?.scale !== undefined && !dslScaleExplicit) {
    nextScene.scale = exportConfig.scale;
    nextScene.scaleFactor = parseScaleFactor(exportConfig.scale);
    nextScene.scaleExplicit = true;
  }
  return { scene: nextScene, options: mapped };
}

function parseScaleFactor(value: string | number): number {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : 1;
  const ratio = value.trim().match(/^([0-9]+(?:\.[0-9]+)?):([0-9]+(?:\.[0-9]+)?)$/);
  if (ratio) {
    const factor = Number(ratio[1]) / Number(ratio[2]);
    return Number.isFinite(factor) && factor > 0 ? factor : 1;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
}

export class SVGRenderer implements Renderer<string> {
  private renderedIds = new Set<string>();
  private debugElements: string[] = [];
  private options: InternalRenderOptions = {};

  getCapabilities() {
    return getSVGRendererCapabilities();
  }

  private shouldUsePresentationPath(scene: ResolvedScene, options: RenderOptions): boolean {
    const sceneScale = this.parsePresentationScale(scene.scale, scene.scaleFactor ?? 1);
    return options.viewId !== undefined
      || options.minAutoSize !== undefined
      || scene.widthExplicit === true
      || scene.heightExplicit === true
      || (scene.widthExplicit === undefined && scene.width !== undefined)
      || (scene.heightExplicit === undefined && scene.height !== undefined)
      || sceneScale !== 1;
  }

  private parsePresentationScale(raw: string | number | undefined, fallback: number): number {
    if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : fallback;
    if (typeof raw === "string") {
      const ratio = raw.trim().match(/^([0-9]+(?:\.[0-9]+)?):([0-9]+(?:\.[0-9]+)?)$/);
      if (ratio) {
        const numerator = Number(ratio[1]);
        const denominator = Number(ratio[2]);
        const factor = numerator / denominator;
        return Number.isFinite(factor) && factor > 0 ? factor : fallback;
      }
      const numeric = Number(raw.trim());
      return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
    }
    return fallback;
  }

  private renderPresentation(scene: ResolvedScene, options: RenderOptions): string {
    const selectedView = options.viewId !== undefined ? scene.views?.[options.viewId] : undefined;
    const objects = selectedView?.objects ?? scene.objects;
    const objectList = Object.values(objects);
    const scale = selectedView
      ? this.parsePresentationScale(selectedView.scale, selectedView.scaleFactor ?? 1)
      : this.parsePresentationScale(scene.scale, scene.scaleFactor ?? 1);
    const bbox = selectedView
      ? (objectList.length > 0 ? calculateBoundingBox(objects) : {
          x: selectedView.bbox.x / scale,
          y: selectedView.bbox.y / scale,
          width: selectedView.bbox.width / scale,
          height: selectedView.bbox.height / scale,
        })
      : (scene.bbox ?? { x: 0, y: 0, width: 0, height: 0 });
    const padding = options.padding ?? scene.padding ?? 20;
    const minAutoSize = options.minAutoSize ?? 0;
    const origin = scene.origin ?? "top-left";
    const originDx = origin === "center" ? -(bbox.x + bbox.width / 2) : 0;
    const originDy = origin === "bottom-left"
      ? -(bbox.y + bbox.height)
      : origin === "center"
        ? -(bbox.y + bbox.height / 2)
        : 0;
    const orientationSign = scene.orientation === "y-up" ? -1 : 1;
    const projectedCorners = [
      { x: (bbox.x + originDx) * scale, y: (bbox.y + originDy) * scale * orientationSign },
      { x: (bbox.x + bbox.width + originDx) * scale, y: (bbox.y + originDy) * scale * orientationSign },
      { x: (bbox.x + originDx) * scale, y: (bbox.y + bbox.height + originDy) * scale * orientationSign },
      { x: (bbox.x + bbox.width + originDx) * scale, y: (bbox.y + bbox.height + originDy) * scale * orientationSign },
    ];
    const projectedMinX = Math.min(...projectedCorners.map((point) => point.x));
    const projectedMinY = Math.min(...projectedCorners.map((point) => point.y));
    const projectedWidth = Math.max(...projectedCorners.map((point) => point.x)) - projectedMinX;
    const projectedHeight = Math.max(...projectedCorners.map((point) => point.y)) - projectedMinY;
    const widthExplicit = scene.widthExplicit ?? scene.width !== undefined;
    const heightExplicit = scene.heightExplicit ?? scene.height !== undefined;
    const autoWidth = Math.max(projectedWidth, minAutoSize);
    const autoHeight = Math.max(projectedHeight, minAutoSize);
    const frameWidth = widthExplicit
      ? scene.width!
      : heightExplicit
        ? Math.max(projectedWidth, minAutoSize) * (scene.height! > 2 * padding && projectedHeight > 0 ? (scene.height! - 2 * padding) / projectedHeight : 1)
          + padding * 2
        : autoWidth + padding * 2;
    const frameHeight = heightExplicit
      ? scene.height!
      : widthExplicit
        ? Math.max(projectedHeight, minAutoSize) * (scene.width! > 2 * padding && projectedWidth > 0 ? (scene.width! - 2 * padding) / projectedWidth : 1)
          + padding * 2
        : autoHeight + padding * 2;
    const innerWidth = Math.max(frameWidth - padding * 2, 0);
    const innerHeight = Math.max(frameHeight - padding * 2, 0);
    const alignment = scene.alignment ?? "center";
    const horizontal = alignment.endsWith("Left") || alignment === "topLeft" || alignment === "bottomLeft" || alignment === "centerLeft"
      ? 0
      : alignment.endsWith("Right") || alignment === "topRight" || alignment === "bottomRight" || alignment === "centerRight"
        ? innerWidth - projectedWidth
        : (innerWidth - projectedWidth) / 2;
    const vertical = alignment.startsWith("top") || alignment === "topLeft" || alignment === "topRight" || alignment === "topCenter"
      ? 0
      : alignment.startsWith("bottom") || alignment === "bottomLeft" || alignment === "bottomRight" || alignment === "bottomCenter"
        ? innerHeight - projectedHeight
        : (innerHeight - projectedHeight) / 2;
    const tx = padding + horizontal - projectedMinX;
    const ty = padding + vertical - projectedMinY;
    const renderScene = {
      ...scene,
      objects,
      bbox,
      __physicalPreview: true,
      __viewScale: scale,
    } as any;
    const childIds = new Set<string>();
    objectList.forEach((obj: any) => {
      if (obj.type !== "clone" && Array.isArray(obj.children)) {
        obj.children.forEach((childId: string) => childIds.add(childId));
      }
    });
    const rootObjects = objectList.filter((obj) => !childIds.has(obj.id));
    const elements = rootObjects
      .map((obj) => this.renderRecursive(obj, renderScene, {}, options.showAnchors ?? false))
      .filter(Boolean);
    const violationElements: string[] = [];
    if (scene.violations && (this.options.__policy?.visibility.overlays?.diagnostics === true || this.options.__policy?.visibility.overlays?.enabled === true)) {
      scene.violations.forEach((v: any) => {
        if (!v.visualHelper) return;
        const { x1, y1, x2, y2 } = v.visualHelper;
        violationElements.push(`<g class="violation-indicator violation-${escapeXml(v.type)}" opacity="0.8"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="red" stroke-width="1.5" stroke-dasharray="4 2" vector-effect="non-scaling-stroke" /></g>`);
      });
    }
    const transform = `translate(${tx}, ${ty}) scale(1, ${orientationSign}) translate(${originDx * scale}, ${originDy * scale}) scale(${scale})`;
    const metadata = renderAccessibleMetadata(options);
    let svgWidth = "100%";
    let svgHeight = "";
    if (options.physicalMode && scene.unit && scene.unit !== "px") {
      const u = scene.unit === "m" ? "mm" : scene.unit;
      const multiplier = scene.unit === "m" ? 1000 : 1;
      svgWidth = `${frameWidth * multiplier}${u}`;
      svgHeight = ` height="${frameHeight * multiplier}${u}"`;
    }
    const background = (options as InternalRenderOptions).__background === undefined ? "" : `  <rect x="0" y="0" width="${frameWidth}" height="${frameHeight}" fill="${escapeXml((options as InternalRenderOptions).__background)}" />\n`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${frameWidth} ${frameHeight}" width="${svgWidth}"${svgHeight} style="display: block;" overflow="visible" preserveAspectRatio="xMidYMid meet">
${metadata ? `  ${metadata}\n` : ""}  <defs>
    <marker id="arrow-red" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M 0 0 L 6 3 L 0 6 z" fill="red" /></marker>
    <marker id="arrow-green" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse"><path d="M 0 0 L 6 3 L 0 6 z" fill="green" /></marker>
  </defs>
${background}
  <g transform="${transform}">
    ${elements.join("\n    ")}
    ${violationElements.join("\n    ")}
    ${this.debugElements.join("\n    ")}
  </g>
</svg>`;
  }

  render(scene: ResolvedScene, options: RenderOptions = {}): string {
    const request = normalizeRequest(options);
    try {
      validateRenderRequest(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = message.startsWith("Unsupported export format")
        ? "UNSUPPORTED_EXPORT_FORMAT"
        : "UNSUPPORTED_RENDER_OPTION";
      throw new SVGRenderError(code, message);
    }
    let policy;
    try {
      policy = resolveRenderPolicy(scene, request);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SVGRenderError("INVALID_RENDER_OPTIONS", message);
    }
    const prepared = requestOptions(scene, options, request);
    this.options = { ...prepared.options, __policy: policy, __export: Boolean(request.export), __physicalPreview: policy.mode !== "RenderedView" };
    validateRenderOptions(this.options);
    this.renderedIds.clear();
    this.debugElements = [];
    scene = prepared.scene;
    const renderOptions = this.options;
    if (renderOptions.sheetId !== undefined) {
      if (!scene.sheets?.[renderOptions.sheetId]) {
        throw new SVGRenderError("MISSING_SHEET", `Unknown sheet \"${renderOptions.sheetId}\"`);
      }
      return this.renderSheet(scene, renderOptions.sheetId, renderOptions);
    }

    if (this.shouldUsePresentationPath(scene, renderOptions)) {
      return this.renderPresentation(scene, renderOptions);
    }

    const padding = renderOptions.padding ?? scene.padding ?? 20;
    const showAnchors = renderOptions.showAnchors ?? false;
    const objects = Object.values(scene.objects);

    if (objects.length === 0) {
      const metadata = renderAccessibleMetadata(renderOptions);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" style="display: block;">${metadata ? `\n${metadata}\n` : ""}</svg>`;
    }

    const bbox = scene.bbox || { x: 0, y: 0, width: 100, height: 100 };
    const { x: minX, y: minY, width, height } = bbox;

    let dx = 0;
    let dy = 0;
    const origin = scene.origin || "top-left";

    if (origin === "bottom-left") {
      dy = -(minY + height);
    } else if (origin === "center") {
      dx = -(minX + width / 2);
      dy = -(minY + height / 2);
    }

    const adjustedMinX = minX + dx;
    const adjustedMinY = minY + dy;
    const viewBox = `${adjustedMinX - padding} ${adjustedMinY - padding} ${width + padding * 2} ${height + padding * 2}`;

    const elements: string[] = [];
    
    // Identify top-level objects (non-children)
    const childIds = new Set<string>();
    objects.forEach(obj => {
      if (obj.type !== "clone" && "children" in obj && Array.isArray(obj.children)) {
        obj.children.forEach((cid: string) => childIds.add(cid));
      }
    });

    const rootObjects = objects.filter(obj => !childIds.has(obj.id));

    rootObjects.forEach(obj => {
      const html = this.renderRecursive(obj, scene, {}, showAnchors);
      if (html) elements.push(html);
    });

    // 4. Render Violations (if present)
    const violationElements: string[] = [];
    if (scene.violations && scene.violations.length > 0 && (this.options.__policy?.visibility.overlays?.diagnostics === true || this.options.__policy?.visibility.overlays?.enabled === true)) {
      scene.violations.forEach(v => {
        if (v.visualHelper) {
          const { x1, y1, x2, y2 } = v.visualHelper;
          violationElements.push(`
            <g class="violation-indicator violation-${escapeXml(v.type)}" opacity="0.8">
              <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="red" stroke-width="1.5" stroke-dasharray="4 2" vector-effect="non-scaling-stroke">
                <animate attributeName="stroke-dashoffset" from="20" to="0" dur="2s" repeatCount="indefinite" />
              </line>
              <circle cx="${x1}" cy="${y1}" r="2.5" fill="red" />
              <circle cx="${x2}" cy="${y2}" r="2.5" fill="none" stroke="red" stroke-width="1" vector-effect="non-scaling-stroke" />
            </g>
          `);
        }
      });
    }

    // Orientation handling (Y-up)
    let orientationAttr = "";
    if (scene.orientation === "y-up") {
        orientationAttr = `scale(1, -1)`;
    }

    const sceneTransform = [
        dx || dy ? `translate(${dx}, ${dy})` : "",
        orientationAttr
    ].filter(Boolean).join(" ");

    const transformWrapper = sceneTransform ? `<g transform="${sceneTransform}">` : "";
    const transformWrapperEnd = sceneTransform ? `</g>` : "";

    let svgWidth = '100%';
    let svgHeight = ''; // Default for web embed: no height attribute
    if (renderOptions.physicalMode && scene.unit && scene.unit !== 'px') {
        const u = scene.unit === 'm' ? 'mm' : scene.unit;
        const w = scene.unit === 'm' ? (width + padding * 2) * 1000 : (width + padding * 2);
        const h = scene.unit === 'm' ? (height + padding * 2) * 1000 : (height + padding * 2);
        svgWidth = `${w}${u}`;
        svgHeight = ` height="${h}${u}"`;
    }

    const metadata = renderAccessibleMetadata(renderOptions);
    const background = renderOptions.__background === undefined ? "" : `  <rect x="${adjustedMinX - padding}" y="${adjustedMinY - padding}" width="${width + padding * 2}" height="${height + padding * 2}" fill="${escapeXml(renderOptions.__background)}" />\n`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${svgWidth}"${svgHeight} style="display: block;" preserveAspectRatio="xMidYMid meet">
${metadata ? `  ${metadata}\n` : ""}  <defs>
    <marker id="arrow-red" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
      <path d="M 0 0 L 6 3 L 0 6 z" fill="red" />
    </marker>
    <marker id="arrow-green" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
      <path d="M 0 0 L 6 3 L 0 6 z" fill="green" />
    </marker>
  </defs>
${background}
  ${transformWrapper}
    ${elements.join("\n    ")}
    ${violationElements.join("\n    ")}
    ${this.debugElements.join("\n    ")}
  ${transformWrapperEnd}
</svg>`;
  }

  private renderRecursive(
    obj: ResolvedObject, 
    scene: ResolvedScene,
    parentMeta: any = {}, 
    showAnchors: boolean = false,
    idPrefix = "",
    isCloneDescendant = false
  ): string {
    const fullId = idPrefix ? `${idPrefix}.${obj.id}` : obj.id;
    
    const meta = isCloneDescendant ? { ...obj.meta, ...parentMeta } : { ...parentMeta, ...obj.meta };
    const effectiveObj = { ...obj, meta } as ResolvedObject;
    const policy = this.options.__policy ?? resolveRenderPolicy(scene);
    if (!isObjectVisible(effectiveObj, policy, this.options)) return "";

    if (obj.type === "point") {
      if (meta.role === undefined) meta.role = "point";
      if (meta.pointShape === undefined) meta.pointShape = this.options.pointShape || "plus";
    }

    const isDimension = obj.type === "dimension" || meta.role === "dimension";
    if (isDimension && !meta.role) meta.role = "dimension";
    
    const isAnnotation = obj.type === "annotation" || meta.role === "annotation";
    if (policy.preview && policy.mode !== "RenderedView" && (isDimension || isAnnotation)) {
      // Work-preview arrowheads use the consumer's screen-space size. Preserve
      // authored arrow size for RenderedView output.
      meta.arrowSize = policy.screenSpace.arrowheadSize;
      meta.screenSpaceArrowhead = true;
    }

    if (!idPrefix && this.renderedIds.has(obj.id)) return "";
    if (!idPrefix) this.renderedIds.add(obj.id);

    if (parentMeta.opacity !== undefined && obj.meta?.opacity !== undefined) {
      meta.opacity = parentMeta.opacity * obj.meta.opacity;
    } else if (parentMeta.opacity !== undefined) {
      meta.opacity = parentMeta.opacity;
    }


    if (obj.type === "group" || obj.type === "clone" || obj.type === "collection" || obj.type === "component") {
      const childrenHtml = (obj.children || [])
        .map((childId: string) => {
          const child = scene.objects[childId];
          if (!child) {
            throw new SVGRenderError("MISSING_COMPOSITION_TARGET", `Object \"${obj.id}\" references missing child \"${childId}\"`);
          }
          return this.renderRecursive(child, scene, meta, showAnchors, obj.type === "clone" ? obj.id : idPrefix, isCloneDescendant || obj.type === "clone");
        })
        .join("\n    ");
      
      const opacityAttr = meta.opacity !== undefined ? `opacity="${escapeXml(getSafeOpacity(meta.opacity))}"` : "";
      const transformAttr = obj.transform ? getTransformString(obj.transform) : "";
      const metadataAttrs = getMetadataAttributes(meta, obj);

      const escapedId = escapeXml(fullId);
      return `<g id="${escapedId}"${metadataAttrs} ${transformAttr} ${opacityAttr}>
    <title>${escapedId}</title>
    ${childrenHtml}
  </g>`;
    }

    const resolvedMeta = resolveObjectMeta({ ...obj, meta } as ResolvedObject, scene, policy);
    const commonAttr = getCommonAttributes(fullId, resolvedMeta, this.options, obj.type, scene, { ...obj, meta: resolvedMeta } as ResolvedObject);
    const primitiveHtml = renderPrimitive({ ...obj, meta: resolvedMeta } as ResolvedObject, commonAttr, resolvedMeta, { ...scene, __policy: policy, __viewScale: (scene as any).__viewScale, __physicalPreview: (scene as any).__physicalPreview } as any);
    if (!primitiveHtml) {
      throw new SVGRenderError("UNSUPPORTED_RESOLVED_SHAPE", `Unsupported resolved shape \"${obj.type}\" for object \"${obj.id}\"`);
    }
    let finalHtml = primitiveHtml;
    if (this.options.showBoundingBox) {
      const bbox = calculateBoundingBox({ [obj.id]: obj });
      finalHtml += `\n<rect x="${bbox.x}" y="${bbox.y}" width="${bbox.width}" height="${bbox.height}" fill="none" stroke="fuchsia" stroke-width="1" stroke-dasharray="2" vector-effect="non-scaling-stroke" />`;
    }
    if (this.options.showLabels) {
      const sceneBbox = scene.bbox;
      const maxDim = sceneBbox ? Math.hypot(sceneBbox.width, sceneBbox.height) : 100;
      const scaleRef = maxDim > 0 ? maxDim : 100;
      const configuredFontSize = !policy.preview || policy.mode === "RenderedView"
        ? undefined
        : policy.screenSpace.nonObjectTextSize;
      const defFontSize = configuredFontSize ?? Math.max(scaleRef * 0.03, 1);
      
      const bbox = calculateBoundingBox({ [obj.id]: obj });
      const labelText = resolvedMeta.label || obj.id;
      const screenSpaceText = configuredFontSize !== undefined ? ' data-screen-space-size="text"' : '';
      const labelOffsetSize = configuredFontSize === undefined
        ? defFontSize
        : configuredFontSize / getPhysicalPresentationalScale(scene);
      const labelColor = policy.mode === "Linework" ? policy.linework.color : "fuchsia";
      finalHtml += `\n<text${screenSpaceText} x="${bbox.x + bbox.width / 2}" y="${bbox.y - labelOffsetSize * 0.5}" font-size="${defFontSize}px" fill="${escapeXml(labelColor)}" text-anchor="middle" font-family="monospace">${escapeXml(String(labelText))}</text>`;
    }

    if (showAnchors || this.options.showAnchors) {
      finalHtml += renderAnchors(
        obj,
        scene,
        policy.mode === "RenderedView" ? undefined : policy.screenSpace.markerSize,
      );
    }

    if (obj.transform) {
      const transformAttr = getTransformString(obj.transform);
      const escapedId = escapeXml(fullId);
      return `<g id="${escapedId}.transform" ${transformAttr}>${finalHtml}</g>`;
    }
    return finalHtml;
  }

  private renderSheet(scene: ResolvedScene, sheetId: string, options: RenderOptions): string {
    const sheet = scene.sheets![sheetId];
    const width = sheet.width;
    const height = sheet.height;

    let p = 10;
    if (scene.unit === "cm") p = 1;
    else if (scene.unit === "m") p = 0.01;
    else if (scene.unit === "px") p = 10 * (96 / 25.4);

    const mm = p / 10;
    const viewBox = `0 0 ${width} ${height}`;

    const clips: string[] = [];
    const viewElements: string[] = [];

    sheet.views.forEach((vPlacement, idx) => {
      const view = scene.views?.[vPlacement.use];
      if (!view) {
        throw new SVGRenderError("MISSING_VIEW", `Sheet \"${sheetId}\" references missing view \"${vPlacement.use}\"`);
      }

    // Removed clipPath to avoid cutting off annotations outside the bounding box
    // const clipId = \`clip-\${sheetId}-\${vPlacement.use}-\${idx}\`;

      const scale = view.scaleFactor ?? 1;
      const viewOriginX = scale !== 0 ? view.bbox.x / scale : view.bbox.x;
      const viewOriginY = scale !== 0 ? view.bbox.y / scale : view.bbox.y;

      const childIds = new Set<string>();
      Object.values(view.objects).forEach((obj: any) => {
        if (obj.children && Array.isArray(obj.children)) {
          obj.children.forEach((cid: string) => childIds.add(cid));
        }
      });

      const rootObjects = Object.values(view.objects).filter((obj: any) => !childIds.has(obj.id));

      const elements: string[] = [];
      rootObjects.forEach((obj: any) => {
        const html = this.renderRecursive(
          obj,
          {
            ...scene,
            objects: view.objects,
            __physicalPreview: true,
            __viewScale: scale,
          } as any,
          {},
          false,
          `sheet.${vPlacement.use}`
        );
        if (html) elements.push(html);
      });

      const transformStr = `translate(${vPlacement.x}, ${vPlacement.y}) scale(${scale}) translate(${-viewOriginX}, ${-viewOriginY})`;
      // Keep the diagnostic comment readable while preventing user-controlled
      // view IDs from closing an XML comment or introducing markup.
      const viewportComment = escapeXml(vPlacement.use).replace(/--/g, "- -");

      viewElements.push(`
    <!-- Viewport: ${viewportComment} -->
    <g transform="${transformStr}">
      ${elements.join("\\n        ")}
    </g>
    <!-- Viewport Border & Label -->
    <rect x="${vPlacement.x}" y="${vPlacement.y}" width="${vPlacement.width}" height="${vPlacement.height}" fill="none" stroke="#666" stroke-width="${0.5 * mm}" stroke-dasharray="${2 * mm} ${2 * mm}" />
    <text x="${vPlacement.x}" y="${vPlacement.y + vPlacement.height + 8 * mm}" font-size="${6 * mm}px" font-family="sans-serif" fill="#666">${escapeXml(vPlacement.use)} (Scale ${escapeXml(view.scale)})</text>
      `);
    });

    const marginSize = (options.padding ?? scene.padding ?? 10) * mm;
    const margin = `
    <!-- Sheet Border -->
    <rect x="${marginSize}" y="${marginSize}" width="${width - 2 * marginSize}" height="${height - 2 * marginSize}" fill="none" stroke="#333" stroke-width="${0.8 * mm}" />
    `;

    const titleMeta = {
      ...(scene.meta || {}),
      ...(sheet.meta || {}),
    } as Record<string, unknown>;
    const sheetNameText = String(titleMeta.title ?? sheetId);
    const relgeoVersionText = `v${ACTIVE_REL_GEO_VERSION}`;
    const documentVersionText = String(titleMeta.version ?? "-");
    const dateText = String(titleMeta.date ?? "-");
    const sheetSizeText = String(titleMeta.sheetSize ?? (typeof sheet.size === "string" ? sheet.size : "Custom"));

    const tx = width - marginSize - 80 * mm;
    const ty = height - marginSize - 25 * mm;
    const titleBlock = `
    <!-- Title Block -->
    <g transform="translate(${tx}, ${ty})">
      <rect x="0" y="0" width="${80 * mm}" height="${25 * mm}" fill="white" stroke="#333" stroke-width="${0.8 * mm}" />
      <line x1="0" y1="${8 * mm}" x2="${80 * mm}" y2="${8 * mm}" stroke="#333" stroke-width="${0.5 * mm}" />
      <line x1="${45 * mm}" y1="${8 * mm}" x2="${45 * mm}" y2="${25 * mm}" stroke="#333" stroke-width="${0.5 * mm}" />
      <text x="${4 * mm}" y="${6 * mm}" font-size="${4.5 * mm}px" font-family="sans-serif" font-weight="bold" fill="#333">SHEET: ${escapeXml(sheetNameText)}</text>
      <text x="${4 * mm}" y="${14 * mm}" font-size="${3.5 * mm}px" font-family="sans-serif" fill="#666">RELGEO: ${escapeXml(relgeoVersionText)}</text>
      <text x="${4 * mm}" y="${20 * mm}" font-size="${3.5 * mm}px" font-family="sans-serif" fill="#666">DATE: ${escapeXml(dateText)}</text>
      <text x="${49 * mm}" y="${14 * mm}" font-size="${3.5 * mm}px" font-family="sans-serif" fill="#666">SIZE: ${escapeXml(sheetSizeText)}</text>
      <text x="${49 * mm}" y="${20 * mm}" font-size="${3.5 * mm}px" font-family="sans-serif" fill="#666">DOC VER: ${escapeXml(documentVersionText)}</text>
    </g>
    `;

    const u = scene.unit === "m" ? "mm" : scene.unit;
    const w = scene.unit === "m" ? width * 1000 : width;
    const h = scene.unit === "m" ? height * 1000 : height;

    const metadata = renderAccessibleMetadata(options);
    const background = (options as InternalRenderOptions).__background === undefined ? "" : `    <rect x="0" y="0" width="${width}" height="${height}" fill="${escapeXml((options as InternalRenderOptions).__background)}" />\n`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${w}${u}" height="${h}${u}" style="display: block;" preserveAspectRatio="xMidYMid meet">
${metadata ? `  ${metadata}\n` : ""}  <defs>
    <marker id="arrow-red" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
      <path d="M 0 0 L 6 3 L 0 6 z" fill="red" />
    </marker>
    <marker id="arrow-green" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto-start-reverse">
      <path d="M 0 0 L 6 3 L 0 6 z" fill="green" />
    </marker>
    ${clips.join("\n")}
  </defs>
${background}
  <!-- Background -->
  <rect x="-10" y="-10" width="${width + 20}" height="${height + 20}" fill="#f3f4f6" />
  <!-- Paper Page -->
  ${margin}
  <!-- Viewports Content -->
  ${viewElements.join("\n")}
  <!-- CAD Info -->
  ${titleBlock}
</svg>`;
  }
}

export function renderToSVG(
  scene: ResolvedScene,
  options: RenderOptions = {}
): string {
  const renderer = new SVGRenderer();
  return renderer.render(scene, options);
}

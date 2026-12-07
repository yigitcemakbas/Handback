/**
 * Rental-record artwork is an SVG generated on-chain. Rendering it inline (instead of in an
 * <img>) lets it use the page's Inter font. Because the markup comes from the chain, it is
 * parsed and rebuilt from an allow-list of drawing elements and attributes first: no scripts,
 * links, event handlers, external references or styles survive.
 */
const ELEMENTS = new Set(["svg", "g", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path", "text", "tspan"]);
const ATTRIBUTES = new Set([
  "xmlns", "viewBox", "width", "height", "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "d", "points",
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity",
  "font-size", "font-weight", "letter-spacing", "text-anchor", "dominant-baseline", "transform",
]);

export function sanitizeSvg(markup: string): string | undefined {
  const doc = new DOMParser().parseFromString(markup, "image/svg+xml");
  const root = doc.documentElement;
  if (root.nodeName !== "svg" || doc.getElementsByTagName("parsererror").length) return undefined;

  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!ELEMENTS.has(child.nodeName)) child.remove();
      else walk(child);
    }
    for (const attr of Array.from(el.attributes)) {
      // font-family is dropped on purpose so the art inherits the page's Inter.
      if (!ATTRIBUTES.has(attr.name) || /url\(|javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  };
  walk(root);
  return new XMLSerializer().serializeToString(root);
}

/** Decodes a `data:image/svg+xml;base64,...` URI and sanitizes it. */
export function svgFromDataUri(uri: string): string | undefined {
  const match = /^data:image\/svg\+xml;base64,(.+)$/.exec(uri);
  if (!match) return undefined;
  try {
    const bytes = Uint8Array.from(atob(match[1]), (c) => c.charCodeAt(0));
    return sanitizeSvg(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

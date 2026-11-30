/**
 * Draw the flowcharts models put in requirement documents.
 * The Markdown source stays in the page, so a person sees the picture and
 * the developer still receives the same text.
 */

const ENDPOINT = String.raw`([A-Za-z][\w-]*)(?:\[\s*"([^"]*)"\s*\]|\[\s*([^\]]+?)\s*\]|\(\s*"([^"]*)"\s*\)|\(\s*([^)]+?)\s*\)|\{\s*"([^"]*)"\s*\}|\{\s*([^}]+?)\s*\})?`;
const EDGE = new RegExp(`^${ENDPOINT}\\s*(?:-->|---|==>|-.->)\\s*(?:\\|[^|]*\\|\\s*)?${ENDPOINT}\\s*$`);
const NODE_ONLY = new RegExp(`^${ENDPOINT}\\s*$`);
const HEADER = /^(?:flowchart|graph)\s+(TD|TB|BT|LR|RL)\s*$/i;

function endpointLabel(match, offset) {
  const id = match[offset];
  const label = [1, 2, 3, 4, 5, 6].map((index) => match[offset + index]).find((value) => value != null && value !== "");
  return { id, label: (label || id).trim() };
}

export function parseFlowchart(source) {
  const lines = String(source || "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("%%") && !line.startsWith("classDef") && !line.startsWith("class "));
  if (!lines.length || !HEADER.test(lines[0])) return null;
  const direction = lines[0].match(HEADER)[1].toUpperCase();
  const nodes = new Map();
  const edges = [];
  const remember = (endpoint) => {
    const current = nodes.get(endpoint.id);
    if (!current || (current === endpoint.id && endpoint.label !== endpoint.id)) nodes.set(endpoint.id, endpoint.label);
  };
  for (const line of lines.slice(1)) {
    const edge = line.match(EDGE);
    if (edge) {
      const from = endpointLabel(edge, 1);
      const to = endpointLabel(edge, 8);
      remember(from);
      remember(to);
      edges.push({ from: from.id, to: to.id });
      continue;
    }
    const node = line.match(NODE_ONLY);
    if (node) remember(endpointLabel(node, 1));
  }
  if (!edges.length || nodes.size < 2) return null;
  return { direction: direction === "TB" ? "TD" : direction, nodes, edges };
}

function ranksOf(graph) {
  const rank = new Map();
  const pending = new Set(graph.nodes.keys());
  let guard = 0;
  while (pending.size && guard < graph.nodes.size + 2) {
    guard += 1;
    let moved = false;
    for (const id of [...pending]) {
      const preds = graph.edges.filter((edge) => edge.to === id).map((edge) => edge.from);
      if (preds.every((pred) => rank.has(pred) || !graph.nodes.has(pred))) {
        rank.set(id, preds.length ? Math.max(...preds.map((pred) => rank.get(pred) ?? 0)) + 1 : 0);
        pending.delete(id);
        moved = true;
      }
    }
    if (!moved) return null;
  }
  return pending.size ? null : rank;
}

function wrapLabel(label) {
  const chars = [...label];
  const width = 18;
  const lines = [];
  for (let index = 0; index < chars.length && lines.length < 5; index += width) {
    lines.push(chars.slice(index, index + width).join(""));
  }
  if (chars.length > width * 5) lines[lines.length - 1] = `${lines[lines.length - 1].slice(0, 16)}…`;
  return lines;
}

export function layoutFlowchart(source) {
  const graph = parseFlowchart(source);
  if (!graph) return null;
  const rank = ranksOf(graph);
  if (!rank) return null;
  const horizontal = graph.direction === "LR" || graph.direction === "RL";
  const boxes = new Map();
  for (const [id, label] of graph.nodes) {
    const lines = wrapLabel(label);
    const longest = Math.max(...lines.map((line) => [...line].length));
    boxes.set(id, {
      id,
      label,
      lines,
      w: Math.max(96, Math.min(280, longest * 14 + 28)),
      h: 20 + lines.length * 18,
      rank: rank.get(id) ?? 0,
    });
  }
  const groups = [];
  for (const box of boxes.values()) {
    groups[box.rank] = groups[box.rank] || [];
    groups[box.rank].push(box);
  }
  const gap = 28;
  const span = (group, field) => group.reduce((sum, box) => sum + box[field], 0) + gap * (group.length - 1);
  const maxSpan = Math.max(...groups.map((group) => span(group, horizontal ? "h" : "w")));
  let cursor = 20;
  for (const group of groups) {
    const along = horizontal ? "h" : "w";
    const across = horizontal ? "w" : "h";
    let offset = 20 + Math.max(0, (maxSpan - span(group, along)) / 2);
    let thickest = 0;
    for (const box of group) {
      if (horizontal) {
        box.x = cursor;
        box.y = offset;
      } else {
        box.x = offset;
        box.y = cursor;
      }
      offset += box[along] + gap;
      thickest = Math.max(thickest, box[across]);
    }
    cursor += thickest + 56;
  }
  const nodes = [...boxes.values()];
  const width = Math.max(...nodes.map((box) => box.x + box.w)) + 20;
  const height = Math.max(...nodes.map((box) => box.y + box.h)) + 20;
  const edges = graph.edges.map((edge) => {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    if (horizontal) {
      return { x1: from.x + from.w, y1: from.y + from.h / 2, x2: to.x, y2: to.y + to.h / 2 };
    }
    return { x1: from.x + from.w / 2, y1: from.y + from.h, x2: to.x + to.w / 2, y2: to.y };
  });
  return { width, height, nodes, edges };
}

function svgEl(name) {
  return document.createElementNS("http://www.w3.org/2000/svg", name);
}

let figureSeq = 0;

export function mountFlowcharts(root) {
  if (!root?.querySelectorAll) return;
  root.querySelectorAll(".md-preview pre").forEach((pre) => {
    if (pre.closest("details")) return;
    const graph = layoutFlowchart(pre.textContent || "");
    if (!graph) return;
    const figure = document.createElement("figure");
    figure.className = "flow-figure";
    const svg = svgEl("svg");
    svg.setAttribute("viewBox", `0 0 ${graph.width} ${graph.height}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "流程图");
    const markerId = `flow-arrow-${figureSeq += 1}`;
    for (const edge of graph.edges) {
      const path = svgEl("path");
      const mid = (edge.y1 + edge.y2) / 2;
      const horizontal = Math.abs(edge.x2 - edge.x1) > Math.abs(edge.y2 - edge.y1) && edge.y1 === edge.y2;
      path.setAttribute("d", horizontal
        ? `M ${edge.x1} ${edge.y1} L ${edge.x2} ${edge.y2}`
        : `M ${edge.x1} ${edge.y1} L ${edge.x1} ${mid} L ${edge.x2} ${mid} L ${edge.x2} ${edge.y2}`);
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "#0f766e");
      path.setAttribute("stroke-width", "1.5");
      path.setAttribute("marker-end", `url(#${markerId})`);
      svg.append(path);
    }
    const marker = svgEl("marker");
    marker.setAttribute("id", markerId);
    marker.setAttribute("markerWidth", "8");
    marker.setAttribute("markerHeight", "8");
    marker.setAttribute("refX", "6");
    marker.setAttribute("refY", "3");
    marker.setAttribute("orient", "auto");
    const head = svgEl("path");
    head.setAttribute("d", "M 0 0 L 6 3 L 0 6 z");
    head.setAttribute("fill", "#0f766e");
    marker.append(head);
    const defs = svgEl("defs");
    defs.append(marker);
    svg.prepend(defs);
    for (const box of graph.nodes) {
      const rect = svgEl("rect");
      rect.setAttribute("x", String(box.x));
      rect.setAttribute("y", String(box.y));
      rect.setAttribute("width", String(box.w));
      rect.setAttribute("height", String(box.h));
      rect.setAttribute("rx", "8");
      rect.setAttribute("fill", "#f4fbf8");
      rect.setAttribute("stroke", "#0f766e");
      const text = svgEl("text");
      text.setAttribute("x", String(box.x + box.w / 2));
      text.setAttribute("y", String(box.y + 22));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", "#101828");
      text.setAttribute("font-size", "13");
      box.lines.forEach((line, index) => {
        const span = svgEl("tspan");
        span.setAttribute("x", String(box.x + box.w / 2));
        if (index) span.setAttribute("dy", "18");
        span.textContent = line;
        text.append(span);
      });
      svg.append(rect, text);
    }
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "流程图源码";
    const source = document.createElement("pre");
    source.textContent = (pre.textContent || "").trim();
    details.append(summary, source);
    figure.append(svg, details);
    pre.replaceWith(figure);
  });
}

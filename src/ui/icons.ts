import { setIcon } from "obsidian";

const paths: Record<string, string> = {
  chapters: "M4 6h16M4 12h16M4 18h10",
  context: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M16 3.13a4 4 0 0 1 0 7.75",
  threads: "M6 3v12 M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M18 9c0 6-6 3-6 9",
  checks: "M9 11l3 3L22 4 M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11",
  plus: "M12 5v14M5 12h14",
  sort: "M11 5h10M11 9h7M11 13h4M3 17l3 3 3-3M6 4v16",
  export: "M12 3v12M7 10l5 5 5-5 M5 21h14",
  refresh: "M20 6v5h-5 M4 18v-5h5 M18.5 9A7 7 0 0 0 6 6.5L4 11 M5.5 15A7 7 0 0 0 18 17.5l2-4.5",
  arrow: "M9 18l6-6-6-6",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20 M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z",
  link: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
};

export function icon(name: keyof typeof paths | string, size = 16): HTMLElement {
  const span = document.createElement("span");
  span.className = "moxu-icon";
  span.setAttribute("aria-hidden", "true");
  if (paths[name]) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", paths[name]);
    svg.append(path);
    span.append(svg);
  } else {
    setIcon(span, name);
  }
  return span;
}

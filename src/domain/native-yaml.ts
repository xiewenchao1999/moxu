import * as obsidian from "obsidian";

let resolved = false;
let parser: ((yaml: string) => unknown) | undefined;

/** Resolve once so tests and older runtimes without parseYaml keep the JS path. */
export function nativeYamlParser(): ((yaml: string) => unknown) | undefined {
  if (!resolved) {
    resolved = true;
    const candidate = (obsidian as { parseYaml?: unknown }).parseYaml;
    if (typeof candidate === "function") parser = candidate as (yaml: string) => unknown;
  }
  return parser;
}

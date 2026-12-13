import { createHash } from "node:crypto";
import { sha256Hex } from "./sha256";

/**
 * Desktop-only Obsidian builds use Node's audited SHA-256 implementation.
 * The known-vector probe and per-call fallback keep a digest failure from
 * breaking read scans. Write-path CAS checks stay synchronous.
 */
export type AsyncSha256 = (raw: string | Uint8Array) => Promise<string>;

let platformDigest: AsyncSha256 | undefined;
let probe: Promise<boolean> | undefined;

function defaultNodeSha256(): AsyncSha256 {
  return async (input) => {
    const hash = createHash("sha256");
    hash.update(input);
    return hash.digest("hex");
  };
}

export function configureAsyncSha256(implementation?: AsyncSha256): void {
  platformDigest = implementation;
  probe = undefined;
}

export function resetAsyncSha256ForTests(): void {
  platformDigest = undefined;
  probe = undefined;
}

export function sha256HexAsync(input: string | Uint8Array): Promise<string> {
  if (!probe) {
    probe = (async () => {
      const candidate = platformDigest ?? defaultNodeSha256();
      try {
        const known = await candidate("moxu-sha256-probe");
        if (known !== sha256Hex("moxu-sha256-probe")) throw new Error("sha256 mismatch");
        platformDigest = candidate;
        return true;
      } catch {
        platformDigest = undefined;
        return false;
      }
    })();
  }
  return probe.then((ok) => {
    if (!ok || !platformDigest) return sha256Hex(input);
    return platformDigest(input).catch(() => sha256Hex(input));
  });
}

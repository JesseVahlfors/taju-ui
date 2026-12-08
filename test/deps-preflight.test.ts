import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import manifest from "../package.json";

const sourceLock = new URL("../bun.lock", import.meta.url);
const sourceCheck = new URL("../scripts/check-bun.ts", import.meta.url);
const { typescript: _typescript, ...staleDevDependencies } = manifest.devDependencies;

const cases = [
  {
    name: "refuses a mismatched Bun before starting a frozen install",
    expectedVersion: "0.0.0",
    expectedError: `This checkout requires Bun 0.0.0. Found Bun ${Bun.version}.`,
    forbiddenOutput: "bun install",
  },
  {
    name: "refuses a stale frozen lockfile without modifying it",
    expectedVersion: manifest.engines.bun,
    expectedError: "lockfile had changes, but lockfile is frozen",
    forbiddenOutput: "This checkout requires Bun",
  },
];

for (const { name, expectedVersion, expectedError, forbiddenOutput } of cases) {
  test(name, async () => {
    const fixture = await mkdtemp(join(tmpdir(), "taju-preflight-"));
    try {
      const scripts = join(fixture, "scripts");
      const lockfile = join(fixture, "bun.lock");
      const originalLock = await readFile(sourceLock);

      await mkdir(scripts);
      await copyFile(sourceCheck, join(scripts, "check-bun.ts"));
      await writeFile(lockfile, originalLock);
      // Both manifests are stale so the mismatch case also tests refusal order.
      await writeFile(
        join(fixture, "package.json"),
        JSON.stringify({
          ...manifest,
          engines: { ...manifest.engines, bun: expectedVersion },
          devDependencies: staleDevDependencies,
        }),
      );

      const result = Bun.spawnSync([process.execPath, "run", "deps:preflight"], {
        cwd: fixture,
        env: { ...process.env, BUN_CONFIG_NO_DOTENV: "1" },
      });
      const output = result.stdout.toString() + result.stderr.toString();
      expect(result.exitCode).toBe(1);
      expect(output).toContain(expectedError);
      // Bun echoes the entire script before running it, including the install clause.
      const diagnostics = output
        .split("\n")
        .filter((line) => !line.startsWith("$ "))
        .join("\n");
      expect(diagnostics).not.toContain(forbiddenOutput);
      expect(await readFile(lockfile)).toEqual(originalLock);
      expect(existsSync(join(fixture, "node_modules"))).toBe(false);
    } finally {
      await rm(fixture, { recursive: true, force: true });
    }
  });
}

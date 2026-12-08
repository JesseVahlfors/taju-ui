import manifest from "../package.json";

const expectedVersion = manifest.engines.bun;

if (Bun.version !== expectedVersion) {
  console.error(`This checkout requires Bun ${expectedVersion}. Found Bun ${Bun.version}.`);
  process.exit(1);
}

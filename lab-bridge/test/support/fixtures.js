import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

export function loadFixture(name) {
  return readFileSync(join(root, name), "latin1")
    .split("\n")
    .filter((line) => line.length > 0 && !line.startsWith("#"));
}

export function allFixtures() {
  return ["c311", "e411"].flatMap((model) =>
    readdirSync(join(root, model))
      .filter((file) => file.endsWith(".txt"))
      .map((file) => ({ name: `${model}/${file}`, records: loadFixture(`${model}/${file}`) })),
  );
}

/**
 * The Docker build copies the workspace manifests by hand, and a workspace
 * that is missing from that list breaks `bun install --frozen-lockfile`
 * inside the image: the lockfile names the workspace, but the disk of the
 * build stage does not have it.
 *
 * That is exactly what happened with packages/apply (JH-052): the image did
 * not build at all, and the error only showed up in a Docker build, not in
 * the tests. This test is the guard for that.
 */
import { describe, expect, it } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const DOCKERFILE = join(ROOT, "docker", "Dockerfile");

/** Every workspace directory of the monorepo, as "packages/apply" etc. */
function workspaceDirs(): string[] {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8"),
  ) as { workspaces: string[] };

  const dirs: string[] = [];
  for (const pattern of manifest.workspaces) {
    // Only the "dir/*" form is used, so only that form is expanded.
    const parent = pattern.replace(/\/\*$/, "");
    for (const entry of readdirSync(join(ROOT, parent), { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (!existsSync(join(ROOT, parent, entry.name, "package.json"))) continue;
      dirs.push(`${parent}/${entry.name}`);
    }
  }
  return dirs.sort();
}

describe("the Docker image", () => {
  it("copies the manifest of every workspace", () => {
    const dockerfile = readFileSync(DOCKERFILE, "utf8");
    const missing = workspaceDirs().filter(
      (dir) => !dockerfile.includes(`COPY ${dir}/package.json`),
    );
    // A missing manifest means the image cannot install its dependencies.
    expect(missing).toEqual([]);
  });

  it("installs with the frozen lockfile", () => {
    const dockerfile = readFileSync(DOCKERFILE, "utf8");
    // The lockfile has to match the manifests, or the build is not
    // reproducible and the install can drift from the host.
    expect(dockerfile).toContain("bun install --frozen-lockfile");
  });
});

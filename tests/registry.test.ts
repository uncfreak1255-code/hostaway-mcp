import { expect, test } from "vitest";

import pkg from "../package.json" with { type: "json" };
import registry from "../server.json" with { type: "json" };

test("the MCP registry advertises the released npm package over stdio", () => {
  expect(registry.name).toBe(pkg.mcpName);
  expect(registry.version).toBe(pkg.version);
  expect(registry.packages.filter((entry) => entry.registryType === "npm")).toEqual([
    expect.objectContaining({
      identifier: pkg.name,
      version: pkg.version,
      transport: { type: "stdio" }
    })
  ]);
});

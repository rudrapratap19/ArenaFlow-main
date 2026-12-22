import { build } from "esbuild";
import { copyFile } from "node:fs/promises";
await build({
  entryPoints: ["test/runtime.ts"],
  bundle: true,
  format: "esm",
  outfile: "../.dart_tool/day4/runtime.js",
});
await copyFile("test/runtime.capnp", "../.dart_tool/day4/runtime.capnp");

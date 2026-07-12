import * as esbuild from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

// Static files copied verbatim into dist/
cpSync("src/manifest.json", "dist/manifest.json");
cpSync("icons", "dist/icons", { recursive: true });
cpSync("src/popup/popup.html", "dist/popup/popup.html");
cpSync("src/popup/popup.css", "dist/popup/popup.css");
cpSync("src/options/options.html", "dist/options/options.html");
cpSync("src/options/options.css", "dist/options/options.css");

/** @type {esbuild.BuildOptions} */
const options = {
  entryPoints: {
    background: "src/background.ts",
    content: "src/content.ts",
    "popup/popup": "src/popup/popup.ts",
    "options/options": "src/options/options.ts",
  },
  bundle: true,
  format: "iife",
  target: "safari16",
  outdir: "dist",
  sourcemap: watch ? "inline" : false,
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}

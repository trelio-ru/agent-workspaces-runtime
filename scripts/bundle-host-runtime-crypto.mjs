import { fileURLToPath } from "node:url";
import { build } from "esbuild";

// Fold both profiles into the existing shipped codec. The signed package
// keeps its file limit and an installed host needs no npm resolution.
export const bundleHostRuntimeCrypto = async () => {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL("../host-runtime/scripts/trelio-company-encryption.mjs", import.meta.url))],
    bundle: true,
    write: false,
    target: "node22",
    platform: "node",
    format: "esm",
    logLevel: "silent",
  });
  return outputFiles[0].contents;
};

#!/usr/bin/env node

/**
 * Builds the independently publishable Trelio host runtime package.
 *
 * The bootstrap travels as data in the signed installer. The package
 * cannot select an unsigned entry point from a checkout or a marketplace.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectModuleInvocation } from "../host-runtime/scripts/trelio-local-path.mjs";
import { readMcpBootstrap, MCP_BOOTSTRAP_FILES } from "../host-runtime/scripts/trelio-mcp-bootstrap.mjs";
import { buildAgentSkillPackage } from "../host-runtime/scripts/trelio-workspace.mjs";
import { bundleHostRuntimeModules } from "./bundle-host-runtime-modules.mjs";
import { bundleHostRuntimeCrypto } from "./bundle-host-runtime-crypto.mjs";
import { validateWindowsPrivateWorker } from "./validate-windows-private-worker.mjs";
import {
  hostRuntimeScripts, includesHostRuntimeScript, nativeSourceDirectories, visualDependencyFiles, windowsWorkerFiles,
} from "./host-runtime-package-layout.mjs";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_SOURCE = path.join(REPOSITORY_ROOT, hostRuntimeScripts);

const parseArguments = (rawArguments) => {
  const values = {};

  for (let index = 0; index < rawArguments.length; index += 2) {
    const flag = rawArguments[index];
    const value = rawArguments[index + 1];
    if (!flag?.startsWith("--") || !value) {
      throw new Error("Use --runtime-version X.Y.Z --output /path/runtime.skillpkg.");
    }
    values[flag.slice(2)] = value;
  }

  if (!/^\d+\.\d+\.\d+$/u.test(values["runtime-version"] || "")) {
    throw new Error("--runtime-version must use stable X.Y.Z format.");
  }
  if (!values.output) throw new Error("--output is required.");
  return values;
};

export const stageHostRuntime = async (stagingDirectory) => {
  const nativeRoot = path.join(SCRIPT_SOURCE, "native-private-process");
  await validateWindowsPrivateWorker(nativeRoot);
  const targetScripts = path.join(stagingDirectory, "scripts");
  await fs.mkdir(targetScripts, { recursive: true });
  // The hosted Windows build is an immutable input, validated against source
  // and each PE machine/hash before it enters the signed all-platform package.
  for (const relative of windowsWorkerFiles) {
    const target = path.join(targetScripts, "native-private-process", relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(nativeRoot, relative), target);
  }
  const entries = await fs.readdir(SCRIPT_SOURCE, { withFileTypes: true });
  // The visual browser installs exact dependencies from these reviewed lock
  // files into its own managed cache. Never package developer node_modules.
  const visualDependencies = path.join(targetScripts, 'visual-browser-dependencies');
  await fs.mkdir(visualDependencies, { recursive: true });
  for (const name of visualDependencyFiles) {
    await fs.copyFile(path.join(SCRIPT_SOURCE, 'visual-browser-dependencies', name), path.join(visualDependencies, name));
  }

  for (const entry of entries) {
    if (entry.name === "trelio-mcp-bootstrap.mjs") {
      // Комплект установщика входит под ту же подпись, что и рантайм.
      // Встраиваем исходные байты как данные без импорта исполняемого
      // загрузчика и без дополнительных записей в ограниченном v1-пакете.
      const files = (await readMcpBootstrap()).map(([name, bytes]) => [name, bytes.toString("base64")]);
      await fs.writeFile(path.join(targetScripts, entry.name), [
        "export const MCP_BOOTSTRAP_FILES = " + JSON.stringify(MCP_BOOTSTRAP_FILES) + ";",
        "const files = " + JSON.stringify(files) + ";",
        'export const readMcpBootstrap = async () => files.map(([name, data]) => [name, Buffer.from(data, "base64")]);',
        "",
      ].join("\n"));
      continue;
    }
    if (entry.name === "trelio-company-encryption-v2.mjs") continue;
    if (entry.name === "trelio-company-encryption.mjs") {
      await fs.writeFile(path.join(targetScripts, entry.name), await bundleHostRuntimeCrypto());
      continue;
    }
    if (entry.isFile() && includesHostRuntimeScript(entry.name)) {
      await fs.copyFile(
        path.join(SCRIPT_SOURCE, entry.name),
        path.join(targetScripts, entry.name),
      );
    }
  }

  // The browser-fill and Keychain helpers are compiled locally from reviewed
  // source. The package has no user values, device sessions or local binaries.
  for (const directory of nativeSourceDirectories) {
    await fs.cp(path.join(SCRIPT_SOURCE, directory), path.join(targetScripts, directory),
      { recursive: true, errorOnExist: true });
  }
};

// Consume a disposable staged tree. The ordinary v1 packer is still the last
// step, so no host-only exception can leak into the skill verifier.
export const packHostRuntime = async (stagingDirectory, runtimeVersion) => {
  const runtimeFileCount = await bundleHostRuntimeModules(path.join(stagingDirectory, "scripts"));
  const packageBytes = await buildAgentSkillPackage({
    skillId: "trelio-host-runtime",
    runtimeVersion,
    sourceDirectory: stagingDirectory,
    entrypointPath: "scripts/trelio-host-runtime-entry.mjs",
    interpreter: "node",
    capabilities: ["local-session", "network"],
  });
  return { packageBytes, runtimeFileCount };
};

const main = async () => {
  const options = parseArguments(process.argv.slice(2));
  const stagingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "trelio-host-runtime-package-"));

  try {
    await stageHostRuntime(stagingDirectory);
    const { packageBytes, runtimeFileCount } = await packHostRuntime(stagingDirectory, options["runtime-version"]);
    const outputPath = path.resolve(options.output);
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, packageBytes, { flag: "wx", mode: 0o600 });
    process.stdout.write(`${JSON.stringify({
      ok: true,
      outputPath,
      runtimeVersion: options["runtime-version"],
      runtimeFileCount,
      sizeBytes: packageBytes.byteLength,
    })}\n`);
  } finally {
    await fs.rm(stagingDirectory, { recursive: true, force: true });
  }
};

if (isDirectModuleInvocation(import.meta.url)) await main();

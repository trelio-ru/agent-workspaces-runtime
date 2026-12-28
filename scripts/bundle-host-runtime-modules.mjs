import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";
import { normalizeAgentSkillPackagePath } from "../host-runtime/scripts/trelio-workspace.mjs";

// This is the host inventory after the existing offline company codec is
// built. The public v1 envelope and the verifier installed on users' devices
// still accept at most 100 records, including native workers and lockfiles.
export const HOST_RUNTIME_MAX_FILES = 1_000;

// Keep executable paths, lazy boundaries and modules shared between processes
// or loaded directly by installed integrations (notably DeepSeek) stable.
// New private modules follow their ESM imports automatically. A new standalone
// program (including a worker started by filename) needs a physical path here.
const physicalModules = new Set(`
  agent-diagnostics agent-guidance-search agent-response-projection agent-skill-budget
  bridge-http-diagnostics browser-http browser-policy browser-session browser-text
  codex-conversation codex-routing company-encryption component-versions context-recovery
  context-search-matching diagnostic-journal diagnostic-observation diagnostic-reporter
  encrypted-workspace-storage folder-onboarding git hook-private-session hook-startup-diagnostic
  hook-tool-identity host-runtime-entry host-runtime-recovery installation-diagnostic
  instruction-reuse local-attachments local-context local-continuation local-path mcp-results
  mcp-startup-trace mirror-retention native-checkpoint process-diagnostics proposal-local-files
  proposal-route-guard public-service-diagnostic remote-mcp-oauth-vault remote-mcp-oauth
  remote-mcp runtime-attestation runtime-chat-binding runtime-proof-preparation runtime-session-limits
  runtime-session search-selection secret-browser-native secret-browser secret-chat secret-generate
  skill-accounts skill-admission skill-secret-setup subscription-antigravity subscription-claude
  subscription-codex subscription-deepseek subscription-opencode subscription-scheduler
  subscription-sources subscriptions task-events task-read-budget unfiled-context visual-bootstrap
  visual-browser visual-cookie-state visual-extension-browser visual-extension-worker visual-link-router
  visual-node visual-profile visual-result visual-session visual-store visual-worker workspace-directory
  workspace-files workspace-finish-progress workspace-finish-recovery workspace-text-chunks workspace
`.trim().split(/\s+/u).map(name => `trelio-${name}.mjs`));

// Only operate in the builder's disposable staging directory, never in an
// installed cache. Validate paths before private imports disappear into their
// owners. The standard packer separately checks the final bytes and modes.
export const bundleHostRuntimeModules = async stagingScripts => {
  const directory = await fs.realpath(stagingScripts);
  const paths = new Set();
  const modules = [];
  for (const entry of await fs.readdir(directory, { recursive: true, withFileTypes: true })) {
    const name = path.relative(directory, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
    if (entry.isDirectory()) continue;
    if (!entry.isFile()) throw new Error(`Invalid host runtime file: ${name}`);
    const key = normalizeAgentSkillPackagePath("scripts/" + name).toLowerCase();
    if (paths.has(key)) throw new Error(`Conflicting host runtime path: ${name}`);
    paths.add(key);
    if (paths.size > HOST_RUNTIME_MAX_FILES) throw new Error(`Host runtime exceeds ${HOST_RUNTIME_MAX_FILES} files.`);
    if (!name.includes("/") && name.endsWith(".mjs")) modules.push(name);
  }

  const roots = modules.filter(name => physicalModules.has(name)).sort();
  const privateModules = new Set(modules.filter(name => !physicalModules.has(name)));
  if (privateModules.size === 0) return paths.size;
  const compile = (entryPoints, splitting) => build({
    absWorkingDir: directory, entryPoints, outdir: directory, outExtension: { ".js": ".mjs" },
    bundle: true, splitting, metafile: true, write: false, platform: "node", target: "node22",
    format: "esm", packages: "external", logLevel: "silent",
    plugins: [{
      name: "host-runtime-surface",
      setup(builder) {
        // Keep references to other entry points native, including lazy imports.
        // Only private modules already selected by the reviewed layout may be
        // read by the bundler. Never resolve files outside staging or npm.
        builder.onResolve({ filter: /.*/ }, args => {
          if (args.kind === "entry-point") return;
          if (!args.path.startsWith(".")) return { path: args.path, external: true };
          const relative = path.relative(directory, path.resolve(args.resolveDir, args.path));
          if (privateModules.has(relative)) return { path: path.join(directory, relative) };
          return { path: args.path, external: true };
        });
      },
    }],
  });

  // Most internal modules have just one owner. Keep their dynamic imports
  // inside that root instead of spending a transport record per lazy module.
  // If two roots would get independent copies of the same state, compile
  // only the affected roots together with ESM code splitting instead.
  let result = await compile(roots, false);
  const owners = new Set();
  let shared = false;
  for (const output of Object.values(result.metafile.outputs)) {
    for (const name of Object.keys(output.inputs)) {
      if (owners.has(name)) shared = true;
      owners.add(name);
    }
  }
  const affected = roots.filter(name => result.metafile.inputs[name].imports.some(edge => !edge.external));
  if (shared) result = await compile(affected, true);
  for (const name of privateModules) {
    if (!Object.hasOwn(result.metafile.inputs, name)) {
      throw new Error(`Host module ${name} needs a reachable import or physical entry.`);
    }
  }
  // Keep the exact bytes of roots that have no internal dependencies, e.g.
  // Function#toString templates embedded into other clients. New shared
  // chunks go through the same v1 file and signature checks as named roots.
  for (const file of result.outputFiles) {
    const name = path.basename(file.path);
    if (physicalModules.has(name)) {
      if (!affected.includes(name)) continue;
      await fs.writeFile(file.path, file.contents);
    } else {
      await fs.writeFile(file.path, file.contents, { flag: "wx" });
    }
  }
  for (const name of privateModules) await fs.unlink(path.join(directory, name));
  return paths.size;
};

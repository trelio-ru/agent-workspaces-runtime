/** Optional Codex navigation and Run metadata. No model turn or chat inventory. */
import { DESKTOP_PROFILE_ORIGIN, FIPPO_SERVICE_ORIGIN } from "./trelio-public-service-diagnostic.mjs";
import { spawn } from "node:child_process";
import { connectionResource } from "./trelio-runtime-chat-binding.mjs";
import { constants as fsConstants } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from 'node:crypto';
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { projectFolderGitHistoryBlocker } from "./trelio-folder-onboarding.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const NAVIGATION_THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const FIPPO_LEGACY_WEB_ORIGINS = new Set([DESKTOP_PROFILE_ORIGIN, "https://fippo.ru"]);

export const normalizeCodexNavigationThreadId = (value) => (
  typeof value === "string" && value.length === 36 && NAVIGATION_THREAD_ID.test(value)
    ? value.toLowerCase()
    : null
);

/** The open child gets only the UUID over its invocation-local pipe. An
 * absent or malformed optional locator must not prevent ordinary Run work. */
export const readCodexNavigationThreadId = async (input) => {
  let value = "";
  for await (const chunk of input) {
    value += chunk.toString("utf8");
    if (value.length > 36) return null;
  }
  return normalizeCodexNavigationThreadId(value);
};

const ENV_KEYS = ["PATH", "HOME", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "SystemRoot", "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "TMPDIR", "CODEX_HOME"];
const titleEnvironment = (environment, { platform = process.platform } = {}) => {
  const selected = Object.fromEntries(ENV_KEYS
    .filter((key) => typeof environment[key] === "string")
    .map((key) => [key, environment[key]]));
  if (platform === "win32") {
    // Codex starts bundled MCP processes itself. Its ordinary Windows .cmd
    // discovery/interpreter needs these public OS process variables even when
    // the model child receives a narrowed environment. Losing them can select
    // the extensionless POSIX launcher and fail with Windows error 193 before
    // MCP initialize. This preserves the same launcher, never shell:true or a
    // second resolver, and still excludes credentials and inherited chat IDs.
    for (const canonical of ["ComSpec", "PATHEXT"]) {
      const values = Object.entries(environment)
        .filter(([key, value]) => key.toLowerCase() === canonical.toLowerCase() && typeof value === "string")
        .map(([, value]) => value);
      // A native Windows environment has case-insensitive names. Normalize to
      // one child key; an inconsistent synthetic map must not choose an alias.
      if (values.length && new Set(values).size === 1) selected[canonical] = values[0];
    }
  }
  return selected;
};

// Share one absolute budget across native discovery, executable verification,
// cold App Server startup and all pages of one metadata read. Passing the
// caller's signal still permits earlier cancellation (notably title sync).
const CODEX_METADATA_TIMEOUT_MS = 30_000;

/** A fixed public AppModel query in the SAME signed worker. It accepts no
 * package/path/PID selector and never enters the ACL/DPAPI request protocol.
 * Raw child errors and paths never become diagnostic messages. */
export const readWindowsCodexPackagePath = async ({signal=AbortSignal.timeout(CODEX_METADATA_TIMEOUT_MS),spawnProcess=spawn,selectWorker}={}) => {
  if(signal?.aborted)return null;
  try{
    const selected=await (selectWorker??(async()=>{
      const {windowsPrivateWorkerOptions}=await import('./trelio-hook-private-session.mjs');return windowsPrivateWorkerOptions();
    }))();
    if(signal?.aborted)return null;
    return await new Promise(resolve=>{
      let child,done=false,output='';const end=value=>{if(done)return;done=true;signal?.removeEventListener('abort',abort);child?.kill();resolve(value);};
      const abort=()=>end(null);signal?.addEventListener('abort',abort,{once:true});
      try{
        child=spawnProcess(selected.executable,['--codex-package-path'],{shell:false,windowsHide:true,stdio:['ignore','pipe','ignore'],
          env:{SystemRoot:process.env.SystemRoot??process.env.SYSTEMROOT??'C:\\Windows',PATH:''}});
        child.once('error',abort);child.stdout.on('error',abort);
        child.stdout.on('data',chunk=>{output+=chunk.toString('utf8');if(Buffer.byteLength(output)>24_000)abort();});
        child.once('close',code=>{
          if(done)return;if(code!==0||signal?.aborted)return end(null);
          try{const value=JSON.parse(output),keys=Object.keys(value).sort().join(',');
            if(value.schemaVersion!==1||value.state!=='available'||keys!=='pathBase64,schemaVersion,state'
              ||typeof value.pathBase64!=='string'||value.pathBase64.length>22_000)return end(null);
            const bytes=Buffer.from(value.pathBase64,'base64'),directory=bytes.toString('utf8');
            if(bytes.toString('base64')!==value.pathBase64||!Buffer.from(directory,'utf8').equals(bytes)
              ||!/^[a-z]:[\\/]/iu.test(directory)||/[\x00-\x1f\x7f]/u.test(directory))return end(null);
            end(directory);
          }catch{end(null);}
        });
      }catch{end(null);}
    });
  }catch{return null;}
};

const WINDOWS_CODEX_FILES=['codex.exe','codex-code-mode-host.exe','codex-windows-sandbox-setup.exe','codex-command-runner.exe'];
/** Vendor relocation selection observed in the installed public desktop
 * resource. This is NOT a search through cache versions: the current user's
 * exact registered Store package supplies four immutable source binaries.
 * Their ordered filename/NUL/SHA256hex/NUL digest chooses one exact copy.
 * We verify that existing copy only; never relocate, repair, execute Store
 * internals or change an ACL. A package update invalidates this observation.
 */
const resolveWindowsDesktopCodex = async (environment,{filesystem,signal,readPackagePath}) => {
  const win=path.win32,equal=(a,b)=>win.normalize(a).toLowerCase()===win.normalize(b).toLowerCase();
  const local=value=>typeof value==='string'&&/^[a-z]:\\/iu.test(value)&&!/[\x00-\x1f\x7f]/u.test(value);
  try{
    if(!local(environment.LOCALAPPDATA))return null;
    signal?.throwIfAborted();const packageRoot=await readPackagePath({signal});if(!local(packageRoot))return null;
    const realPackage=await filesystem.realpath(packageRoot),realLocal=await filesystem.realpath(environment.LOCALAPPDATA);
    if(!equal(realPackage,packageRoot))return null;
    const directories=async(root,parts)=>{
      let current=root;
      for(const part of ['',...parts]){if(part)current=win.join(current,part);signal?.throwIfAborted();
        const stat=await filesystem.lstat(current);if(stat.isSymbolicLink()||!stat.isDirectory()
          ||!equal(await filesystem.realpath(current),current))throw Error('unavailable');}
      return current;
    };
    const sourceRoot=await directories(realPackage,['app','resources']);
    const copyRoot=await directories(realLocal,['OpenAI','Codex','bin']);
    const hashFile=async candidate=>{
      signal?.throwIfAborted();const before=await filesystem.lstat(candidate);
      if(before.isSymbolicLink()||!before.isFile()||before.size<1||before.size>512*1024*1024
        ||!equal(await filesystem.realpath(candidate),candidate))throw Error('unavailable');
      const handle=await filesystem.open(candidate,'r');const hash=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024);
      let total=0;try{for(;;){signal?.throwIfAborted();const {bytesRead}=await handle.read(buffer,0,buffer.length,null);if(!bytesRead)break;
        total+=bytesRead;if(total>before.size)throw Error('unavailable');hash.update(buffer.subarray(0,bytesRead));}}
      finally{await handle.close();}
      const after=await filesystem.lstat(candidate);signal?.throwIfAborted();
      if(total!==before.size||after.isSymbolicLink()||!after.isFile()||!equal(await filesystem.realpath(candidate),candidate)
        ||['size','mtimeMs','ctimeMs','ino','dev'].some(key=>after[key]!==before[key]))throw Error('unavailable');
      return {size:total,digest:hash.digest('hex')};
    };
    const selectedHash=crypto.createHash('sha256'),sources=[];
    for(const name of WINDOWS_CODEX_FILES){const source=await hashFile(win.join(sourceRoot,name));sources.push(source);
      selectedHash.update(name);selectedHash.update('\0');selectedHash.update(source.digest);selectedHash.update('\0');}
    const selected=await directories(copyRoot,[selectedHash.digest('hex').slice(0,16)]);
    for(let i=0;i<WINDOWS_CODEX_FILES.length;i++){const copy=await hashFile(win.join(selected,WINDOWS_CODEX_FILES[i]));
      if(copy.size!==sources[i].size||copy.digest!==sources[i].digest)return null;}
    signal?.throwIfAborted();const current=await readPackagePath({signal});
    if(!current||!equal(current,packageRoot))return null;
    signal?.throwIfAborted();return win.join(selected,'codex.exe');
  }catch{return null;}
};

/** Official per-user standalone installation, not the Store app's protected
 * internal binary. The installer intentionally uses current/bin junctions.
 * Resolve only that exact visible command and selected release; canonical
 * containment, regular companion files and a final selection read-back allow
 * these documented junctions without accepting an arbitrary reparse target.
 * No cache scan, shell, installation, PATH edit or runtime copy occurs here.
 */
const resolveWindowsStandaloneCodex = async (environment,{filesystem,signal}) => {
  const win=path.win32, local=value=>typeof value==='string'&&/^[a-z]:\\/iu.test(value)&&!/[\x00-\x1f]/u.test(value);
  const equal=(a,b)=>win.normalize(a).toLowerCase()===win.normalize(b).toLowerCase();
  const codexHome=environment.CODEX_HOME || (local(environment.USERPROFILE)?win.join(environment.USERPROFILE,'.codex'):null);
  if(!local(environment.LOCALAPPDATA)||!local(codexHome))return null;
  const root=win.join(codexHome,'packages','standalone'),releases=win.join(root,'releases'),current=win.join(root,'current');
  const visible=win.join(environment.LOCALAPPDATA,'Programs','OpenAI','Codex','bin','codex.exe');
  try{
    signal?.throwIfAborted();
    const realHome=await filesystem.realpath(codexHome),realRoot=await filesystem.realpath(root);
    const realReleases=await filesystem.realpath(releases),selected=await filesystem.realpath(current);
    if(!equal(realRoot,win.join(realHome,'packages','standalone'))||!equal(realReleases,win.join(realRoot,'releases'))
      ||(await filesystem.lstat(root)).isSymbolicLink()||(await filesystem.lstat(releases)).isSymbolicLink())return null;
    signal?.throwIfAborted();
    const releaseName=win.relative(realReleases,selected);
    if(!/^[0-9][a-z0-9._-]{0,159}$/iu.test(releaseName)||!(await filesystem.stat(selected)).isDirectory())return null;
    const executable=await filesystem.realpath(visible);
    if((await filesystem.lstat(visible)).isSymbolicLink())return null;
    const modern=equal(executable,win.join(selected,'bin','codex.exe'));
    if(!modern&&!equal(executable,win.join(selected,'codex.exe')))return null;
    const files=modern?['codex-package.json','bin\\codex.exe','bin\\codex-code-mode-host.exe','codex-path\\rg.exe',
      'codex-resources\\codex-command-runner.exe','codex-resources\\codex-windows-sandbox-setup.exe']
      :['codex.exe','codex-resources\\codex-command-runner.exe','codex-resources\\codex-windows-sandbox-setup.exe','codex-resources\\rg.exe'];
    for(const relative of files){
      signal?.throwIfAborted();const candidate=win.join(selected,relative);
      if(!equal(await filesystem.realpath(candidate),candidate)||(await filesystem.lstat(candidate)).isSymbolicLink()
        ||!(await filesystem.stat(candidate)).isFile())return null;
    }
    // A concurrent installer retarget is not permission to combine two releases
    // or retry discovery. The next ordinary invocation can observe it afresh.
    if(!equal(await filesystem.realpath(current),selected)||!equal(await filesystem.realpath(visible),executable))return null;
    signal?.throwIfAborted();return executable;
  }catch{return null;}
};

const resolveCodexExecutable = async (environment,{platform=process.platform,filesystem=fs,signal=AbortSignal.timeout(CODEX_METADATA_TIMEOUT_MS),readPackagePath=readWindowsCodexPackagePath}={}) => {
  const paths=platform==='win32'?path.win32:path.posix;
  const filename = platform === "win32" ? "codex.exe" : "codex";
  const candidates = (environment.PATH || (platform==='win32'?environment.Path:'') || "").split(paths.delimiter)
    .filter((directory) => paths.isAbsolute(directory)).map((directory) => paths.join(directory, filename));
  // Desktop may launch MCP with a restricted PATH. These are exact standard
  // bundle locations, not a search through another app's private chat storage.
  if (platform === "darwin") {
    for (const app of ["ChatGPT", "Codex"]) {
      candidates.push(`/Applications/${app}.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex`);
    }
  }
  for (const candidate of candidates) {
    try {
      signal?.throwIfAborted();const executable = await filesystem.realpath(candidate);
      if ((await filesystem.stat(executable)).isFile()&&!signal?.aborted) return executable;
    } catch { /* An unavailable CLI leaves the existing generic label intact. */ }
  }
  if(signal?.aborted)return null;
  if(platform!=='win32')return null;
  const desktop=await resolveWindowsDesktopCodex(environment,{filesystem,signal,readPackagePath});
  if(desktop||signal?.aborted)return desktop;
  return resolveWindowsStandaloneCodex(environment,{filesystem,signal});
};

/**
 * Fixed App Server requests only. Metadata readers never resume a thread or
 * load turns. Only an explicit local folder choice can reach project/create.
 * Keep paths in the private stdio pipe, out of argv and child diagnostics.
 */
const requestCodexMetadata = async (target, projection, {
  environment = process.env,
  executable,
  spawnProcess = spawn,
  signal,
  timeoutMs = CODEX_METADATA_TIMEOUT_MS,
} = {}) => {
  const create = projection === "project-create";
  const list = projection === "project-list";
  const exactProject = projection === "project-by-id";
  if (signal?.aborted || (!list && !(create ? safeDesktopProjectPath(target)
    : exactProject ? safeCodexProjectId(target) : UUID.test(String(target))))) return null;
  const deadline=AbortSignal.timeout(timeoutMs);signal=signal?AbortSignal.any([signal,deadline]):deadline;
  const started=performance.now();
  const resolvedExecutable = executable || await resolveCodexExecutable(environment,{signal});
  if (!resolvedExecutable || signal?.aborted) return null;
  const remaining=timeoutMs-(performance.now()-started);if(remaining<=0)return null;
  return new Promise((resolve) => {
    let child;
    let done = false;
    let timer;
    let pending = "";
    let bytes = 0;
    let initialized = false;
    let projectSelection = null;
    let listRequestId = 2;
    const projects = [];
    const finish = (value = null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      child?.stdin.destroy();
      child?.stdout.destroy();
      // A separate App Server is short-lived even after success. Never leave
      // a background subscriber/process behind to watch future renames.
      child?.kill("SIGKILL");
      resolve(value);
    };
    const abort = () => finish();
    const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
    try {
      child = spawnProcess(resolvedExecutable, ["app-server", "--listen", "stdio://"], {
        env: titleEnvironment(environment), shell: false, windowsHide: true,
        stdio: ["pipe", "pipe", "ignore"],
      });
      timer = setTimeout(abort, remaining);
      signal?.addEventListener("abort", abort, { once: true });
      child.on("error", abort);
      child.on("exit", abort);
      child.stdin.on("error", abort);
      child.stdout.on("error", abort);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        if (done) return;
        bytes += Buffer.byteLength(chunk);
        if (bytes > 256 * 1024) return finish();
        pending += chunk;
        let newline;
        while (!done && (newline = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          let message;
          try { message = JSON.parse(line); } catch { return finish(); }
          if (!object(message)) return finish();
          if (message.id === 1 && !initialized) {
            if (message.error || !message.result) return finish();
            initialized = true;
            send({ method: "initialized" });
            if (create) {
              // Stable across a lost reply or two simultaneous setup requests on
              // this computer. No writes to config.toml or native trust settings.
              const folder = target;
              const key = crypto.createHash("sha256").update("fippo-project\0")
                .update(process.platform === "win32" ? folder.toLowerCase() : folder).digest("hex");
              send({ id: 2, method: "project/create", params: {
                idempotencyKey: key, name: path.basename(folder), roots: [{ path: folder }],
              } });
            } else if (list) send({ id: listRequestId, method: "project/list", params: { limit: 100 } });
            else if (exactProject) send({ id: 2, method: "project/read", params: { projectId: target } });
            else send({ id: 2, method: "thread/read", params: { threadId: target, includeTurns: false } });
          } else if (initialized && create && message.id === 2) {
            // The separate catalog read below is authoritative even when this
            // reply is lost. Never replay a creation on an ambiguous result.
            return finish(message.error ? null : projectFolderEntry(message.result?.project));
          } else if (initialized && list && message.id === listRequestId) {
            const page = message.result?.data;
            const cursor = message.result?.nextCursor;
            if (message.error || !Array.isArray(page) || page.length > 100) return finish();
            projects.push(...page.map(project => projectFolderEntry(project)).filter(Boolean));
            if (cursor == null) return finish(projects);
            // A partial catalog cannot prove a folder is absent. Bound the
            // read and require the user to open the intended project if needed.
            if (listRequestId >= 4 || typeof cursor !== "string" || !cursor || cursor.length > 4096) return finish();
            send({ id: ++listRequestId, method: "project/list", params: { limit: 100, cursor } });
          } else if (initialized && exactProject && message.id === 2) {
            const project = message.result?.project;
            return finish(!message.error && project?.id === target ? projectFolderEntry(project) : null);
          } else if (message.id === 2 && initialized && !projectSelection) {
            const thread = message.result?.thread;
            if (message.error || thread?.id !== target) return finish();
            if (projection === "title") {
              const title = typeof thread.name === "string" ? thread.name.trim() : "";
              return finish(title && title.length <= 500 ? title : null);
            }
            if (projection === "existing-binding" && thread.projectId === null) {
              // Codex can open a persistent chat in a local directory without
              // a project ID. Browser recovery and instruction maintenance
              // may use this exact directory only with an existing binding.
              const cwd = codexLocalThreadDirectory(thread);
              return finish(cwd ? { folderPath: path.resolve(cwd) } : null);
            }
            projectSelection = codexThreadProjectSelection(thread);
            if (!projectSelection) return finish();
            send({ id: 3, method: "project/read", params: { projectId: projectSelection.projectId } });
          } else if (message.id === 3 && projectSelection) {
            return finish(message.error ? null : selectCodexProjectFolder(message.result?.project, projectSelection));
          }
        }
      });
      send({ id: 1, method: "initialize", params: projection === "title"
        ? { clientInfo: { name: "trelio_chat_title", version: "1.0.0" } }
        : { clientInfo: { name: "trelio_project_setup", version: "1.0.0" }, capabilities: { experimentalApi: true } } });
    } catch { finish(); }
  });
};

export const createCodexFolderProject = (folderPath, options) =>
  requestCodexMetadata(folderPath, "project-create", options);

export const readCodexConversationTitle = (conversationId, options) =>
  requestCodexMetadata(conversationId, "title", options);

export const readCodexProjectFolder = (conversationId, options) =>
  requestCodexMetadata(normalizeCodexNavigationThreadId(conversationId), "project", options);

export const readCodexBindingFolder = (conversationId, options) =>
  requestCodexMetadata(normalizeCodexNavigationThreadId(conversationId), "existing-binding", options);

export const listCodexProjectFolders = options => requestCodexMetadata(null, "project-list", options);

const readCodexProjectById = (projectId, options) => requestCodexMetadata(projectId, "project-by-id", options);

/**
 * Every attempt starts from live private Run metadata, never CODEX_THREAD_ID.
 * Compare the hydrated existing title before encryption/upload. An ambiguous
 * write is not replayed; the next lifecycle event reads the live state anew.
 * Dependencies receive one deadline, so optional metadata cannot hold up work.
 */
export const syncRunCodexConversationTitle = async ({
  readConversation, readTitle = readCodexConversationTitle, protectTitle, writeTitle,
  timeoutMs = 30_000, observedChat,
}) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const { signal } = controller;
  try {
    const conversation = await readConversation(signal);
    if (!conversation || !/^[0-9a-f]{64}$/u.test(String(conversation.expectedStateHash))) return false;
    // A native adapter already saw the client title. Compare both parts of
    // the identity with the private bridge before encryption or mutation.
    // The fallback reader speaks only the Codex thread protocol.
    if (observedChat ? observedChat.provider !== conversation.provider
        || observedChat.conversationId !== conversation.conversationId
      : !UUID.test(String(conversation.conversationId))) return false;
    const title = observedChat ? observedChat.title ?? await observedChat.readTitle?.()
      : await readTitle(conversation.conversationId, { signal });
    if (signal.aborted || typeof title !== "string" || !title.trim() || title.trim().length > 500
      || title.trim() === conversation.title) return false;
    const protectedTitle = await protectTitle(title.trim(), signal);
    if (signal.aborted) return false;
    await writeTitle({ conversationId: conversation.conversationId,
      expectedStateHash: conversation.expectedStateHash, title: protectedTitle }, signal);
    return true;
  } catch {
    // Old backend/CLI, offline, denied ACL, stale CAS or unavailable E2EE keys
    // all preserve the successful core Run operation. No auth recovery, fallback
    // transport, stdout title, model instruction or persistent plaintext cache.
    return false;
  } finally { clearTimeout(timer); }
};

export { resolveCodexExecutable, titleEnvironment as buildCodexEnvironment };

/** Personal launch navigation shares this existing Codex boundary so the signed
 * package retains its fixed file ceiling. It creates no Run or model turn and
 * never treats the current task as proof of a filesystem/company binding. */
export const codexLaunchObservationPath = (configDirectory, runtimeSessionId) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(String(runtimeSessionId))
    ? path.join(configDirectory, "codex-launch-observations", `${runtimeSessionId.toLowerCase()}.json`) : null;

export const removeCodexLaunchObservation = async (configDirectory, runtimeSessionId) => {
  const file = codexLaunchObservationPath(configDirectory, runtimeSessionId);
  if (file) await fs.rm(file, { force: true });
};

export const inspectCodexLaunchFolder = async (cwd, dependencies = {}) => {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || /[\u0000-\u001f\u007f]/u.test(cwd)) return null;
  const bridge = dependencies.bridge ?? await import("./trelio-workspace.mjs");
  const filesystem = dependencies.filesystem ?? fs;
  const selected = path.resolve(cwd);
  const stat = await filesystem.lstat(selected);
  if (!stat.isDirectory() || stat.isSymbolicLink()) return null;
  const root = await bridge.findTrelioWorkingFolderRoot(selected);
  if (!root) return { state: "unbound", folderPath: selected };
  if ((await filesystem.lstat(root)).isSymbolicLink() || await filesystem.realpath(root) !== root) return null;
  // Respect the client's effective override; a valid AGENTS.md hidden by an
  // unrelated override cannot establish an automatic company association.
  const override = await bridge.readWorkingFolderInstructionFile(path.join(root, "AGENTS.override.md"));
  const markdown = override ?? await bridge.readWorkingFolderInstructionFile(path.join(root, "AGENTS.md"));
  const { readManagedBinding } = await import("./trelio-folder-onboarding.mjs");
  const binding = readManagedBinding(markdown ?? "");
  return binding ? { state: "bound", folderPath: root, ...binding } : null;
};

export const codexLaunchFolderId = (token, origin, folder, provider = "codex") => {
  // The backend never receives a dictionary-searchable plaintext path hash.
  // A device credential keys this opaque identity; a re-pair gets a new target.
  const bytes = crypto.createHmac("sha256", token).update(JSON.stringify([
    origin, folder.folderPath, folder.company.slug, folder.project?.slug ?? null,
    ...(provider === "codex" ? [] : [provider]),
  ])).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** Best effort under the original hook deadline. Missing/unknown state never
 * triggers pairing, unlock, device registration, local file edits or logging.
 * GET precedes each uncertain PUT; a lost mutation response earns no replay. */
export const synchronizeDesktopLaunchFolder = async ({ hookInput, state, origin, signal }, dependencies = {}) => {
  const provider = state.observation?.clientFamily === "codex" ? "codex"
    : state.observation?.clientFamily === "claude-code" && state.claudeDesktopSessionId ? "claude" : null;
  if (!provider || !hookInput.cwd) return null;
  try {
    const bridge = dependencies.bridge ?? await import("./trelio-workspace.mjs");
    const folder = await inspectCodexLaunchFolder(hookInput.cwd, { ...dependencies, bridge });
    // Navigation may reuse an explicit managed binding, but reading a task
    // does not request initial folder setup. A selected Codex project can be
    // an ordinary Git repository, which the onboarding classifier correctly
    // refuses to adopt. Asking from this hook sent every new chat through that
    // unrelated setup failure; a session memo only hid repeats in one chat.
    // Stop before private state, credentials or network access. Explicit setup
    // keeps the existing consent/Git/CAS flow; do not infer scope from a task.
    if (folder?.state !== "bound") return null;
    const memoKey = crypto.createHash("sha256").update(JSON.stringify([
      origin, state.runtimeSessionId, folder.folderPath, folder.company?.slug, folder.project?.slug,
    ])).digest("hex");
    const memoPath = codexLaunchObservationPath(bridge.resolveWorkspaceBridgeConfigDirectory(), state.runtimeSessionId);
    if (!memoPath) return null;
    const previous = await bridge.readPrivateJsonFile(memoPath, { maximumBytes: 2048 });
    // One bounded companion per runtime session follows ordinary lifecycle
    // cleanup. Unknown private state is preserved rather than overwritten.
    if (Object.keys(previous).length && (previous.schemaVersion !== 1
      || previous.expiresAt !== state.expiresAt || !Array.isArray(previous.observed)
      || previous.observed.length > 16 || previous.observed.some(key => !/^[0-9a-f]{64}$/u.test(key)))) return null;
    const observed = previous.observed ?? [];
    if (observed.includes(memoKey) || observed.length >= 16) return null;
    const remember = () => bridge.writePrivateJsonFile(memoPath, {
      schemaVersion: 1, expiresAt: state.expiresAt, observed: [...observed, memoKey],
    });
    // loadToken only reads the already paired credential. requireToken would
    // be wrong here: an optional navigation feature must not initiate setup.
    const token = await bridge.loadToken(origin, { signal });
    if (!token || !token.startsWith("twb_")) return null;
    signal?.throwIfAborted();
    await registerAndVerifyCodexLaunchFolder({ origin, token, folder, state, signal, provider, readBack: false }, dependencies);
    await remember();
    return null;
  } catch { return null; }
};

/** Explicit setup shares the hook's immutable registration algorithm, but it
 * requires a positive GET read-back. A lost PUT response is reconciled once by
 * GET, never blindly replayed. An encrypted path is hydrated only locally. */
export const registerAndVerifyCodexLaunchFolder = async ({ origin, token, folder, state, signal,
  readBack = true, interactive = false, provider = "codex" }, dependencies = {}) => {
  const bridge = dependencies.bridge ?? await import("./trelio-workspace.mjs");
  const id = codexLaunchFolderId(token, origin, folder, provider);
  const routing = await bridge.resolveBridgeDataPlaneRouting({ origin, token, companySlug: folder.company.slug, signal });
  if (!["plain", "encrypted"].includes(routing.encryptionState)) throw wizardError("COMPANY_ENCRYPTION_TRANSITION");
  const endpoint = `/api/agent-workspaces/companies/${encodeURIComponent(folder.company.slug)}/${provider}-folders`;
  const read = async () => {
    const snapshot = await (await bridge.request(routing.requestOrigin, token, endpoint, { signal })).json();
    if (!Array.isArray(snapshot?.folders)) throw wizardError("CODEX_CONNECTION_INVALID_RESPONSE");
    return snapshot.folders.find(item => item.id === id) ?? null;
  };
  let existing = await read();
  let companyEncryption = null;
  if ((!existing || readBack) && routing.encryptionState === "encrypted") {
    companyEncryption = await bridge.ensureCompanyEncryptionContext({ origin, requestOrigin: routing.requestOrigin,
      token, company: folder.company, existingOnly: !interactive, signal });
    if (!companyEncryption) throw wizardError("CODEX_CONNECTION_ENCRYPTION_REQUIRED");
  }
  if (!existing) {
    let folderPath = folder.folderPath;
    if (companyEncryption) {
      const local = dependencies.local ?? await import("./trelio-local-context.mjs");
      const protectedValues = await local.protectLocalActionArguments({ nativeTool: "register_codex_folder",
        arguments: { clientRequestId: id, folderPath }, companyEncryption });
      await local.uploadLocalActionPayloads({ origin: routing.requestOrigin, token, companyEncryption,
        payloads: protectedValues.payloads, expectedPayloadValues: protectedValues.expectedPayloadValues, signal });
      folderPath = protectedValues.value.folderPath;
    }
    try {
      const result = await (await bridge.request(routing.requestOrigin, token, `${endpoint}/${id}`, {
        method: "PUT", headers: { "content-type": "application/json" }, signal,
        body: JSON.stringify({ ...(state?.runtimeSessionId ? { runtimeSessionId: state.runtimeSessionId } : {}), folderPath,
          platform: process.platform, ...(folder.project ? { projectSlug: folder.project.slug } : {}) }),
      })).json();
      if (result?.registered !== true || result.id !== id) throw wizardError("CODEX_CONNECTION_INVALID_RESPONSE");
    } catch (error) {
      if (!readBack || signal?.aborted) throw error;
      existing = await read();
      if (!existing) throw wizardError("CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
    }
    if (!readBack) return { id, registered: true };
    existing ??= await read();
  }
  if (readBack) {
    const opened = companyEncryption ? await bridge.hydrateAgentCompanyEncryptedJson({ value: existing,
      origin: routing.requestOrigin, token, companyEncryption, signal }) : existing;
    if (!opened || opened.id !== id || opened.folderPath !== folder.folderPath
      || opened.platform !== process.platform || (!folder.project && opened.projectId != null)) {
      throw wizardError("CODEX_CONNECTION_READBACK_FAILED");
    }
  }
  return { id, registered: true, verified: readBack };
};

const wizardError = code => Object.assign(new Error(code), { code });

// Only the local capability guard can produce this diagnostic reason. Keep
// other errors, even ones with the same message or code property, untyped.
export class CodexConnectionExpiredError extends Error {
  constructor() {
    super("CODEX_CONNECTION_EXPIRED");
    this.code = "CODEX_CONNECTION_EXPIRED";
  }
}

// The wizard belongs to the signed runtime, alongside existing Codex folder
// navigation. It neither changes the stable plugin shell nor uses a business Run.
export const CODEX_CONNECTION_RESOURCE = "ui://trelio/codex-connection-v1.html";
export const CODEX_CONNECTION_ACTION = "codex_connection_app_action";
export const CODEX_CONNECTION_PRESENTATION = "check_codex_connection_presentation";

const desktopBrowserFailures = new WeakMap();
const desktopBrowserDeviceDigest = token => crypto.createHash("sha256").update(token).digest("hex");
export const readDesktopBrowserFailureStage = error => desktopBrowserFailures.get(error)?.stage;

const assertOriginalBrowserDevice = (token, previousChallengeError) => {
  // Both recovery paths can wait on another local component. A new credential
  // appearing during that wait must not inherit the original browser request.
  if (previousChallengeError && desktopBrowserFailures.get(previousChallengeError)?.deviceDigest !== desktopBrowserDeviceDigest(token)) {
    throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
  }
};

const desktopBrowserStep = async (stage, operation, token) => {
  try { return await operation(); }
  catch (error) {
    // Keep the original error type and response for the caller. Only the
    // fixed stage travels to MCP, never a request URL or browser receipt.
    if (error instanceof Error) desktopBrowserFailures.set(error, {
      stage, ...(token && { deviceDigest: desktopBrowserDeviceDigest(token) }),
    });
    throw error;
  }
};

// Short-lived loopback server. Only the browser that reaches this machine
// after the authenticated approval can deliver the server's one-use receipt.
// The verifier and bridge credential stay in the local process.
export const confirmDesktopBrowser = async (origin, { companySlug, provider, runtimeSessionId, reuseBrowser = false }, dependencies = {}) => {
  if (!/^[a-z0-9][a-z0-9_-]{0,119}$/u.test(companySlug)
    || !["codex", "claude", "deepseek", "cursor-grok", "antigravity", "kimi-work", "multitool", "mimo-desktop", "minimax-code", "opencode-desktop"].includes(provider)
    || (runtimeSessionId !== undefined && !UUID.test(runtimeSessionId))) {
    throw wizardError("DESKTOP_BROWSER_CONFIRMATION_INVALID");
  }
  const bridge = dependencies.bridge ?? await import("./trelio-workspace.mjs");
  const deadline = AbortSignal.timeout(55_000);
  const signal = dependencies.signal ? AbortSignal.any([deadline, dependencies.signal]) : deadline;
  const token = await desktopBrowserStep("device", () => bridge.loadToken(origin, { signal }));
  if (!token?.startsWith("twb_")) throw wizardError("CODEX_CONNECTION_PAIRING_REQUIRED");
  assertOriginalBrowserDevice(token, dependencies.previousChallengeError);
  await dependencies.prepareFolder?.({ bridge, token, signal });
  const verifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const base = "/api/agent-workspaces/desktop-connections/challenges";
  // Every desktop client confirms on the Fippo work site, where the browser's
  // session and remembered profile live. The paired API origin still owns
  // challenge creation and completion. Only the known production aliases
  // map to the public site, so separate deployments keep their own page.
  const browserOrigin = FIPPO_LEGACY_WEB_ORIGINS.has(new URL(origin).origin) ? FIPPO_SERVICE_ORIGIN : origin;
  const page = new URL(`/${encodeURIComponent(companySlug)}/agent-work/`, browserOrigin);
  let challengeId, port, finishing = false, finishError;
  let complete;
  const result = new Promise(resolve => { complete = resolve; });
  const onAbort = () => complete(false);
  const server = http.createServer(async (incoming, outgoing) => {
    const host = `127.0.0.1:${port}`;
    const url = new URL(incoming.url || "/", `http://${host}`);
    const [receipt] = url.searchParams.getAll("receipt");
    const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };
    if (!challengeId || finishing || incoming.method !== "GET" || incoming.headers.host !== host
      || incoming.socket.remoteAddress !== "127.0.0.1" || incoming.socket.localAddress !== "127.0.0.1"
      || incoming.socket.localPort !== port || url.pathname !== "/trelio-device"
      || url.searchParams.size !== 1 || !/^[A-Za-z0-9_-]{43}$/u.test(receipt ?? "")) {
      outgoing.writeHead(403, headers).end("Forbidden");
      return;
    }
    finishing = true;
    try {
      await desktopBrowserStep("finish_challenge", async () => {
        const response = await bridge.request(origin, token, `${base}/${challengeId}/finish`, {
          method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ verifier, receipt }), signal,
        });
        if ((await response.json()).connected !== true) throw wizardError("DESKTOP_BROWSER_CONFIRMATION_INVALID_RESPONSE");
      });
      // Strip the receipt before returning to the Trelio page.
      outgoing.writeHead(303, { ...headers, location: page.href });
      outgoing.end(() => complete(true));
    } catch (error) {
      finishError = error;
      outgoing.writeHead(400, headers).end("Fippo не принял подтверждение браузера. Ошибка доступна в приложении.", () => complete(false));
    }
  });
  try {
    await desktopBrowserStep("listen", () => new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    }));
    port = server.address().port;
    challengeId = await desktopBrowserStep("create_challenge", async () => {
      const response = await bridge.request(origin, token,
        `/api/agent-workspaces/companies/${encodeURIComponent(companySlug)}/desktop-connections/challenges`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ provider, codeChallenge, port, ...(runtimeSessionId ? { runtimeSessionId } : {}) }), signal,
        });
      const { id } = await response.json();
      if (!UUID.test(id)) throw wizardError("DESKTOP_BROWSER_CONFIRMATION_INVALID_RESPONSE");
      return id;
    }, token);
    page.searchParams.set("confirmComputer", challengeId);
    // Let Trelio check the current browser profile only during Codex setup.
    // This URL cannot establish or extend any browser permission on its own.
    if (provider === "codex" && reuseBrowser) page.searchParams.set("reuseBrowser", "1");
    // Create a separate URL for the initial page so the final redirect drops
    // both the challenge identifier and the one-use receipt.
    const approvalUrl = page.href;
    page.search = "";
    signal.addEventListener("abort", onAbort, { once: true });
    signal.throwIfAborted();
    await desktopBrowserStep("open_browser", () => (dependencies.openBrowser ?? bridge.openBrowser)(approvalUrl, { signal }));
    if (!(await result)) {
      dependencies.signal?.throwIfAborted();
      if (finishError) throw finishError;
      const error = wizardError("DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED");
      desktopBrowserFailures.set(error, { stage: "wait_for_browser" });
      throw error;
    }
    return { connected: true };
  } finally {
    signal.removeEventListener("abort", onAbort);
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
};
const wizardCapabilities = connectionResource(() => new Map());
const wizardBusy = connectionResource(() => new Set());
const WIZARD_LIFETIME_MS = 30 * 60 * 1000;
export const hasLiveCodexConnectionWizard = () => wizardBusy().size > 0
  || [...wizardCapabilities().values()].some(capability => capability.expiresAt > Date.now());
const WIZARD_PRESENTATION_WAIT_MS = 30_000;
const object = value => value && typeof value === "object" && !Array.isArray(value);
const safeFolderPath = value => typeof value === "string" && value.length <= 4096
  && path.isAbsolute(value) && !/[\u0000-\u001f\u007f]/u.test(value)
  && path.resolve(value) !== path.parse(value).root;
const safeConnectionName = value => typeof value === "string" && value.trim().length > 0
  && value.length <= 200 && !/[\u0000-\u001f\u007f]/u.test(value);

// Windows accepts "/folder" as drive-relative in path.resolve. A project
// reported by another environment must never turn into a path on our drive.
const safeDesktopProjectPath = value => safeFolderPath(value)
  && (process.platform !== "win32" || /^[A-Za-z]:[\\/]/u.test(value));

const safeCodexProjectId = value => typeof value === "string" && value.length > 0
  && value.length <= 256 && !/[\u0000-\u001f\u007f]/u.test(value);

const projectFolderEntry = project => {
  if (!safeCodexProjectId(project?.id) || !Array.isArray(project.roots) || project.roots.length === 0
    || !project.roots.every(root => safeDesktopProjectPath(root?.path))) return null;
  const folderPaths = project.roots.map(root => path.resolve(root.path));
  return { projectId: project.id, folderPaths,
    name: safeConnectionName(project.name) ? project.name.trim() : path.basename(folderPaths[0]) };
};

const codexLocalThreadDirectory = ({ cwd, ephemeral, environments }) => {
  if (ephemeral !== false || !safeDesktopProjectPath(cwd)) return null;
  // A cold read may omit environments. When the server exposes a current
  // environment, refuse remote, multiple or internally inconsistent results.
  if (environments != null) {
    if (!Array.isArray(environments) || environments.length !== 1) return null;
    const [environment] = environments;
    if (environment?.environmentId !== "local" || !safeDesktopProjectPath(environment.cwd)
      || path.relative(cwd, environment.cwd) !== "") return null;
  }
  return cwd;
};

const codexThreadProjectSelection = (thread) => {
  const cwd = codexLocalThreadDirectory(thread);
  return cwd && safeCodexProjectId(thread.projectId) ? { projectId: thread.projectId, cwd } : null;
};

const selectCodexProjectFolder = (project, { projectId, cwd }) => {
  const roots = project?.roots;
  if (project?.id !== projectId || !Array.isArray(roots) || !roots.every(root => safeDesktopProjectPath(root?.path))) return null;
  // Root order is display metadata. The verified chat location must identify a
  // single root. Prefer an exact root match over any enclosing multi-root entry.
  const exact = roots.filter(root => path.relative(root.path, cwd) === "");
  const matches = exact.length ? exact : roots.filter((root) => {
    const relative = path.relative(root.path, cwd);
    return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
  });
  return matches.length === 1 ? { projectId, folderPath: path.resolve(matches[0].path) } : null;
};

/** Native modal child has no input channel. Capture bounded bytes and settle
 * only after close: an early exit, abort or output overflow cannot leave a live
 * dialog behind while the App enables another picker or claim partial success. */
export const runCodexFolderPickerProcess = (file, args, options) => new Promise((resolve, reject) => {
  const child = spawn(file, args, { ...options, stdio: ["ignore", "pipe", "pipe"] });
  const stdout = [], stderr = [];
  let bytes = 0, failure = null;
  const collect = target => chunk => {
    if (failure) return;
    bytes += chunk.length;
    if (bytes > (options.maxBuffer ?? 16_384)) {
      failure = wizardError("CODEX_CONNECTION_PICKER_OUTPUT_LIMIT"); child.kill(); return;
    }
    target.push(Buffer.from(chunk));
  };
  child.stdout.on("data", collect(stdout)); child.stderr.on("data", collect(stderr));
  child.on("error", error => { failure = error; });
  child.on("close", (code, signal) => {
    const output = { stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") };
    if (failure) reject(failure);
    else if (code !== 0 || signal) reject(Object.assign(new Error("Native folder picker did not finish."), { code, stderr: output.stderr }));
    else resolve(output);
  });
});

/** External installation of the official ChatGPT extension for this OS user.
 * Chrome owns the download, signatures, permission prompt and updates. */
const chromeExtensionId = "hehggadaopoacecdllhhajmbjkdcmajg";
const chromeUpdateUrl = "https://clients2.google.com/service/update2/crx";
const chromeRegistryKey = `Software\\Google\\Chrome\\Extensions\\${chromeExtensionId}`;
const chromePreferenceName = `${chromeExtensionId}.json`;

const chromeStat = (filesystem, file) => filesystem.lstat(file).catch(error => {
  if (error.code === "ENOENT") return null;
  throw error;
});

async function preferenceState(filesystem, file) {
  const entry = await chromeStat(filesystem, file);
  if (!entry) return "missing";
  if (!entry.isFile() || entry.size > 4096) return "conflict";
  // A regular file can be replaced after lstat. Do not follow a link or read
  // an unbounded file when comparing an existing user's configuration.
  const handle = await filesystem.open(file, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const current = await handle.stat();
    if (!current.isFile()) return "conflict";
    const bytes = Buffer.alloc(4097);
    const { bytesRead } = await handle.read(bytes);
    if (bytesRead > 4096 || bytesRead !== current.size) return "conflict";
    try {
      const value = JSON.parse(bytes.toString("utf8", 0, bytesRead));
      return value && Object.keys(value).length === 1 && value.external_update_url === chromeUpdateUrl
        ? "configured" : "conflict";
    } catch { return "conflict"; }
  } finally { await handle.close(); }
}

async function registerMacPreference(filesystem, chromeRoot, signal) {
  const directory = path.join(chromeRoot, "External Extensions");
  const target = path.join(directory, chromePreferenceName);
  try {
    await filesystem.mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  // Constrain the write to Chrome's real per-user directory. A custom redirect
  // is ambiguous and can point the installer at another user's configuration.
  if (await filesystem.realpath(directory) !== directory) return "conflict";
  const existing = await preferenceState(filesystem, target);
  if (existing !== "missing") return existing;

  // Stage complete bytes beside the target, then publish with link. Unlike
  // rename this won't overwrite a different entry created after the read.
  const temporary = path.join(directory, `.${chromePreferenceName}.${crypto.randomUUID()}.tmp`);
  const handle = await filesystem.open(temporary, "wx", 0o600);
  try {
    try {
      await handle.writeFile(JSON.stringify({ external_update_url: chromeUpdateUrl }) + "\n");
    } finally { await handle.close(); }
    signal?.throwIfAborted();
    try { await filesystem.link(temporary, target); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
    return await preferenceState(filesystem, target);
  } finally { await filesystem.unlink(temporary); }
}

async function registerWindowsPreference(environment, run, signal) {
  const systemRoot = environment.SystemRoot ?? environment.SYSTEMROOT;
  if (!/^[a-z]:[\\/]/iu.test(systemRoot ?? "")) return "unavailable";
  const executable = path.win32.join(systemRoot, "System32", "reg.exe");
  const invoke = args => run(executable, args, { shell: false, windowsHide: true,
    signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
    maxBuffer: 4096, env: { SystemRoot: systemRoot, PATH: "" } });

  const query = async (hive, view) => {
    try { return (await invoke(["query", `${hive}\\${chromeRegistryKey}`, ...view])).stdout; }
    catch (error) {
      // REG QUERY uses code 1 for an absent key. Unexpected process failures
      // are not absence. The add below still uses REG's own overwrite guard.
      if (error.code === 1) return null;
      throw error;
    }
  };
  const decode = output => String(output).split(/\r?\n/u)
    .some(line => /^\s*update_url\s+REG_SZ\s+(\S+)\s*$/iu.exec(line)?.[1] === chromeUpdateUrl)
    ? "configured" : "conflict";
  // Chromium uses the 32-bit machine view before the current user's view.
  const machine = await query("HKLM", ["/reg:32"]);
  if (machine !== null) return decode(machine);
  const local = await query("HKCU", []);
  if (local !== null) return decode(local);

  signal?.throwIfAborted();
  try {
    // Keep /f absent and close stdin in the runner. If Chrome/another writer
    // creates the value after our query, REG cannot confirm its overwrite.
    await invoke(["add", `HKCU\\${chromeRegistryKey}`, "/v", "update_url", "/t", "REG_SZ", "/d", chromeUpdateUrl]);
  } catch (error) {
    if (error.code !== 1) throw error;
  }
  const saved = await query("HKCU", []);
  return saved === null ? "unavailable" : decode(saved);
}

const ordinaryDirectory = async (filesystem, file) => (await chromeStat(filesystem, file))?.isDirectory() === true;

/** Only inspect existence of the exact extension directory in ordinary Chrome
 * profiles. Profile preferences, other extensions and account data are outside
 * this operation. Files do not prove that the extension or @Chrome is enabled. */
async function hasExtensionFiles(filesystem, root, signal) {
  const profiles = await filesystem.opendir(root);
  let entries = 0;
  for await (const profile of profiles) {
    signal?.throwIfAborted();
    if (++entries > 512) throw Error("Chrome profile inventory exceeds its limit.");
    if (!profile.isDirectory() || !/^(?:Default|Profile \d+)$/u.test(profile.name)) continue;
    const extensions = path.join(root, profile.name, "Extensions");
    if (await ordinaryDirectory(filesystem, extensions)
      && await ordinaryDirectory(filesystem, path.join(extensions, chromeExtensionId))) return true;
  }
  return false;
}

const supportsCodexChromeRecovery = (platform = process.platform) => platform === "darwin" || platform === "win32";

export async function recoverCodexChromeExtension({ platform = process.platform, filesystem = fs,
  home = os.homedir(), environment = process.env, signal, run } = {}) {
  if (!supportsCodexChromeRecovery(platform)) return "unavailable";
  const chromeRoot = platform === "darwin"
    ? path.join(home, "Library", "Application Support", "Google", "Chrome")
    : /^[a-z]:[\\/]/iu.test(environment.LOCALAPPDATA ?? "")
      && path.win32.join(environment.LOCALAPPDATA, "Google", "Chrome", "User Data");
  // Only a Chrome data directory already created by Chrome is supported.
  // Recovery doesn't provision browsers or create a synthetic Chrome profile.
  if (!chromeRoot || !await ordinaryDirectory(filesystem, chromeRoot)) return "profile_missing";
  if (await filesystem.realpath(chromeRoot) !== chromeRoot) return "conflict";
  if (await hasExtensionFiles(filesystem, chromeRoot, signal)) return "files_present";
  signal?.throwIfAborted();
  return platform === "darwin" ? registerMacPreference(filesystem, chromeRoot, signal)
    : registerWindowsPreference(environment, run, signal);
}

/** Fixed native programs and fixed scripts only. User paths/names never become
 * shell source, AppleScript/PowerShell code, a prompt, an environment or a log.
 * Cancellation preserves the form; unavailable GUI leaves manual path input. */
export const chooseCodexConnectionFolder = async ({ signal, platform = process.platform,
  environment = process.env, filesystem = fs, run = null } = {}) => {
  run ??= runCodexFolderPickerProcess;
  let executable, args;
  if (platform === "darwin") {
    executable = "/usr/bin/osascript";
    args = ["-e", 'POSIX path of (choose folder with prompt "Выберите отдельную рабочую папку Fippo")'];
  } else if (platform === "win32") {
    if (typeof environment.SystemRoot !== "string" || !path.win32.isAbsolute(environment.SystemRoot)) {
      throw wizardError("CODEX_CONNECTION_PICKER_UNAVAILABLE");
    }
    executable = path.win32.join(environment.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const script = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false); Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description="Выберите отдельную рабочую папку Fippo"; try { if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){[Console]::Write($d.SelectedPath)} } finally {$d.Dispose()}';
    args = ["-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")];
  } else if (platform === "linux") {
    if (await filesystem.access("/usr/bin/zenity").then(() => true, () => false)) {
      executable = "/usr/bin/zenity"; args = ["--file-selection", "--directory", "--title=Рабочая папка Fippo"];
    } else if (await filesystem.access("/usr/bin/kdialog").then(() => true, () => false)) {
      executable = "/usr/bin/kdialog"; args = ["--getexistingdirectory", ".", "--title", "Рабочая папка Fippo"];
    } else throw wizardError("CODEX_CONNECTION_PICKER_UNAVAILABLE");
  } else throw wizardError("CODEX_CONNECTION_PICKER_UNAVAILABLE");
  try {
    const result = await run(executable, args, { shell: false, windowsHide: true, timeout: 45_000,
      maxBuffer: 16_384, encoding: "utf8", signal, stdio: ["ignore", "pipe", "pipe"], env: titleEnvironment(environment, { platform }) });
    // Remove the native record delimiter, never meaningful path whitespace.
    const selected = String(result.stdout ?? "").replace(/\r?\n$/u, "");
    if (!selected) return null;
    const nativePath = platform === "win32" ? path.win32 : path.posix;
    if (!nativePath.isAbsolute(selected) || selected.length > 4096 || /[\u0000-\u001f\u007f]/u.test(selected)) {
      throw wizardError("CODEX_CONNECTION_PICKER_INVALID");
    }
    return nativePath.normalize(selected);
  } catch (error) {
    if ((platform === "linux" && error?.code === 1)
      || (platform === "darwin" && /\(-128\)/u.test(String(error?.stderr ?? "")))) return null;
    throw wizardError("CODEX_CONNECTION_PICKER_UNAVAILABLE");
  }
};

const wizardDependencies = async dependencies => ({
  bridge: dependencies.bridge ?? await import("./trelio-workspace.mjs"),
  filesystem: dependencies.filesystem ?? fs,
});
const liveWizardContext = async (origin, parameters, dependencies, signal, { allowPairing = false } = {}) => {
  const { bridge } = await wizardDependencies(dependencies);
  // Only the initial opener can ask for the ordinary OAuth pairing approval.
  // An existing App capability must never move to a newly paired device.
  const token = allowPairing && parameters.memberId
    ? await bridge.requireToken(origin, { signal, onStatus: () => {} })
    : await bridge.loadToken(origin, { signal });
  if (!token?.startsWith("twb_")) throw wizardError("CODEX_CONNECTION_PAIRING_REQUIRED");
  const routing = await bridge.resolveBridgeDataPlaneRouting({ origin, token, companySlug: parameters.companySlug, signal });
  if (!["plain", "encrypted"].includes(routing.encryptionState)) throw wizardError("COMPANY_ENCRYPTION_TRANSITION");
  const query = parameters.runtimeSessionId ? `?runtimeSessionId=${parameters.runtimeSessionId}` : "";
  const endpoint = `/api/agent-workspaces/companies/${encodeURIComponent(parameters.companySlug)}/codex-connection${query}`;
  const context = await (await bridge.request(routing.requestOrigin, token, endpoint, { signal })).json();
  if (context?.company?.slug !== parameters.companySlug || !UUID.test(context?.company?.id ?? "")
    || !UUID.test(context?.memberId ?? "") || typeof context.company.name !== "string"
    || context.company.name.length > 255 || context.encryptionState !== routing.encryptionState) {
    throw wizardError("CODEX_CONNECTION_INVALID_RESPONSE");
  }
  if (parameters.memberId && context.memberId !== parameters.memberId) {
    throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
  }
  return { context, token, bridge };
};
const wizardBindingKey = (origin, token, context) => crypto.createHmac("sha256", token)
  .update(`${origin}\n${context.company.id}\n${context.memberId}`).digest("hex");

/** Manual setup can complete an unconfigured root selected by the native
 * chat. A path in model arguments alone can only register an existing binding. */
export const confirmManualCodexBrowser = async (origin, { companySlug, folderPath }, dependencies = {}) => {
  if (!safeFolderPath(folderPath) || typeof companySlug !== "string" || !/^[a-z0-9][a-z0-9_-]{0,119}$/u.test(companySlug)) {
    throw wizardError("DESKTOP_BROWSER_CONFIRMATION_INVALID");
  }
  const { previousChallengeError, runtimeSessionId } = dependencies;
  const connection = { companySlug, ...(runtimeSessionId && { runtimeSessionId }) };
  const { context, token, bridge } = await liveWizardContext(origin, connection, dependencies, dependencies.signal);
  assertOriginalBrowserDevice(token, previousChallengeError);
  const busyKey = wizardBindingKey(origin, token, context);
  if (wizardBusy().has(busyKey)) throw wizardError("CODEX_CONNECTION_BUSY");
  wizardBusy().add(busyKey);
  try {
    const { filesystem } = await wizardDependencies(dependencies);
    const resolvedPath = path.resolve(folderPath);
    const inspect = () => inspectCodexLaunchFolder(resolvedPath, { bridge, filesystem });
    const verifyAccount = async () => {
      dependencies.signal?.throwIfAborted();
      const current = await liveWizardContext(origin, connection, dependencies, dependencies.signal);
      if (busyKey !== wizardBindingKey(origin, current.token, current.context)) {
        throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
      }
    };
    const checks = { filesystem, onboarding: dependencies.onboarding, signal: dependencies.signal };
    let folder = await inspect();
    if (!folder || folder.folderPath !== resolvedPath) {
      throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    }
    // Repairing an already-selected browser binding can register a managed
    // folder, but only explicit folder setup can create a new local binding.
    if (folder.state === "unbound" && !previousChallengeError) {
      const threadId = normalizeCodexNavigationThreadId(dependencies.codexThreadId);
      const project = threadId && await (dependencies.readProjectFolder ?? readCodexProjectFolder)(threadId, {
        signal: dependencies.signal,
      });
      if (project?.folderPath !== resolvedPath) throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");

      // Reuse the same planner and CAS as the wizard. An override awaiting a
      // choice, a foreign binding, or a different physical root requires review.
      const folderModule = checks.onboarding ?? await import("./trelio-folder-onboarding.mjs");
      const options = { filesystem, preserveExistingBinding: true };
      const { plan } = await folderModule.prepareTrelioFolderOnboarding({ folderPath: resolvedPath, company: context.company }, options);
      if (plan?.folderPath !== resolvedPath) throw wizardError("CODEX_CONNECTION_FOLDER_REVIEW_REQUIRED");
      if (plan.apply) {
        await verifyAccount();
        await folderModule.applyTrelioFolderOnboarding(plan.apply.arguments.parameters, options);
      }
      folder = await inspect();
    }
    if (folder?.state !== "bound" || folder.folderPath !== resolvedPath) {
      throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    }
    if (folder.company.slug !== companySlug || folder.project) throw wizardError("CODEX_CONNECTION_BINDING_CONFLICT");
    await verifyWizardFolderReadiness(folder.folderPath, context.company, checks);
    const receipt = await (dependencies.register ?? registerAndVerifyCodexLaunchFolder)({
      origin, token, folder, signal: dependencies.signal,
      ...(runtimeSessionId && { state: { runtimeSessionId } }),
    }, dependencies);
    if (receipt?.verified !== true) throw wizardError("CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
    const recheck = async () => {
      await verifyAccount();
      const instructionReview = await verifyWizardFolderReadiness(folder.folderPath, context.company, checks);
      return instructionReview ? { instructionReview } : {};
    };
    await recheck();
    try {
      // Keep the browser challenge on the same verified device as registration.
      const result = await (dependencies.confirmBrowser ?? confirmDesktopBrowser)(origin,
        { ...connection, provider: "codex", reuseBrowser: !previousChallengeError },
        { ...dependencies, bridge: { ...bridge, loadToken: async () => token } });
      // Reuse the final scope check, including for a previously bound root.
      // A pending review does not imply permission to edit local instructions.
      return { ...result, ...await recheck() };
    } catch (error) {
      if (error?.code !== "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED") throw error;
      // An expired/cancelled browser challenge can leave a registered folder.
      // Report that partial result only after revalidating access and the root.
      // Retrying this entry point reads the same registration before any PUT.
      return { connected: false, folderRegistered: true, code: error.code, ...await recheck() };
    }
  } finally {
    wizardBusy().delete(busyKey);
  }
};

/** The selected desktop folder has already gone through the company-level
 * folder plan. Register it before opening the browser so cancellation never
 * sends the user back through the folder picker. No Run is required. */
export const confirmFolderChatBrowser = async (origin, { companySlug, folderPath, provider }, dependencies = {}) => {
  if (!safeDesktopProjectPath(folderPath)) {
    throw wizardError("DESKTOP_BROWSER_CONFIRMATION_INVALID");
  }
  const { bridge, filesystem } = await wizardDependencies(dependencies);
  const selected = await filesystem.realpath(folderPath).catch(() => null);
  const folder = selected && await (dependencies.inspect ?? inspectCodexLaunchFolder)(selected, { bridge, filesystem });
  if (folder?.state !== "bound" || folder.folderPath !== selected
    || folder.company.slug !== companySlug) {
    throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
  }
  // A legacy project-bound folder stays usable for existing chats. Register
  // company setup only after the local managed binding matches that scope.
  if (folder.project) throw wizardError("DESKTOP_BROWSER_FOLDER_BINDING_CONFLICT");
  // Only MultiTool needs a local extension. OpenCode supplies its own
  // session ID on the native MCP call, including in a freshly bound folder.
  if (provider === "multitool") {
    const { MULTITOOL_FOLDER_LOADER, FIPPO_MULTITOOL_FOLDER_LOADER } = await import("./trelio-folder-onboarding.mjs");
    const loader = await filesystem.lstat(path.join(selected, MULTITOOL_FOLDER_LOADER)).catch(error =>
      error.code === "ENOENT" ? filesystem.lstat(path.join(selected, FIPPO_MULTITOOL_FOLDER_LOADER)).catch(() => null) : null);
    if (!loader?.isFile() || loader.isSymbolicLink()) throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
  }

  let folderRegistered = false;
  const confirm = dependencies.confirmBrowser ?? confirmDesktopBrowser;
  try {
    const result = await confirm(origin, { companySlug, provider }, {
      ...dependencies,
      // A first-time setup may already have OAuth and still need ordinary
      // device pairing. Use its existing approval flow, never a second OAuth.
      bridge: { ...bridge, loadToken: (service, options) => bridge.requireToken(service, { ...options, onStatus: () => {} }) },
      prepareFolder: async ({ token, signal }) => {
        const receipt = await (dependencies.register ?? registerAndVerifyCodexLaunchFolder)({
          origin, token, folder, provider, signal,
        }, { ...dependencies, bridge });
        if (receipt?.verified !== true) throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
        folderRegistered = true;
      },
    });
    return { ...result, folderRegistered };
  } catch (error) {
    if (!folderRegistered || error?.code !== "DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED") throw error;
    return { connected: false, folderRegistered: true, code: error.code };
  }
};

// The opener and the receipt can each establish that no card is available.
// Send the detailed choices only on that branch. Repeating preparation would
// open another card and strand a text-only client in a loop.
const wizardPreparedText = [
  "Codex connection wizard prepared. Execute presentationCheck immediately if returned. If presented, leave setup in the card. After the user's update call check_codex_connection_presentation({}) for the folder and browser receipts. The selected path stays in the card.",
  "If the check is unavailable and no card appeared, use setup_codex_project in this chat with the same prepared arguments and the user's folder and optional Chrome choices.",
  "If folderRegistered=true and browserConfirmed=false, keep the folder and retry only browser confirmation on request.",
].join(" ");

const wizardChatFallback = [
  "The card was not confirmed. Continue in this chat with the same company, OAuth and pairing. Call setup_codex_project with the original bridge.action.arguments plus folder and chrome. Ask once for missing choices.",
  "Explain that setup adds the Codex project, writes managed AGENTS.md/CLAUDE.md, registers the folder with Fippo and opens browser confirmation.",
  "Offer default (Fippo/<company slug> in home on Mac, Documents on Windows), pick (system dialog), current (only for a project linked to this chat), or saved (resume this company's last choice). An absolute path must already be bound. Respect cancellation.",
  "Offer the official ChatGPT Chrome extension separately. Set chrome=true only with consent. Check folderRegistered, projectVerified, browserConfirmed and live @Chrome separately.",
].join(" ");

const settleWizardPresentation = (presentation, state) => {
  if (presentation.state !== "pending") return;
  presentation.state = state;
  presentation.settled.abort();
};

// The host's tool result and resources/read can both succeed while the chat
// never initializes the card. Accept only the App's private capability reply.
// A timeout is uncertainty, so retire this card before offering chat setup.
export const checkCodexConnectionPresentation = async (origin, checkId, {
  codexThreadId, signal, waitMs = WIZARD_PRESENTATION_WAIT_MS,
} = {}) => {
  const threadId = normalizeCodexNavigationThreadId(codexThreadId);
  const candidates = threadId ? [...wizardCapabilities().values()].filter(candidate =>
    candidate.origin === origin && candidate.expiresAt > Date.now()
    && candidate.presentation?.threadId === threadId) : [];
  // The trusted thread identifies a single active card across turns. An
  // explicit ID still selects only its own card and cannot fall back to another.
  if (checkId === undefined && candidates.length > 1) throw wizardError("CODEX_CONNECTION_PRESENTATION_AMBIGUOUS");
  const cap = checkId === undefined ? candidates[0] : candidates.find(candidate => candidate.presentation.id === checkId);
  if (!cap) throw wizardError("CODEX_CONNECTION_PRESENTATION_UNAVAILABLE");
  signal?.throwIfAborted();
  const presentation = cap.presentation;
  if (presentation.state === "pending") {
    const waitSignal = signal ? AbortSignal.any([signal, presentation.settled.signal]) : presentation.settled.signal;
    try { await delay(waitMs, undefined, { signal: waitSignal }); }
    catch (error) { if (error?.name !== "AbortError") throw error; }
    // Transport cancellation must not retire a card that is still in use.
    signal?.throwIfAborted();
    settleWizardPresentation(presentation, "unconfirmed");
  }
  if (presentation.state !== "presented") return { presentation: presentation.state, nextAction: wizardChatFallback };
  // Project only facts the App already established. "ready" follows folder
  // read-back and the local binding check. Browser confirmation is independent.
  const folderRegistered = cap.state.stage === "ready";
  return {
    presentation: presentation.state,
    folderSelected: cap.state.selection != null,
    folderRegistered,
    browserConfirmed: folderRegistered && cap.state.browserConfirmed === true,
    ...cap.deviceRecovery,
    ...verifiedFolderReview(cap),
  };
};

// Only the path-free diagnostic summary belongs to the model. Keep it on the
// live capability, outside the saved draft and App settings. A changed folder
// or revoked grant clears readiness, so the previous review cannot follow it.
const verifiedFolderReview = cap => cap.state.stage === "ready" && cap.instructionReview
  ? { instructionReview: cap.instructionReview } : {};

const wizardResult = (capabilityToken, capability, state, mount = false) => ({
  content: [{ type: "text", text: state.stage === "ready"
    ? "Codex connection verified: the selected folder was registered in Fippo and read back."
    : mount ? wizardPreparedText : "Codex folder setup is awaiting confirmation." }],
  structuredContent: { stage: state.stage, verified: state.stage === "ready",
    ...verifiedFolderReview(capability),
    ...(mount && capability.presentation ? {
      presentationCheck: { server: "trelio-remote-skills", tool: CODEX_CONNECTION_PRESENTATION,
        arguments: { checkId: capability.presentation.id } },
    } : {}) },
  _meta: { ...(mount ? { ui: { resourceUri: CODEX_CONNECTION_RESOURCE }, "openai/outputTemplate": CODEX_CONNECTION_RESOURCE } : {}),
    "trelio/codexConnection": { capabilityToken, companyName: capability.company.name, ...state,
      ...(mount && capability.presentation ? { confirmPresentation: true } : {}) } },
});

// The chat and the legacy card share the exact authenticated device, saved
// selection and planner. Only the card needs a persistent App capability.
const prepareCodexSetup = async (origin, raw, dependencies) => {
  if (!object(raw) || raw.schemaVersion !== 1 || raw.operation !== "codex_connection_open"
    || Object.keys(raw).some(key => !["schemaVersion", "operation", "parameters"].includes(key))
    || !object(raw.parameters) || Object.keys(raw.parameters).some(key => !["companySlug", "runtimeSessionId", "memberId"].includes(key))
    || typeof raw.parameters.companySlug !== "string" || !/^[a-z0-9][a-z0-9_-]{0,119}$/u.test(raw.parameters.companySlug)) {
    throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
  }
  const hasRuntimeSession = Object.hasOwn(raw.parameters, "runtimeSessionId");
  const hasMember = Object.hasOwn(raw.parameters, "memberId");
  if (!hasRuntimeSession && !hasMember) {
    // A company slug alone never authorizes local setup. It can only route
    // Codex back to the authenticated preparation step for that company.
    throw Object.assign(wizardError("CODEX_CONNECTION_INVALID_INPUT"), { missingPreparation: true });
  }
  const bindingId = hasRuntimeSession ? raw.parameters.runtimeSessionId : raw.parameters.memberId;
  if ((hasRuntimeSession && hasMember) || typeof bindingId !== "string" || !UUID.test(bindingId)) {
    throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
  }
  const { context, token, bridge } = await liveWizardContext(origin, raw.parameters, dependencies, dependencies.signal, { allowPairing: true });
  const key = wizardBindingKey(origin, token, context);
  const stateFile = path.join(bridge.resolveWorkspaceBridgeConfigDirectory(), "codex-connections", `${key}.json`);
  const previous = await bridge.readPrivateJsonFile(stateFile, { maximumBytes: 16_384 });
  if (Object.keys(previous).length && (previous.schemaVersion !== 1 || !safeFolderPath(previous.folderPath)
    || !safeConnectionName(previous.displayName) || typeof previous.createFolder !== "boolean")) {
    throw wizardError("CODEX_CONNECTION_LOCAL_STATE_INVALID");
  }
  // Resolve the current project only for an App suggestion or an explicit
  // "current" choice. Pin it for the second read immediately before writing.
  const threadId = normalizeCodexNavigationThreadId(dependencies.codexThreadId);
  // A detached or older host may omit the thread identity. A card on such a
  // route cannot be correlated safely, so do not issue an actionable token.
  if (!dependencies.chatFolder && dependencies.trackPresentation && !threadId) {
    return {
      content: [{ type: "text", text: wizardChatFallback }],
      structuredContent: { stage: "folder", verified: false, presentation: "unconfirmed" },
    };
  }
  const project = threadId && (!dependencies.chatFolder || dependencies.chatFolder === "current")
    ? await (dependencies.readProjectFolder ?? readCodexProjectFolder)(threadId, { signal: dependencies.signal })
    : null;
  dependencies.signal?.throwIfAborted();
  // A projectless Mac can start in a home folder without prompting for the
  // separate macOS Documents permission. Previously saved paths still win.
  const home = dependencies.home ?? os.homedir();
  const suggestedRoot = (dependencies.platform ?? process.platform) === "darwin"
    ? path.join(home, "Fippo") : path.join(home, "Documents", "Fippo");
  const state = { stage: "folder",
    folderPath: project?.folderPath ?? previous.folderPath ?? path.join(suggestedRoot, context.company.slug),
    displayName: previous.displayName ?? `Fippo · ${context.company.name}`.slice(0, 199).replace(/[\uD800-\uDBFF]$/u, ""),
    createFolder: project ? false : previous.createFolder ?? true,
    ...(supportsCodexChromeRecovery(dependencies.platform) ? { chromeRecoveryAvailable: true } : {}) };
  if (threadId) state.selection = project ? "current" : null;
  const cap = { origin, parameters: raw.parameters, company: context.company, memberId: context.memberId, stateFile, state, threadId,
    project: project ? { ...project, threadId } : null, busyKey: key, wizardBridgeRecovery: dependencies.wizardBridgeRecovery };
  if (dependencies.chatFolder) {
    // Never substitute a suggestion for a missing saved choice or an
    // unverified project. A picker cancellation likewise has no default.
    if (dependencies.chatFolder === "current" && !project) throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    if (dependencies.chatFolder === "saved" && !previous.folderPath) throw wizardError("CODEX_CONNECTION_SELECTION_REQUIRED");
    if (dependencies.chatFolder === "default") {
      state.folderPath = path.join(suggestedRoot, context.company.slug);
      state.createFolder = true;
    }
    if (!project) state.selection = "folder";
    return cap;
  }
  const now = Date.now();
  for (const [key, value] of wizardCapabilities()) if (value.expiresAt <= now) wizardCapabilities().delete(key);
  if (wizardCapabilities().size >= 32) throw wizardError("CODEX_CONNECTION_LIMIT");
  const capabilityToken = crypto.randomBytes(32).toString("base64url");
  const capability = { ...cap, expiresAt: now + WIZARD_LIFETIME_MS,
    ...(dependencies.trackPresentation ? {
      presentation: { id: crypto.randomUUID(), threadId, state: "pending", settled: new AbortController() },
    } : {}) };
  wizardCapabilities().set(capabilityToken, capability);
  return wizardResult(capabilityToken, capability, state, true);
};

export const openCodexConnectionWizard = (origin, raw, dependencies = {}) =>
  prepareCodexSetup(origin, raw, dependencies);

/** Walk every existing ancestor without following symlinks. Recursive mkdir is
 * allowed only by the App's explicit create choice, then the planner rechecks
 * the actual root and its Git ownership before any instruction write. */
const prepareWizardDirectory = async (folderPath, createFolder, filesystem, signal) => {
  const root = path.parse(folderPath).root;
  let current = root;
  for (const part of path.relative(root, folderPath).split(path.sep)) {
    signal?.throwIfAborted();
    current = path.join(current, part);
    let stat;
    try { stat = await filesystem.lstat(current); }
    catch (error) {
      if (error.code !== "ENOENT" || !createFolder) throw wizardError("CODEX_CONNECTION_FOLDER_UNAVAILABLE");
      await filesystem.mkdir(current, { mode: 0o700 });
      stat = await filesystem.lstat(current);
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw wizardError("CODEX_CONNECTION_FOLDER_UNSAFE");
  }
  if (await filesystem.realpath(folderPath) !== folderPath) throw wizardError("CODEX_CONNECTION_FOLDER_UNSAFE");
};

/** macOS delivers the folder to the installed Desktop app. LaunchServices is
 * only a delivery acknowledgement. Codex owns the trust dialog and the new
 * project is confirmed separately by reading its catalog. */
export const openCodexConnectionProject = async (folderPath, { signal, filesystem = fs } = {}) => {
  const apps = ["/Applications/ChatGPT.app", "/Applications/Codex.app"];
  const available = (await Promise.all(apps.map(async app => (
    await filesystem.access(path.join(app, "Contents", "MacOS")).then(() => true, () => false) ? app : null
  )))).filter(Boolean);
  const executable = available.length > 1 ? await resolveCodexExecutable(process.env, { signal }) : null;
  const app = available.length === 1 ? available[0] : available.find(candidate => executable?.startsWith(`${candidate}/Contents/`));
  if (!app) throw wizardError("CODEX_CONNECTION_PROJECT_OPEN_UNAVAILABLE");
  const script = `ObjC.import("AppKit");
const bytes = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const input = JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(bytes, $.NSUTF8StringEncoding)));
const folder = $.NSURL.fileURLWithPath(input.folderPath);
const app = $.NSURL.fileURLWithPath(input.app);
const configuration = $.NSWorkspaceOpenConfiguration.configuration;
$.NSWorkspace.sharedWorkspace.openURLsWithApplicationAtURLConfigurationCompletionHandler($.NSArray.arrayWithObject(folder), app, configuration, $());
delay(1);`;
  const bound = AbortSignal.timeout(30_000);
  signal = signal ? AbortSignal.any([signal, bound]) : bound;
  signal.throwIfAborted();
  await new Promise((resolve, reject) => {
    // Pass the approved local path by a private pipe. It must never appear
    // in argv, the environment or AppleScript diagnostics.
    const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
      shell: false, signal, killSignal: "SIGKILL", stdio: ["pipe", "ignore", "ignore"], env: titleEnvironment(process.env),
    });
    let failed = false;
    child.on("error", () => { failed = true });
    child.stdin.on("error", () => { failed = true; child.kill("SIGKILL") });
    child.on("close", code => {
      if (failed || code !== 0 || signal.aborted) reject(wizardError("CODEX_CONNECTION_PROJECT_OPEN_UNAVAILABLE"));
      else resolve();
    });
    child.stdin.end(JSON.stringify({ app, folderPath }));
  });
};

const catalogFolderMatch = (projects, folderPath) =>
  projects?.some(project => project.folderPaths.some(candidate => path.relative(candidate, folderPath) === "")) === true;

async function confirmCodexConnectionProject(cap, dependencies, filesystem) {
  const signal = dependencies.signal;
  const read = () => (dependencies.listProjectFolders ?? listCodexProjectFolders)({ signal });
  const folderPath = cap.state.folderPath;
  let projects = await read();
  if (!projects) throw wizardError("CODEX_CONNECTION_PROJECT_LIST_UNAVAILABLE");
  if (catalogFolderMatch(projects, folderPath)) return true;

  if ((dependencies.platform ?? process.platform) !== "darwin") {
    // LaunchServices owns the existing Mac trust flow. Other desktop hosts
    // get one project/create, then an independent read, including on timeout.
    // A host lacking the experimental method can still open the folder by hand.
    await (dependencies.createProject ?? createCodexFolderProject)(folderPath, { signal });
    signal?.throwIfAborted();
    return catalogFolderMatch(await read(), folderPath);
  }
  await (dependencies.openProject ?? openCodexConnectionProject)(folderPath, { signal, filesystem });
  const trustDeadline = performance.now() + (dependencies.projectTrustWaitMs ?? 30_000);
  // App navigation or a cancelled dialog can interrupt this wait. The
  // selected folder is already stored as a draft, so a later Connect can
  // verify the same path without re-opening a project that is already there.
  while (performance.now() < trustDeadline) {
    await delay(750, undefined, { signal });
    projects = await read();
    if (catalogFolderMatch(projects, folderPath)) return true;
  }
  return false;
}

const verifyWizardFolderReadiness = async (folderPath, company, { filesystem, onboarding, signal }) => {
  const folderModule = onboarding ?? await import("./trelio-folder-onboarding.mjs");
  const verify = async () => {
    signal?.throwIfAborted();
    const result = await folderModule.prepareTrelioFolderDiagnostic({ folderPath }, "codex", { filesystem });
    if (result.folder?.path !== folderPath || result.scope?.companySlug !== company.slug || result.scope?.projectSlug) {
      throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    }
    if (result.refresh?.changes.some(change => change.path === ".gitignore")) {
      throw wizardError("TRELIO_FOLDER_ONBOARDING_IGNORE_FAILED");
    }
    return result.instructionReview;
  };
  let instructionReview;
  try {
    instructionReview = await verify();
  } catch (error) {
    if (error?.code !== "TRELIO_FOLDER_ONBOARDING_IGNORE_FAILED") throw error;

    // Codex can create service Git while registration or browser confirmation
    // is in flight. The original setup covers the isolation rule on this exact
    // bound root, so limit recovery to the one file that establishes it. The
    // ordinary planner/apply still owns the ignore proof, file CAS and rollback.
    signal?.throwIfAborted();
    const { plan } = await folderModule.prepareTrelioFolderOnboarding({ folderPath, company }, { filesystem });
    if (plan?.folderPath !== folderPath || plan.folderKind !== "service_git"
      || plan.changes.some(({ action, path }) => action !== "none" && path !== ".gitignore")) {
      throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    }
    signal?.throwIfAborted();
    if (plan.apply) await folderModule.applyTrelioFolderOnboarding(plan.apply.arguments.parameters, { filesystem });
    instructionReview = await verify();
  }
  signal?.throwIfAborted();
  return instructionReview;
};

export const handleCodexConnectionAction = async (origin, input, dependencies = {}) => {
  if (!object(input) || Object.keys(input).some(key => !["capabilityToken", "action", "settings"].includes(key))
    || !["state", "pick", "save", "connect", "confirm_browser", "presented", "list_projects", "select_project", "chrome"].includes(input.action)) {
    throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
  }
  const cap = wizardCapabilities().get(input.capabilityToken);
  if (!cap || cap.origin !== origin || cap.expiresAt <= Date.now()) throw new CodexConnectionExpiredError();
  if (input.action === "presented") {
    // This is only evidence that the host reached the App. User actions
    // still recheck live device, company, folder and registration permissions.
    if (!cap.presentation || input.settings !== undefined) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
    settleWizardPresentation(cap.presentation, "presented");
    return { content: [], structuredContent: { presentation: cap.presentation.state } };
  }
  if (cap.presentation && cap.presentation.state !== "presented") {
    throw wizardError("CODEX_CONNECTION_CONTINUE_IN_CHAT");
  }
  return runCodexSetupStep(origin, cap, input, dependencies);
};

// An App-only token is validated above. Chat owns a private, invocation-local
// state instead. Neither caller can submit a token or folder for the other.
const runCodexSetupStep = async (origin, cap, input, dependencies) => {
  if (wizardBusy().has(cap.busyKey)) throw wizardError("CODEX_CONNECTION_BUSY");
  wizardBusy().add(cap.busyKey);
  let preserveVerifiedFolder = false;
  try {
    // Expiry, membership, bridge grant and client availability are independent
    // of the hidden App capability and are checked again before every action.
    const { context, bridge, token } = await liveWizardContext(origin, cap.parameters, dependencies, dependencies.signal);
    delete cap.deviceRecovery;
    const liveKey = wizardBindingKey(origin, token, context);
    if (context.company.id !== cap.company.id || context.memberId !== cap.memberId || liveKey !== cap.busyKey) {
      throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
    }
    dependencies.signal?.throwIfAborted();
    const { filesystem } = await wizardDependencies(dependencies);
    if (input.action === "list_projects") {
      if (input.settings !== undefined) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
      const projects = await (dependencies.listProjectFolders ?? listCodexProjectFolders)({ signal: dependencies.signal });
      if (!projects) throw wizardError("CODEX_CONNECTION_PROJECT_LIST_UNAVAILABLE");
      // IDs and paths are local App data. Pin the exact single-root choices to
      // this card, and validate a clicked choice by native ID before using it.
      cap.projectChoices = projects.filter(project => project.folderPaths.length === 1)
        .map(({ projectId, name, folderPaths: [folderPath] }) => ({ projectId, name, folderPath }));
      return wizardResult(input.capabilityToken, cap, { ...cap.state, projectChoices: cap.projectChoices });
    }
    if (input.action === "select_project") {
      // The select action reuses the App-only settings envelope. Its payload
      // contains only the catalog ID; a client cannot supply its own root.
      if (!object(input.settings) || Object.keys(input.settings).length !== 1
        || !safeCodexProjectId(input.settings.projectId)) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
      const choice = cap.projectChoices?.find(project => project.projectId === input.settings.projectId);
      if (!choice) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
      const verified = await (dependencies.readProjectById ?? readCodexProjectById)(choice.projectId, { signal: dependencies.signal });
      // Missing native evidence (including a deadline) cannot establish a
      // changed path. Neither case authorizes a write or a fallback folder.
      dependencies.signal?.throwIfAborted();
      if (!verified) throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
      if (verified.projectId !== choice.projectId || verified.folderPaths.length !== 1
        || verified.folderPaths[0] !== choice.folderPath) throw wizardError("CODEX_CONNECTION_PROJECT_FOLDER_CHANGED");
      cap.project = choice;
      cap.state = { ...cap.state, stage: "folder", selection: "project", folderPath: choice.folderPath, createFolder: false };
      return wizardResult(input.capabilityToken, cap, cap.state);
    }
    if (input.settings !== undefined) {
      if (!["save", "pick", "connect"].includes(input.action) || !object(input.settings)
        || Object.keys(input.settings).some(key => !["folderPath", "displayName", "createFolder", "selection"].includes(key))
        || !safeFolderPath(input.settings.folderPath) || !safeConnectionName(input.settings.displayName)
        || (input.settings.selection !== undefined && input.settings.selection !== "folder")
        || typeof input.settings.createFolder !== "boolean") throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
      const folderPath = path.resolve(input.settings.folderPath);
      const explicitFolder = input.settings.selection === "folder" && input.action !== "pick";
      if (cap.state.selection !== undefined && folderPath !== cap.state.folderPath && !explicitFolder && input.action !== "pick") {
        throw wizardError("CODEX_CONNECTION_SELECTION_REQUIRED");
      }
      // Editing the name for the same root does not loosen its original
      // project fence. An explicitly entered different path has its own check.
      if (cap.project && folderPath !== cap.project.folderPath && input.action !== "pick") cap.project = null;
      cap.state = { ...cap.state, stage: "folder",
        ...(input.action === "pick" && cap.project ? {} : { folderPath, createFolder: input.settings.createFolder }),
        displayName: input.settings.displayName.trim() };
      if (explicitFolder && !cap.project) cap.state.selection = "folder";
    }
    if (input.action === "connect" && cap.project) {
      const options = { signal: dependencies.signal };
      const latest = cap.project.threadId
        ? await (dependencies.readProjectFolder ?? readCodexProjectFolder)(cap.project.threadId, options)
        : await (dependencies.readProjectById ?? readCodexProjectById)(cap.project.projectId, options);
      const currentPath = cap.project.threadId ? latest?.folderPath
        : latest?.folderPaths?.length === 1 ? latest.folderPaths[0] : null;
      dependencies.signal?.throwIfAborted();
      if (!latest) throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
      if (latest.projectId !== cap.project.projectId || currentPath !== cap.project.folderPath) {
        throw wizardError("CODEX_CONNECTION_PROJECT_FOLDER_CHANGED");
      }
    }
    if (input.action === "connect" && cap.state.selection === null) throw wizardError("CODEX_CONNECTION_SELECTION_REQUIRED");
    // Persist the user's typed choice before opening a native modal. A cancel,
    // unavailable GUI or interrupted modal must not lose the edited name/path.
    if (input.settings !== undefined) await bridge.writePrivateJsonFile(cap.stateFile, {
      schemaVersion: 1, folderPath: cap.state.folderPath, displayName: cap.state.displayName, createFolder: cap.state.createFolder,
    });
    if (input.action === "pick") {
      const selected = await (dependencies.chooseFolder ?? chooseCodexConnectionFolder)({ signal: dependencies.signal });
      if (selected) {
        if (!safeFolderPath(selected)) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
        if (cap.project && selected !== cap.project.folderPath) cap.project = null;
        cap.state = { ...cap.state, stage: "folder", folderPath: selected, createFolder: false,
          ...(!cap.project ? { selection: "folder" } : {}) };
      }
    }
    if (input.action === "pick") await bridge.writePrivateJsonFile(cap.stateFile, {
      schemaVersion: 1, folderPath: cap.state.folderPath, displayName: cap.state.displayName, createFolder: cap.state.createFolder,
    });
    if (input.action === "chrome") {
      // Both entry points request this after explicit Chrome consent.
      // Optional Chrome I/O never rolls back the verified folder.
      if (cap.state.stage !== "ready") throw wizardError("CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
      if (!cap.state.chromeRecoveryAvailable) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
      try {
        cap.state.chromeStatus = await recoverCodexChromeExtension({
          platform: dependencies.platform,
          filesystem: dependencies.chromeFilesystem ?? filesystem,
          home: dependencies.chromeHome,
          environment: dependencies.chromeEnvironment,
          run: dependencies.chromeRun ?? runCodexFolderPickerProcess,
          signal: dependencies.signal,
        });
      } catch {
        // OS diagnostics can contain the home path or registry values. Only
        // the independent optional status crosses the App boundary.
        cap.state.chromeStatus = "unavailable";
      }
      return wizardResult(input.capabilityToken, cap, cap.state);
    }
    if (input.action === "state" && cap.state.stage === "ready") {
      cap.state.stage = "folder";
    }
    if (input.action === "connect") {
      // A previously rendered success never grants a blind registration replay.
      // The same deterministic ID and fresh GET reconcile interrupted setup.
      cap.state.stage = "checking";
      await prepareWizardDirectory(cap.state.folderPath, !cap.project && cap.state.createFolder, filesystem, dependencies.signal);
      const folderModule = dependencies.onboarding ?? await import("./trelio-folder-onboarding.mjs");
      const existing = await inspectCodexLaunchFolder(cap.state.folderPath, { bridge, filesystem });
      if (existing?.state === "bound" && (existing.company.slug !== cap.company.slug || existing.project)) {
        throw wizardError("CODEX_CONNECTION_BINDING_CONFLICT");
      }
      // A concurrent setup can bind the folder while the trust prompt is
      // open. Validate the binding in the snapshot that each plan hashes.
      const planOptions = { filesystem, preserveExistingBinding: true };
      const prepare = () => folderModule.prepareTrelioFolderOnboarding(
        { folderPath: cap.state.folderPath, company: cap.company }, planOptions);
      const plan = await prepare();
      if (!plan.plan) throw wizardError("CODEX_CONNECTION_FOLDER_REVIEW_REQUIRED");
      dependencies.signal?.throwIfAborted();
      let approvedPlan = plan.plan;
      if ((cap.threadId || dependencies.chatFolder) && !cap.project && cap.state.selection === "folder") {
        if (!await confirmCodexConnectionProject(cap, dependencies, filesystem)) {
          cap.state.stage = "project_pending";
          return wizardResult(input.capabilityToken, cap, cap.state);
        }
        // The user can switch OAuth accounts or the Desktop can initialize
        // service Git while the native dialog is open. Renew the same scope and
        // compute the file CAS plan again under the new filesystem state.
        const live = await liveWizardContext(origin, cap.parameters, dependencies, dependencies.signal);
        if (wizardBindingKey(origin, live.token, live.context) !== cap.busyKey) {
          throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
        }
        await prepareWizardDirectory(cap.state.folderPath, false, filesystem, dependencies.signal);
        const refreshed = await prepare();
        if (!refreshed.plan) throw wizardError("CODEX_CONNECTION_FOLDER_REVIEW_REQUIRED");
        approvedPlan = refreshed.plan;
      }
      dependencies.signal?.throwIfAborted();
      if (approvedPlan.apply) await folderModule.applyTrelioFolderOnboarding(approvedPlan.apply.arguments.parameters, planOptions);
      const folder = await inspectCodexLaunchFolder(cap.state.folderPath, { bridge, filesystem });
      if (folder?.state !== "bound" || folder.folderPath !== cap.state.folderPath
        || folder.company.slug !== cap.company.slug || folder.project) {
        throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
      }
      dependencies.signal?.throwIfAborted();
      cap.state.stage = "registering";
      const receipt = await (dependencies.register ?? registerAndVerifyCodexLaunchFolder)({ origin, token, folder,
        state: { runtimeSessionId: cap.parameters.runtimeSessionId }, signal: dependencies.signal, interactive: true }, dependencies);
      if (receipt?.verified !== true) throw wizardError("CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
      // Registration read-back and local CAS are distinct from live access.
      // A policy/account change during HTTP must not leave an old green screen.
      const finalContext = await liveWizardContext(origin, cap.parameters, dependencies, dependencies.signal);
      if (wizardBindingKey(origin, finalContext.token, finalContext.context) !== cap.busyKey) {
        throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
      }
      cap.instructionReview = await verifyWizardFolderReadiness(folder.folderPath, cap.company, {
        filesystem, onboarding: folderModule, signal: dependencies.signal,
      });
      cap.state.stage = "ready";
    }
    if (input.action === "confirm_browser") {
      if (cap.state.stage !== "ready") throw wizardError("CODEX_CONNECTION_REGISTRATION_UNCONFIRMED");
      // This attempt may target another browser. A previous receipt cannot
      // describe its result, even though the registered folder stays reusable.
      delete cap.state.browserConfirmed;
      let confirmationError;
      try {
        await (dependencies.confirmBrowser ?? confirmDesktopBrowser)(origin, { companySlug: cap.company.slug, provider: "codex",
          runtimeSessionId: cap.parameters.runtimeSessionId, reuseBrowser: true },
        { bridge, signal: dependencies.signal });
      } catch (error) {
        confirmationError = error || wizardError("DESKTOP_BROWSER_CONFIRMATION_FAILED");
      }
      // The browser exchange may take almost a minute. A timeout alone says
      // nothing about a grant revoked or Git initialized during that wait.
      // Recheck the account/device and folder under the original call budget,
      // on success and failure, without replaying registration or confirmation.
      dependencies.signal?.throwIfAborted();
      const finalContext = await liveWizardContext(origin, cap.parameters, dependencies, dependencies.signal);
      if (wizardBindingKey(origin, finalContext.token, finalContext.context) !== cap.busyKey) {
        throw wizardError("CODEX_CONNECTION_SCOPE_CHANGED");
      }
      cap.instructionReview = await verifyWizardFolderReadiness(cap.state.folderPath, cap.company, {
        filesystem, onboarding: dependencies.onboarding, signal: dependencies.signal,
      });
      if (confirmationError) {
        preserveVerifiedFolder = true;
        throw confirmationError;
      }
      cap.state.browserConfirmed = true;
    }
    return wizardResult(input.capabilityToken, cap, cap.state);
  } catch (error) {
    // Only a fresh account and folder check can preserve readiness after a
    // browser-only failure. Every other refusal hides the old ready state.
    if (!preserveVerifiedFolder) cap.state.stage = "folder";
    // Approval can expire while the user is picking a folder. Keep only the
    // public login route on this live card so the next same-chat receipt can
    // recover it. No exception, token or local path enters a saved draft.
    cap.deviceRecovery = cap.wizardBridgeRecovery?.(error);
    // Only the Git classifier can expose its reviewed, path-free description.
    // Other errors still use closed codes so private I/O stays in the host.
    const gitBlocker = projectFolderGitHistoryBlocker(error);
    const code = /^[A-Z][A-Z0-9_]{2,100}$/u.test(error?.code ?? "") ? error.code : "CODEX_CONNECTION_FAILED";
    return { ...wizardResult(input.capabilityToken, cap, cap.state), isError: true,
      content: [{ type: "text", text: gitBlocker?.message ?? (preserveVerifiedFolder
        ? `Codex подключён, но привязка браузера не завершена (${code}).`
        : `Codex connection not verified (${code}).`) }],
      structuredContent: { stage: cap.state.stage, verified: cap.state.stage === "ready", code,
        ...cap.deviceRecovery, ...verifiedFolderReview(cap),
        ...(gitBlocker ? { details: gitBlocker.details } : {}),
        ...(["missing", "invalid", "expired", "replayed"].includes(error?.reason ?? error?.payload?.reason)
          ? { reason: error?.reason ?? error?.payload?.reason } : {}) },
      _meta: { "trelio/codexConnection": { capabilityToken: input.capabilityToken, companyName: cap.company.name,
        ...cap.state, errorCode: code, ...(gitBlocker ? { gitBlockerMessage: gitBlocker.message } : {}) } } };
  } finally { wizardBusy().delete(cap.busyKey); }
};

// Chat never receives an App token, paths from the system dialog, credentials
// or the project inventory. "current" uses the native thread and "saved" uses
// only this device/account/company's private draft. An absolute path supplied
// by the manual onboarding path is usable only after its verified folder plan.
export async function setupCodexProject(origin, input, dependencies = {}) {
  if (!object(input)) throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
  const { folder, chrome = false, ...parameters } = input;
  const bound = safeDesktopProjectPath(folder);
  if ((!bound && !["default", "current", "pick", "saved"].includes(folder)) || typeof chrome !== "boolean") {
    throw wizardError("CODEX_CONNECTION_INVALID_INPUT");
  }
  const options = { ...dependencies, chatFolder: folder };
  const cap = await prepareCodexSetup(origin, { schemaVersion: 1, operation: "codex_connection_open", parameters }, options);
  const { signal } = options;
  if (folder === "pick") {
    const selected = await (options.chooseFolder ?? chooseCodexConnectionFolder)({ signal });
    signal?.throwIfAborted();
    if (!selected) return { stage: "cancelled", folderRegistered: false, browserConfirmed: false };
    cap.state.folderPath = selected;
    cap.state.createFolder = false;
  } else if (bound) {
    // Reuse the ordinary manual plan instead of letting an agent-created path
    // count as permission to create a new directory or edit a foreign project.
    const { bridge, filesystem } = await wizardDependencies(options);
    const existing = await inspectCodexLaunchFolder(path.resolve(folder), { bridge, filesystem }).catch(error => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (existing?.state !== "bound" || existing.folderPath !== path.resolve(folder)
      || existing.company.slug !== parameters.companySlug || existing.project) {
      throw wizardError("CODEX_CONNECTION_BINDING_UNCONFIRMED");
    }
    cap.state.folderPath = existing.folderPath;
    cap.state.createFolder = false;
  }

  // Use the same steps, ACL checks, device lock and CAS writer as the App.
  // Persist this exact choice before the trust dialog. On a lost response
  // "saved" can reconcile the catalog and GET the immutable registration.
  const { folderPath, displayName, createFolder } = cap.state;
  const step = (action, settings) => runCodexSetupStep(origin, cap, { action, settings }, options);
  const connect = await step("connect", { folderPath, displayName, createFolder,
    ...(!cap.project && { selection: "folder" }) });
  const result = connect.structuredContent;
  if (!result.verified) {
    return { ...result, folderRegistered: false, browserConfirmed: false,
      ...((result.stage === "project_pending" || result.code === "CODEX_CONNECTION_PROJECT_OPEN_UNAVAILABLE"
        || result.code === "CODEX_CONNECTION_PROJECT_LIST_UNAVAILABLE") && {
        nextAction: "Open the selected folder in Codex, confirm trust if requested and retry with folder=saved. If the catalog remains unavailable, report the missing project verification.",
      }) };
  }

  // A request for browser linking never authorizes extension installation.
  // Optional Chrome failures leave the registered folder usable. Conversely,
  // only a live browser inventory can prove @Chrome is available to the user.
  let chromeStatus = "skipped";
  if (chrome) {
    if (cap.state.chromeRecoveryAvailable) {
      const recovery = await step("chrome");
      if (recovery.isError) return { ...recovery.structuredContent, folderRegistered: false, browserConfirmed: false };
      chromeStatus = cap.state.chromeStatus;
    } else chromeStatus = "unavailable";
  }
  const confirmation = await step("confirm_browser");
  signal?.throwIfAborted();
  if (cap.deviceRecovery) return { ...cap.deviceRecovery, folderRegistered: false, browserConfirmed: false };
  const { verified, code } = confirmation.structuredContent;
  const browserConfirmed = verified && cap.state.browserConfirmed === true;
  // Read after the browser round trip as the window may have changed while
  // waiting. A missing catalog entry must not imply lost server registration.
  const projects = await (options.listProjectFolders ?? listCodexProjectFolders)({ signal });
  signal?.throwIfAborted();
  const projectVerified = catalogFolderMatch(projects, path.resolve(folderPath));
  return {
    stage: !verified ? "folder" : !projectVerified ? "project_pending"
      : !browserConfirmed ? "browser_pending" : chrome ? "chrome_pending" : "ready",
    folderRegistered: verified, projectVerified, browserConfirmed, chromeStatus,
    ...verifiedFolderReview(cap),
    ...(verified && !projectVerified && {
      projectNext: "Verify the selected folder in Codex. Retry with folder=saved if it is missing. Keep the existing registration.",
    }),
    ...(code && { code }),
    ...(chrome && { chromeNext: "Check live @Chrome in the intended profile. If absent, ask the user to open or restart Chrome, enable ChatGPT or install it from https://chromewebstore.google.com/detail/chatgpt/hehggadaopoacecdllhhajmbjkdcmajg then check again. Do not repeat folder setup." }),
    ...(verified && !browserConfirmed && { browserNext: "Retry browser confirmation only, without folderPath, via the installed Fippo onboarding diagnostic." }),
  };
}

/** Offline MCP App: all private values arrive through host-only tool metadata.
 * No fetch, remote scripts, filesystem API or user HTML is available here.
 * Native folder selection and writes are fixed, capability-bound runtime calls. */
export const codexConnectionAppResource = () => ({
  uri: CODEX_CONNECTION_RESOURCE, mimeType: "text/html;profile=mcp-app",
  _meta: { ui: { prefersBorder: false, csp: { connectDomains: [], resourceDomains: [] } },
    "openai/widgetPrefersBorder": false, "openai/widgetCSP": { connect_domains: [], resource_domains: [] },
    "openai/widgetDescription": "Мастер подключения Codex: рабочая папка и проверенная регистрация в Fippo." },
  text: String.raw`<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Подключение Codex</title>
<style>
:root{color-scheme:light dark;font:15px/1.5 Arial,sans-serif;color:var(--color-text-primary,light-dark(#20242b,#f1f3f6));background:var(--color-background-primary,light-dark(#fff,#181b20))}*{box-sizing:border-box}body{margin:0;padding:20px}main{max-width:640px;margin:auto}h1{font-size:22px;line-height:1.3;margin:0 0 8px}h2{font-size:17px;margin:0 0 12px}p{margin:0 0 16px}.muted{color:var(--color-text-secondary,light-dark(#555e6e,#b7c0cf));font-size:14px}.surface{border:1px solid var(--color-border-primary,light-dark(#dfe3e9,#3c4350));border-radius:12px;padding:18px;margin:16px 0}.row{display:flex;align-items:center;justify-content:space-between;gap:12px}.path{overflow-wrap:anywhere;font-family:ui-monospace,monospace;font-size:13px}.check{margin:8px 0}.check span{margin-right:8px}button,input,select{font:inherit}button{min-height:44px;padding:10px 16px;border:1px solid var(--color-border-primary,light-dark(#ccd2dc,#515b6e));border-radius:8px;cursor:pointer;color:inherit;background:transparent}button.primary{background:light-dark(#303d8f,#adbaff);color:light-dark(#fff,#10183c);border-color:transparent}button.text{border:0;text-decoration:underline;padding:8px}button:disabled{cursor:wait;opacity:.6}button:focus-visible,input:focus-visible,select:focus-visible,summary:focus-visible{outline:3px solid light-dark(#6672cc,#aab8ff);outline-offset:3px}label{display:block;font-weight:600;margin:14px 0 6px}input[type=text],select{width:100%;min-height:44px;border:1px solid var(--color-border-primary,light-dark(#bbc4d3,#596579));border-radius:8px;padding:10px;background:inherit;color:inherit}label.choice{font-weight:400;display:flex;gap:8px;align-items:center;min-height:44px;margin:0}input[type=checkbox]{width:18px;height:18px}.actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}#status{margin:12px 0;overflow-wrap:anywhere}#chrome-status:empty{margin:0}#status.error{color:light-dark(#a52429,#ffabb0)}[hidden]{display:none!important}summary{cursor:pointer;min-height:44px;display:flex;align-items:center;text-decoration:underline}@media(max-width:420px){body{padding:12px}.surface{padding:14px}.actions>*{width:100%}.row{align-items:flex-start}}
</style></head><body><main aria-busy="false">
<h1 id="title">Подключить Fippo к Codex</h1><p class="muted" id="company">Загрузка подключения…</p>
<div id="setup" hidden><div class="check"><span aria-hidden="true">✓</span>Вход в Fippo подтверждён</div><div class="check"><span aria-hidden="true">✓</span>Разрешение Codex проверено</div>
<section class="surface" aria-labelledby="folder-heading"><div class="row"><h2 id="folder-heading">Рабочая папка</h2><button class="text" id="modify" type="button" aria-controls="settings" aria-expanded="false">Изменить</button></div>
<div id="selected-folder"><p id="name"></p><p id="path" class="path"></p><p class="muted">Здесь будут файлы настройки и рабочие материалы Fippo</p></div>
<div id="choose-target" hidden><p class="muted" id="choose-help">Выберите проект Codex или локальную папку для Fippo</p>
<div class="actions"><button id="project-list" type="button" aria-controls="project-picker">Выбрать проект</button><button id="choose-folder" type="button">Выбрать папку</button></div></div>
<div id="project-picker" hidden><label for="projects">Проекты Codex</label><select id="projects"></select>
<div class="actions"><button id="use-project" type="button">Выбрать</button></div></div>
<form id="settings" hidden><label for="display-name">Название подключения</label><input id="display-name" type="text" maxlength="200" required aria-describedby="name-help"><p class="muted" id="name-help">Сохраняется на этом компьютере</p>
<label for="folder-path">Локальная папка</label><input id="folder-path" type="text" maxlength="4096" required autocomplete="off" aria-describedby="path-help"><p class="muted" id="path-help">Отдельная постоянная папка для Fippo. Репозиторий с кодом не подойдёт</p>
<label class="choice"><input id="create" type="checkbox">Создать папку, если её ещё нет</label><div class="actions"><button id="pick" type="button">Выбрать существующую</button><button type="submit">Сохранить выбор</button></div></form></section>
<p class="muted" id="connect-help">По кнопке «Подключить» сохраним в папке файлы AGENTS.md и CLAUDE.md и зарегистрируем путь в вашем аккаунте Fippo. Файлы настройки сохраняют существующий текст</p>
<div id="chrome-choice" hidden><label class="choice"><input id="recover-chrome-with-setup" type="checkbox" aria-describedby="chrome-help">Установить расширение ChatGPT для работы с @Chrome</label><p class="muted" id="chrome-help">Chrome скачает расширение с сервера Google и попросит включить его</p></div>
<div class="actions"><button id="connect" class="primary" type="button">Подключить</button></div></div>
<section class="surface" id="done" hidden><h2>Codex подключён</h2><p>Папка зарегистрирована в Fippo и проверена</p><p class="path" id="done-path"></p><p id="browser-help">Свяжите браузер с Codex, чтобы открывать новые чаты из задач Fippo.</p><div class="actions" id="browser-actions"><button class="primary" id="confirm-browser" type="button">Привязать к браузеру</button></div>
<div id="chrome-recovery" hidden><div class="actions"><button class="text" id="recover-chrome" type="button">Подключить @Chrome</button></div><p class="muted" id="chrome-status" role="status" aria-live="polite"></p></div></section>
<p id="status" role="status" aria-live="polite"></p>
</main><script>
(function(){'use strict';
var cap = '', state = null, busy = false, dirty = false, rpcId = 0, pending = new Map();
var pendingPresentation = '', presentationObserver = null;
var $ = function(id) { return document.getElementById(id) };

// Only the parent host transports tool calls. No network API is available in
// the App. Match response IDs, reject unknown senders, and retain a longer
// human budget only for the existing protected encryption/unlock interaction.
function rpc(method, params) {
  var id = ++rpcId;
  return new Promise(function(resolve, reject) {
    var human = method === 'tools/call' && params.arguments.action === 'connect';
    var timer = setTimeout(function() {
      pending.delete(id); reject(new Error('HOST_TIMEOUT'));
    }, human ? 900000 : 60000);
    pending.set(id, {resolve: resolve, reject: reject, timer: timer});
    window.parent.postMessage({jsonrpc:'2.0', id:id, method:method, params:params || {}}, '*');
  });
}
function notice(text, error) {
  $('status').textContent = text;
  $('status').className = error ? 'error' : '';
  $('status').setAttribute('role', error ? 'alert' : 'status');
}
function fields(selectFolder) {
  var result = {folderPath:$('folder-path').value, displayName:$('display-name').value, createFolder:$('create').checked};
  if (selectFolder) result.selection = 'folder';
  return result;
}
function editFolder(open) {
  $('settings').hidden = !open;
  $('modify').setAttribute('aria-expanded', String(open));
  if (state?.selection === null) $('connect').hidden = !open;
  if (open) {
    $('project-picker').hidden = true;
    $('folder-path').focus();
  }
  resize();
}
function resize() {
  window.parent.postMessage({jsonrpc:'2.0', method:'ui/notifications/size-changed',
    params:{height:document.documentElement.scrollHeight}}, '*');
}
function chromeNotice(text) {
  $('chrome-status').textContent = text;

}
function renderChrome(status) {
  var messages = {
    configured:'Настройка сохранена. Откройте или перезапустите Chrome, включите расширение по запросу браузера и проверьте @Chrome в Codex.',
    files_present:'Файлы расширения найдены. Проверьте, что оно включено в нужном профиле Chrome и доступно как @Chrome в Codex.',
    profile_missing:'Не найден профиль Chrome. Откройте Google Chrome под своей учётной записью и повторите восстановление.',
    conflict:'У Chrome уже есть другая настройка расширения или путь к профилю перенаправлен. Проверьте расширение в настройках Chrome.',
    unavailable:'Не удалось сохранить настройку Chrome. Проверьте ограничения браузера и повторите попытку.'
  };
  chromeNotice(messages[status] || '');
  $('recover-chrome').textContent = status ? 'Повторить восстановление @Chrome' : 'Подключить @Chrome';
}
function render(result) {
  var meta = result && result._meta && result._meta['trelio/codexConnection'];
  if (!meta) return;
  dirty = false; state = meta; cap = meta.capabilityToken;
  $('company').textContent = meta.companyName;
  $('name').textContent = meta.displayName;
  $('path').textContent = meta.folderPath;
  $('done-path').textContent = meta.folderPath;
  $('display-name').value = meta.displayName;
  $('folder-path').value = meta.folderPath;
  $('create').checked = meta.createFolder;
  var done = meta.stage === 'ready';
  var needsSelection = meta.selection === null;
  var waiting = meta.stage === 'project_pending';
  $('selected-folder').hidden = needsSelection;
  $('choose-target').hidden = meta.selection === undefined || meta.selection === 'current';
  $('choose-help').hidden = !needsSelection;
  $('modify').hidden = needsSelection;
  $('connect').hidden = needsSelection && $('settings').hidden;
  $('connect-help').hidden = needsSelection;
  $('connect').textContent = waiting ? 'Попробовать снова' : 'Подключить';
  if (meta.projectChoices) {
    var projects = $('projects');
    projects.replaceChildren();
    meta.projectChoices.forEach(function(project) {
      var option = document.createElement('option');
      option.value = project.projectId;
      option.textContent = project.name + ' · ' + project.folderPath;
      projects.appendChild(option);
    });
    $('project-picker').hidden = meta.projectChoices.length === 0;
  }
  $('setup').hidden = done; $('done').hidden = !done;
  $('chrome-choice').hidden = !meta.chromeRecoveryAvailable;
  $('chrome-recovery').hidden = !meta.chromeRecoveryAvailable;
  renderChrome(meta.chromeStatus);
  // Folder registration alone leaves browser confirmation available for retry.
  // Once confirmed, hide the whole action row; additional profiles use Trelio's connections page.
  var browserConfirmed = meta.browserConfirmed === true;
  $('browser-actions').hidden = browserConfirmed;
  $('browser-help').textContent = browserConfirmed
    ? 'Привязка подтверждена. Из задачи Fippo можно открыть новый чат в Codex.'
    : 'Свяжите браузер с Codex, чтобы открывать новые чаты из задач Fippo.';
  if (meta.errorCode) {
    var messages = {
      DESKTOP_BROWSER_CONFIRMATION_UNCONFIRMED:'Привязка не завершена. Откройте страницу привязки снова',
      CODEX_CONNECTION_PICKER_UNAVAILABLE:'Окно выбора папки недоступно. Укажите абсолютный путь в поле «Локальная папка»',
      CODEX_CONNECTION_BINDING_CONFLICT:'Эта папка связана с другой компанией или проектом. Выберите отдельную папку',
      CODEX_CONNECTION_BINDING_UNCONFIRMED:'Не удалось подтвердить привязку папки. Повторите проверку',
      CODEX_CONNECTION_PROJECT_FOLDER_CHANGED:'Codex больше не подтверждает этот путь. Выберите проект снова',
      CODEX_CONNECTION_PROJECT_LIST_UNAVAILABLE:'Список проектов недоступен. Откройте нужную папку в Codex и запустите мастер из её проекта',
      CODEX_CONNECTION_PROJECT_OPEN_UNAVAILABLE:'Откройте выбранную папку в Codex, подтвердите доверие и повторите проверку здесь',
      CODEX_CONNECTION_SELECTION_REQUIRED:'Выберите проект или папку',
      CODEX_CONNECTION_REGISTRATION_UNCONFIRMED:'Fippo пока не подтвердил регистрацию. Проверьте соединение и повторите проверку',
      CODEX_CONNECTION_READBACK_FAILED:'Не удалось подтвердить путь в Fippo. Повторите проверку',
      CODEX_CONNECTION_FOLDER_UNSAFE:'Папка содержит символическую ссылку. Выберите обычную локальную папку'
    };
    notice((meta.gitBlockerMessage || messages[meta.errorCode] || 'Настройка не завершена. Проверьте папку, повторите проверку или передайте код ошибки агенту') + ' (' + meta.errorCode + ')', true);
  } else notice(done ? 'Подключение проверено'
    : waiting ? 'Откройте выбранную папку в Codex и подтвердите доверие, если появится запрос. Затем повторите проверку.'
    : meta.projectChoices?.length === 0 ? 'Подходящих проектов пока нет. Выберите локальную папку.' : '', false);
  resize();
}
function continueInChat() {
  if (presentationObserver) presentationObserver.disconnect();
  presentationObserver = null;
  cap = '';
  $('company').textContent = '';
  $('setup').hidden = true; $('done').hidden = true;
  notice('Подключение продолжится в чате Codex', false);
  resize();
}
function receiveOpeningResult(result) {
  if (result?.structuredContent?.presentation === 'unconfirmed') return continueInChat();
  var meta = result?._meta?.['trelio/codexConnection'];
  if (!meta?.confirmPresentation) return render(result);
  var selected = meta.capabilityToken;
  if (selected === pendingPresentation || selected === cap) return;
  pendingPresentation = selected;
  render(result);
  // A preloaded but hidden iframe is not a usable card. Report readiness only
  // when the host viewport intersects the rendered controls.
  if (typeof IntersectionObserver !== 'function') return continueInChat();
  if (presentationObserver) presentationObserver.disconnect();
  var observer = new IntersectionObserver(function(entries) {
    if (pendingPresentation !== selected || presentationObserver !== observer) return;
    if (!entries.some(function(entry) {
      return entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0;
    })) return;
    observer.disconnect();
    presentationObserver = null;
    rpc('tools/call', {name:'codex_connection_app_action',
      arguments:{capabilityToken:selected, action:'presented'}}).then(function(reply) {
      if (pendingPresentation === selected && reply?.structuredContent?.presentation === 'unconfirmed') continueInChat();
    }).catch(function() {
      if (pendingPresentation === selected) notice('Не удалось подтвердить готовность мастера', true);
    });
  });
  presentationObserver = observer;
  observer.observe($('setup'));
}
function setBusy(value) {
  busy = value;
  document.querySelector('main').setAttribute('aria-busy', String(value));
  document.querySelectorAll('button,input,select').forEach(function(el) { el.disabled = value });
}
function unconfirmed(text) {
  // A timeout, expired card or host-level refusal must hide the previous ready
  // screen too. Retain the input so reopening/rechecking can reconcile it.
  $('done').hidden = true; $('setup').hidden = false; notice(text, true);
}
async function recoverChrome(requestCap) {
  chromeNotice('Проверяем расширение и настройки Chrome…');
  try {
    var result = await rpc('tools/call', {name:'codex_connection_app_action',
      arguments:{capabilityToken:requestCap, action:'chrome'}});
    if (requestCap !== cap) return;
    if (result?.structuredContent?.verified === false && result?._meta) return render(result);
    var meta = result?._meta?.['trelio/codexConnection'];
    if (meta?.capabilityToken !== requestCap || !meta.chromeStatus) return renderChrome('unavailable');
    // Keep an independent status, including any prior Trelio browser error.
    state.chromeStatus = meta.chromeStatus;
    renderChrome(meta.chromeStatus);
  } catch {
    if (requestCap === cap) renderChrome('unavailable');
  }
}
async function action(kind, settings) {
  if (busy || !cap) return;
  var requestCap = cap;
  var focusTarget;
  var recoverAfterConnect = kind === 'connect' && state.chromeRecoveryAvailable && $('recover-chrome-with-setup').checked;
  setBusy(true);
  if (kind !== 'chrome') notice(kind === 'connect' && (state.selection === 'folder' || settings?.selection === 'folder')
    ? 'Если Codex спросит о доверии, подтвердите его и вернитесь к этому чату.'
    : kind === 'connect' ? 'Проверяем папку, сохраняем настройки и подтверждаем регистрацию в Fippo…'
    : kind === 'confirm_browser' ? 'Проверяем привязку в браузере…' : 'Проверяем подключение…', false);
  try {
    if (kind === 'chrome') return await recoverChrome(requestCap);
    var args = {capabilityToken:requestCap, action:kind};
    if (settings) args.settings = settings;
    var result = await rpc('tools/call', {name:'codex_connection_app_action', arguments:args});
    // A late response from a superseded card cannot restore an old connection.
    if (requestCap !== cap) return;
    render(result);
    if (kind === 'list_projects' && !$('project-picker').hidden) focusTarget = $('projects');
    if (!result?.isError && ['select_project', 'save', 'pick'].includes(kind) && state.selection) {
      editFolder(false);
      $('project-picker').hidden = true;
      focusTarget = $('connect');
    }
    // Only the user's Connect click starts a browser exchange, and only
    // after verified registration. Rendering or reopening a card never does.
    // Keep the existing protected App action and its separate time budget.
    if (kind === 'connect' && !result?.isError && result?.structuredContent?.verified === true
      && result._meta?.['trelio/codexConnection']?.capabilityToken === requestCap) {
      if (recoverAfterConnect) {
        // If Chrome is the default browser and closed, its normal launch for
        // Trelio can also discover the preference just written by recovery.
        await recoverChrome(requestCap);
        if (requestCap !== cap || state.stage !== 'ready') return;
      }
      notice('Проверяем привязку в браузере…', false);
      result = await rpc('tools/call', {name:'codex_connection_app_action',
        arguments:{capabilityToken:requestCap, action:'confirm_browser'}});
      if (requestCap !== cap) return;
      render(result);
    }
    if (result && result.isError && !result._meta) {
      unconfirmed('Проверка не завершена. Повторно откройте мастер через агента');
    }
  } catch (e) {
    if (requestCap === cap) unconfirmed('Нет ответа от Codex. Повторно откройте мастер в этом чате');
  } finally {
    setBusy(false);
    if (requestCap === cap) focusTarget?.focus();
    resize();
  }
}
$('modify').onclick = function() {
  editFolder($('settings').hidden);
};
$('choose-folder').onclick = function() { editFolder(true) };
$('project-list').onclick = function() {
  // Keep the local draft visible until its explicit save. The project reader
  // never discards an edited path or sends it to the native catalog.
  if (dirty) return notice('Сначала сохраните выбор папки', true);
  editFolder(false);
  return action('list_projects');
};
$('use-project').onclick = function() {
  var projectId = $('projects').value;
  if (projectId) return action('select_project', {projectId:projectId});
};
// Settings have one explicit local Save. Its pending/error lifecycle is the
// same as Connect; beforeunload protects only the unsaved local draft.
window.addEventListener('beforeunload', function(event) {
  if (dirty) { event.preventDefault(); event.returnValue = '' }
});
$('settings').oninput = function() { dirty = true };
$('settings').onsubmit = function(event) { event.preventDefault(); return action('save', fields(true)) };
$('pick').onclick = function() { return action('pick', fields()) };
$('connect').onclick = function() {
  if ($('settings').hidden || $('settings').reportValidity()) return action('connect', fields(!$('settings').hidden));
};
$('confirm-browser').onclick = function() { return action('confirm_browser') };
$('recover-chrome').onclick = function() { return action('chrome') };
window.addEventListener('message', function(event) {
  if (event.source !== window.parent) return;
  var m = event.data;
  if (!m || m.jsonrpc !== '2.0') return;
  if (m.id !== undefined && pending.has(m.id) && !m.method) {
    var p = pending.get(m.id); pending.delete(m.id); clearTimeout(p.timer);
    if (m.error) p.reject(new Error('HOST_ERROR')); else p.resolve(m.result);
    return;
  }
  if (m.method === 'ui/notifications/tool-result') receiveOpeningResult(m.params);
});
rpc('ui/initialize', {appInfo:{name:'trelio-codex-connection', version:'1.0.0'},
  appCapabilities:{tools:{}}, protocolVersion:'2026-01-26'}).then(function() {
  window.parent.postMessage({jsonrpc:'2.0', method:'ui/notifications/initialized'}, '*'); resize();
}).catch(function() { notice('Этот клиент не открыл MCP App. Используйте ручную настройку в Fippo', true) });
})();
</script></body></html>`,
});

const DEEPSEEK_DESKTOP_LOCAL_ROUTE = "/api/trelio.desktop-navigation";
const DEEPSEEK_NATIVE_SESSION_ID = /^session-[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

// The packaged Electron app runs this dedicated entry as an IPC child.
// Terminal/Web runtimes do not get a Desktop route merely by loading the same bundle.
export const isDeepseekDesktopHost = () => ["darwin", "win32"].includes(process.platform)
  && typeof process.send === "function"
  && process.argv[1]?.split(path.sep).slice(-4).join("/") === "@deepseek-ai/dsh-desktop-host/lib/index.js";

/** Host side of the navigation adapter. The renderer uses Harness's
 * authenticated owner-only connection. All Trelio device credentials remain
 * here; only the exact local workspace ID or session ID reaches the renderer. */
export const createDeepseekDesktopNavigation = ({
  origin = DESKTOP_PROFILE_ORIGIN, bridge: injectedBridge, inspect = inspectCodexLaunchFolder,
  register = registerAndVerifyCodexLaunchFolder, confirm = confirmDesktopBrowser,
} = {}) => {
  let knownSessions = new Set();
  let knownWorkspaces = [];
  let catalog;
  let active = false;

  const fetchNavigation = async (request) => {
    const reply = (action, status = 200) => Response.json({ action }, {
      status, headers: { "cache-control": "no-store" },
    });
    if (request.headers.get("x-trelio-desktop-navigation") !== "1"
      || request.headers.get("sec-fetch-site") === "cross-site") return reply(null, 403);
    if (active) return reply(null);
    active = true;
    try {
      const raw = await request.text();
      if (Buffer.byteLength(raw) > 256 * 1024) return reply(null, 400);
      const rows = JSON.parse(raw);
      if (!Array.isArray(rows) || rows.length > 100 || rows.some(row =>
        !row || typeof row.workspaceId !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/u.test(row.workspaceId)
        || typeof row.directory !== "string" || row.directory.length > 4096
        || !Array.isArray(row.sessionIds) || row.sessionIds.length > 2000
        || row.sessionIds.some(id => typeof id !== "string" || !DEEPSEEK_NATIVE_SESSION_ID.test(id)))) return reply(null, 400);
      knownSessions = new Set(rows.flatMap(row => row.sessionIds));
      knownWorkspaces = rows;

      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
      const bridge = injectedBridge ?? await import("./trelio-workspace.mjs");
      const token = await bridge.readExistingBridgeSessionToken(origin, { signal });
      if (!token?.startsWith("twb_")) return reply(null);
      const credentialFingerprint = crypto.createHash("sha256").update(token).digest("hex");
      const signature = JSON.stringify(rows.map(({ workspaceId, directory }) => [workspaceId, directory]));
      if (catalog?.credentialFingerprint !== credentialFingerprint
        || catalog.signature !== signature || catalog.refreshAt < Date.now()) {
        const folders = new Map();
        let retry = false;
        for (const row of rows) {
          if (signal.aborted) { retry = true; break; }
          try {
            const folder = await inspect(row.directory, { bridge });
            // The directory chosen by the renderer must be the managed root.
            // A nested workspace must not silently open a different folder.
            if (folder?.state !== "bound" || folder.folderPath !== row.directory) continue;
            const result = await register({ origin, token, folder, signal, provider: "deepseek", readBack: false }, { bridge });
            if (result.registered === true) folders.set(result.id, { folder, workspaceId: row.workspaceId });
          } catch { retry = true; }
        }
        catalog = { credentialFingerprint, signature, folders, refreshAt: Date.now() + (retry ? 30_000 : 300_000) };
      }

      const remote = await bridge.request(origin, token, "/api/agent-workspaces/deepseek-desktop/next", {
        method: "POST", signal,
      });
      const { action } = await remote.json();
      if (action?.kind === "resume" && knownSessions.has(action.sessionId)) {
        return reply({ kind: "resume", sessionId: action.sessionId });
      }
      if (action?.kind !== "start") return reply(null);
      const selected = catalog.folders.get(action.folderId);
      if (!selected || typeof action.taskPath !== "string"
        || !/^\/[^/?#]+\/[^/?#]+\/tasks\/[1-9][0-9]*\/$/u.test(action.taskPath)) return reply(null);
      // Recheck the local binding at dispatch, even if its last published
      // catalogue entry is still within the refresh window.
      const local = await inspect(selected.folder.folderPath, { bridge });
      if (local?.state !== "bound" || codexLaunchFolderId(token, origin, local, "deepseek") !== action.folderId) return reply(null);
      const taskUrl = new URL(action.taskPath, origin);
      if (taskUrl.origin !== origin) return reply(null);
      // Match the browser launchers: the first U+2060 protects the space
      // immediately after the URL from trimming, even if newlines are dropped.
      // The second keeps the editable paragraph visually empty but present.
      // The public draft link can migrate without changing the paired origin
      // used by the private bridge or the folder identity checks above.
      const taskLink = FIPPO_LEGACY_WEB_ORIGINS.has(taskUrl.origin)
        ? new URL(taskUrl.pathname, FIPPO_SERVICE_ORIGIN).href : taskUrl.href;
      return reply({ kind: "start", workspaceId: selected.workspaceId,
        prompt: `Fippo Agent Workspaces ${taskLink} \u2060\n\n\u2060` });
    } catch {
      return reply(null, 503);
    } finally {
      active = false;
    }
  };
  return {
    hasSession: id => knownSessions.has(id),
    // The polling catalogue can predate first setup by minutes. During
    // explicit onboarding re-inspect only this native session's workspace.
    // Neither the company slug nor a model-supplied path may select a folder.
    confirmBrowser: (companySlug, sessionId, signal) => confirm(origin, { companySlug, provider: "deepseek" }, {
      bridge: injectedBridge, signal,
      prepareFolder: async ({ bridge, token, signal: confirmationSignal }) => {
        const candidates = knownWorkspaces.filter(row => row.sessionIds.includes(sessionId));
        if (candidates.length !== 1) throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
        const [{ directory }] = candidates;
        const folder = await inspect(directory, { bridge });
        if (folder?.state !== "bound" || folder.folderPath !== directory || folder.company.slug !== companySlug) {
          throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
        }
        const receipt = await register({
          origin, token, folder, signal: confirmationSignal, provider: "deepseek",
        }, { bridge });
        if (receipt?.verified !== true) throw wizardError("DESKTOP_BROWSER_FOLDER_UNAVAILABLE");
      },
    }),
    route: { path: DEEPSEEK_DESKTOP_LOCAL_ROUTE, methods: ["POST"], requestBody: "buffered", fetch: fetchNavigation },
  };
};

// This small browser face is written with Harness's documented factory
// wrapper by the signed installer. It contains no endpoints outside the
// embedded app, bearer values, Node imports or model-visible tools.
export function applyDeepseekDesktopClient(ctx) {
  if (location.protocol !== "dsh-app:" || location.hostname !== "app") return;
  const route = "/api/trelio.desktop-navigation";
  if (typeof ctx.uiWorkspace?.startSession !== "function" || typeof ctx.uiWorkspace?.openSession !== "function"
    || typeof ctx.workspaces?.list?.getSnapshot !== "function") return;
  ctx.effect(() => {
    const lifetime = new AbortController();
    let checking = false;
    const check = async () => {
      if (checking || lifetime.signal.aborted) return;
      const snapshot = ctx.workspaces.list.getSnapshot();
      if (snapshot.phase !== "ready" || snapshot.items.length === 0) return;
      const archived = new Set(snapshot.archivedSessionIds ?? []);
      const rows = snapshot.items.slice(0, 100).map(workspace => ({
        workspaceId: workspace.workspaceId,
        directory: workspace.path,
        sessionIds: workspace.sessionIds.filter(id => /^session-[0-9a-f-]{36}$/u.test(id)
          && !archived.has(id)).slice(0, 2000),
      }));
      checking = true;
      try {
        const response = await fetch(route, {
          method: "POST",
          headers: { "content-type": "application/json", "x-trelio-desktop-navigation": "1" },
          body: JSON.stringify(rows), signal: lifetime.signal,
        });
        if (!response.ok || lifetime.signal.aborted) return;
        const { action } = await response.json();
        if (lifetime.signal.aborted || !action) return;
        const current = ctx.workspaces.list.getSnapshot();
        if (action.kind === "start" && current.items.some(row => row.workspaceId === action.workspaceId)) {
          // A blank can already contain a draft. Preserve it and append the
          // new task context. startSession prepares text without submitting.
          ctx.uiWorkspace.startSession(action.workspaceId, { prompt: action.prompt, whenDraftExists: "append" });
        } else if (action.kind === "resume" && !(current.archivedSessionIds ?? []).includes(action.sessionId)
          && current.items.some(row => row.sessionIds.includes(action.sessionId))) {
          ctx.uiWorkspace.openSession(action.sessionId);
        }
      } catch { /* A disconnected app never retries an already consumed action. */ }
      finally { checking = false; }
    };
    const unsubscribe = ctx.workspaces.list.subscribe(check);
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 15_000);
    void check();
    return () => {
      lifetime.abort();
      unsubscribe();
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, "trelio: native desktop navigation");
}

export const buildDeepseekDesktopClientBundle = (fippo = false) =>
  `window.__ModuleLoader__.load({ id: "@${fippo ? "fippo" : "trelio"}/deepseek-harness", factory: () => ({
    name: "${fippo ? "fippo" : "trelio"}-desktop-navigation",
    inject: ["workspaces", "uiWorkspace"],
    apply: ${applyDeepseekDesktopClient.toString()}
  }) });\n`;

/**
 * A signed extension owns its native SDK, but the scheduler owns admission
 * and the durable send fence. Meet on a private local stream, without ever
 * exposing a tool that accepts a prompt, destination, executable or endpoint.
 * This function is also embedded by value in the standalone MultiTool module:
 * all its dependencies must be built-ins, with no imports from a user project.
 */
export async function subscriptionHost({ kind, origin, scope = "", directory, prepare, reconcile, keepAlive = false }, call) {
  const [fs, path, net, crypto] = await Promise.all([
    import("node:fs/promises"), import("node:path"), import("node:net"), import("node:crypto"),
  ]);
  const unavailable = () => new Error("SUBSCRIPTION_HOST_UNAVAILABLE");
  const windows = process.platform === "win32";
  // The signed loader has already hardened this exact directory, including
  // its inheritable Windows ACL. Neither the project nor the model chooses it.
  // Keep the marker separate even for two projects using the same extension.
  const stat = await fs.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || (windows
    ? await fs.realpath(directory) !== directory
    : stat.uid !== process.getuid() || (stat.mode & 0o777) !== 0o700)) throw unavailable();
  const digest = value => crypto.createHash("sha256").update(value).digest("hex");
  const route = digest(JSON.stringify(["fippo/subscription-ipc/v1", origin, kind, scope]));
  const record = path.join(directory, "watch-" + route + ".json");
  // Only a short-lived rendezvous capability is stored beside the existing
  // private receipts. No model input, thread, event, account or OAuth secret.
  // Replacing a crashed instance rotates BOTH its address and its key.
  const key = call ? await call.readKey(record) : crypto.randomBytes(32);
  if (key.length !== 32) throw unavailable();
  const name = "fippo-watch-" + digest(key).slice(0, 44);
  const address = windows ? "\\\\.\\pipe\\" + name : "/tmp/" + name + ".sock";

  // On Windows the named-pipe namespace is shared. A PID, a successful
  // connect, or even a previously authenticated packet cannot identify a
  // live peer. Each side supplies a fresh challenge, and every encrypted
  // record is bound to that conversation, the route and its single phase.
  // No application payload crosses the stream until the host has checked
  // the exact native session and answered the scheduler's challenge.
  function channel(socket) {
    socket.on("error", () => socket.destroy());
    socket.setTimeout(120_000, () => socket.destroy());
    const chunks = socket[Symbol.asyncIterator]();
    let bytes = Buffer.alloc(0);
    let context = route;
    const bind = nonce => {
      if (typeof nonce !== "string" || !/^[0-9a-f-]{36}$/u.test(nonce)) throw unavailable();
      context += "/" + nonce;
    };
    const send = (phase, value) => {
      const nonce = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from(context + "/" + phase));
      const body = Buffer.concat([nonce, cipher.update(JSON.stringify(value)), cipher.final(), cipher.getAuthTag()]);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(body.length);
      socket.write(Buffer.concat([size, body]));
    };
    const read = async phase => {
      const fill = async n => {
        while (bytes.length < n) {
          const next = await chunks.next();
          if (next.done) throw unavailable();
          bytes = Buffer.concat([bytes, next.value]);
        }
      };
      await fill(4);
      const size = bytes.readUInt32BE();
      // Covers the bounded page of opaque references, never a transcript.
      if (size <= 28 || size > 512 * 1024) throw unavailable();
      await fill(4 + size);
      const body = bytes.subarray(4, 4 + size);
      bytes = bytes.subarray(4 + size);
      const cipher = crypto.createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
      cipher.setAAD(Buffer.from(context + "/" + phase));
      cipher.setAuthTag(body.subarray(-16));
      return JSON.parse(Buffer.concat([cipher.update(body.subarray(12, -16)), cipher.final()]).toString());
    };
    return { bind, send, read };
  }

  if (call) {
    const { target, event, operation, beforeSend } = call;
    if (target.kind !== kind) throw unavailable();
    const socket = net.connect(address);
    try {
      const { send, read, bind } = channel(socket);
      bind(await read("hello"));
      const challenge = crypto.randomUUID();
      send("identify", { target, id: event.id, operation, challenge });
      bind(challenge);
      if (await read("ready") !== true || socket.destroyed) throw unavailable();
      // Cancellation or a stale row must win before the ONLY payload send.
      // If the response disappears after this commit, the next tick can
      // only read the native inbox/history, never reissue the command.
      if (operation === "enqueue") await beforeSend();
      send("event", event);
      return await read("receipt");
    } finally {
      socket.destroy();
      key.fill(0);
    }
  }

  const connections = new Set();
  let closed = false;
  const serve = async socket => {
    const { send, read, bind } = channel(socket);
    const challenge = crypto.randomUUID();
    send("hello", challenge);
    bind(challenge);
    const { target, id, operation, challenge: peer } = await read("identify");
    bind(peer);
    if (target?.kind !== kind || !["enqueue", "reconcile"].includes(operation)) throw unavailable();
    const lease = await prepare(target, id, operation);
    try {
      if (!lease || closed || (operation === "enqueue" && typeof lease.send !== "function")) throw unavailable();
      send("ready", true);
      const event = await read("event");
      if (closed || event?.id !== id || typeof event.text !== "string") throw unavailable();
      const result = operation === "enqueue" ? await lease.send(event)
        : await (lease.reconcile ?? reconcile)(target, event);
      send("receipt", result);
      socket.end();
    } finally { await lease?.dispose?.(); }
  };
  const server = net.createServer(socket => {
    connections.add(socket);
    socket.once("close", () => connections.delete(socket));
    void serve(socket).catch(() => socket.destroy());
  });
  const dispose = async () => {
    if (closed) return;
    closed = true;
    server.close();
    for (const socket of connections) socket.destroy();
    // A newly loaded extension may already own this project's address.
    const owner = await fs.readFile(record, "utf8").catch(() => null);
    if (owner === JSON.stringify({ capability: key.toString("hex") })) await fs.unlink(record).catch(() => {});
    key.fill(0);
  };
  const pending = record + "." + crypto.randomUUID();
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(address, resolve);
    });
    // A native sidecar exists solely for this socket. Embedded extensions
    // instead follow the lifecycle of their parent application.
    if (!keepAlive) server.unref();
    if (!windows) await fs.chmod(address, 0o600);
    await fs.writeFile(pending, JSON.stringify({ capability: key.toString("hex") }), { flag: "wx", mode: 0o600 });
    await fs.rename(pending, record);
    return dispose;
  } catch {
    await fs.unlink(pending).catch(() => {});
    await dispose();
    throw unavailable();
  }
}

export function subscriptionIpcDelivery(options) {
  const call = async (operation, target, event, beforeSend) => {
    try {
      return await subscriptionHost(options, { operation, target, event, beforeSend, async readKey(record) {
        // The scheduler uses the normal private-file reader, including the
        // Windows ACL worker. No path read from the marker is ever opened.
        const { readPrivateJsonFile } = await import("./trelio-workspace.mjs");
        const { capability } = await readPrivateJsonFile(record, { maximumBytes: 256 });
        if (typeof capability !== "string" || !/^[a-f0-9]{64}$/u.test(capability)) throw new Error();
        return Buffer.from(capability, "hex");
      } });
    } catch { throw new Error("SUBSCRIPTION_HOST_UNAVAILABLE"); }
  };
  const reconcile = (target, event) => call("reconcile", target, event);
  return {
    enqueue: (target, event, beforeSend) => call("enqueue", target, event, beforeSend),
    reconcile,
    async wake(target, events) {
      // Only the scheduler's queued phase supplies a queuedId. A native
      // client may resume its *existing* queue if it has positive evidence.
      // A missing/uncertain receipt never authorizes another enqueue.
      const consumed = [];
      for (const event of events) {
        const result = await reconcile(target, event);
        if (result?.status === "consumed") consumed.push(event.id);
      }
      return { consumed };
    },
  };
}

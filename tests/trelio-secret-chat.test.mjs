import assert from "node:assert/strict";
import { randomUUID, webcrypto } from "node:crypto";
import test from "node:test";

import {
  buildKnownAgentSecretChatWrite,
  handleKnownAgentSecretChatSave,
  normalizeKnownAgentSecretChatInput,
  buildLocalAgentSecretWrite,
  buildLocalSecretRequestFingerprint,
} from "../host-runtime/scripts/trelio-secret-chat.mjs";
import { createAgentEncryptionDevice, decryptCompanyPayload } from "../host-runtime/scripts/trelio-company-encryption.mjs";
import { BridgePairingRequiredError, BridgePluginUpgradeRequiredError } from "../host-runtime/scripts/trelio-workspace.mjs";
import { handleTrelioLocalActionOperation } from "../host-runtime/scripts/trelio-local-context.mjs";

const companyId = randomUUID();
const companySlug = "synthetic-company";
const secretId = randomUUID();
const companyMemberId = randomUUID();
const runId = randomUUID();
const canary = "SYNTHETIC-LOCAL-CHAT-" + randomUUID();
const fields = [
  { key: "username", label: "Логин " + canary, type: "username", required: true },
  { key: "password", label: "Пароль " + canary, type: "password", required: true },
  { key: "optional", label: "Заметка", type: "text", required: false },
];
const createInput = () => ({
  runId, expectedCurrentVersion: 0, clientRequestId: "synthetic-save",
  userExplicitlyRequestedPersistentStorage: true,
  values: { username: "user-" + canary, password: "password-" + canary },
  newSecret: { scopeType: "company", scopeId: companyId, name: "Доступ " + canary, fields },
});
const contextFor = (encrypted) => ({
  companyId, companySlug, companyMemberId, secretId, currentVersion: 0,
  storageMode: encrypted ? "company_e2ee" : "trelio",
  encryptionState: encrypted ? "encrypted" : "plain",
  allowAgentSaveChatSecrets: true, fields,
});
const encryptionFixture = async () => {
  const scope = await webcrypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const device = await createAgentEncryptionDevice();
  return {
    runtime: {
      state: "encrypted", accessState: "ready", company: { id: companyId, slug: companySlug },
      scope: {
        id: randomUUID(), epoch: 1,
        publicEncryptionJwk: await webcrypto.subtle.exportKey("jwk", scope.publicKey),
      },
      device: { id: randomUUID() },
    },
    device,
    scopePrivateEncryptionKey: {
      privateKey: scope.privateKey,
      privateJwk: await webcrypto.subtle.exportKey("jwk", scope.privateKey),
    },
  };
};

test("protected human input reuses company Secret codecs without chat flags or assistant-content markers", async () => {
  const input = { runId, clientRequestId: "synthetic-protected-input", expectedCurrentVersion: 0,
    newSecret: createInput().newSecret };
  const values = { username: "synthetic-input-user", password: "synthetic-input-password", optional: null };
  const key = Buffer.from("synthetic-protected-device-material");
  const encryption = await encryptionFixture();
  for (const encrypted of [false, true]) {
    const context = { ...contextFor(encrypted), allowAgentSaveChatSecrets: false, protectedInputStorageSupported: true };
    const make = () => buildLocalAgentSecretWrite({ input, values, source: "protected_input", context,
      companyEncryption: encrypted ? encryption : null, token: { opaqueHandle: true }, fingerprintKey: key });
    const write = await make(), second = await make();
    assert.equal(write.userExplicitlyRequestedPersistentStorage, undefined);
    assert.equal(write.userExplicitlyRequestedGeneratedPersistentStorage, undefined);
    assert.equal(write.localWrite.requestFingerprint, second.localWrite.requestFingerprint);
    assert.equal(key.toString(), "synthetic-protected-device-material");
    assert.equal(write.localWrite.contentProtection, encrypted ? "company_e2ee_v1" : "server_keyring_v1");
    if (encrypted) {
      assert.equal(JSON.stringify(write).includes("synthetic-input-password"), false);
      assert.equal(JSON.stringify(write).includes(createInput().newSecret.name), false);
      const payload = write.localWrite.encryptedPayloads.find(value => value.entityType === "agent_secret.value");
      assert.equal(payload.entityId, secretId);
      assert.equal(payload.entityRevision, 1);
      const opened = await decryptCompanyPayload({ encryptedPayload: payload,
        scopePrivateKey: encryption.scopePrivateEncryptionKey.privateKey,
        scopePrivateJwk: encryption.scopePrivateEncryptionKey.privateJwk });
      assert.deepEqual({ ...opened.values.values_json }, { username: values.username, password: values.password });
    } else assert.deepEqual(write.localWrite.values, values);
    await assert.rejects(buildLocalAgentSecretWrite({ input, values, source: "protected_input",
      context: { ...context, protectedInputStorageSupported: false }, companyEncryption: encrypted ? encryption : null,
      fingerprintKey: key }), error => error.code === "AGENT_SECRET_CHAT_INPUT_INVALID");
  }
  assert.notEqual(buildLocalSecretRequestFingerprint({ key, source: "protected_input", binding: values }),
    buildLocalSecretRequestFingerprint({ key, source: "generated", binding: values }));
  await assert.rejects(buildLocalAgentSecretWrite({ input, values, source: "protected_input",
    context: { ...contextFor(false), protectedInputStorageSupported: true },
    companyEncryption: null, token: "a-token-is-not-protected-device-material" }),
  error => error.code === "AGENT_SECRET_CHAT_INPUT_INVALID");
});

test("local chat input requires exact storage intent and a complete bounded target", () => {
  for (const input of [
    { ...createInput(), userExplicitlyRequestedPersistentStorage: false },
    { ...createInput(), secretId },
    { ...createInput(), value: canary },
    { ...createInput(), values: { bad: { token: canary } } },
    { ...createInput(), values: { password: "x".repeat(65537) } },
    { ...createInput(), newSecret: { ...createInput().newSecret, fields: [...fields, fields[0]] } },
  ]) {
    assert.throws(() => normalizeKnownAgentSecretChatInput(input), (error) => {
      assert.doesNotMatch(error.message, new RegExp(canary, "u"));
      return error.code === "AGENT_SECRET_CHAT_INPUT_INVALID";
    });
  }
});

test("new-card normalization preserves secret type and reports unknown fields without echoing them", () => {
  // This matches the shape that originally failed before any token or ACL
  // lookup: an API template with one token field and an explicit secret type.
  const apiKeyInput = {
    ...createInput(),
    values: { token: "token-" + canary },
    newSecret: {
      ...createInput().newSecret,
      secretType: "api_key",
      templateType: "api",
      fields: [{ key: "token", label: "API token", type: "token", required: true }],
    },
  };
  const normalized = normalizeKnownAgentSecretChatInput(apiKeyInput);
  assert.equal(normalized.newSecret.secretType, "api_key");
  assert.equal(normalized.newSecret.templateType, "api");

  const unknownField = "unsupported_" + canary;
  assert.throws(() => normalizeKnownAgentSecretChatInput({
    ...apiKeyInput,
    newSecret: { ...apiKeyInput.newSecret, [unknownField]: true },
  }), (error) => {
    assert.equal(error.code, "AGENT_SECRET_CHAT_INPUT_INVALID");
    assert.equal(error.reason, "unsupported_new_secret_field");
    assert.match(error.message, /сохранив прежние templateType, fields, values и clientRequestId/u);
    assert.doesNotMatch(error.message, new RegExp(canary, "u"));
    return true;
  });
  assert.throws(() => normalizeKnownAgentSecretChatInput({
    ...apiKeyInput, newSecret: { ...apiKeyInput.newSecret, secretType: "synthetic-unknown" },
  }), (error) => error.reason === "invalid_secret_type");
});

test("both modes use complete replacement; E2EE metadata and values stay opaque", async () => {
  const encryption = await encryptionFixture();
  const input = normalizeKnownAgentSecretChatInput(createInput());
  const plain = await buildKnownAgentSecretChatWrite({
    input, context: contextFor(false), token: "synthetic-paired-token", companyEncryption: null,
  });
  assert.equal(plain.localWrite.contentProtection, "server_keyring_v1");
  assert.deepEqual(plain.localWrite.values, input.values);
  assert.equal(plain.localWrite.encryptedPayloads, undefined);
  const build = (source) => buildKnownAgentSecretChatWrite({
    input: source, context: contextFor(true), token: "synthetic-paired-token", companyEncryption: encryption,
  });
  const first = await build(input);
  const repeated = await build(input);
  assert.equal(first.localWrite.requestFingerprint, repeated.localWrite.requestFingerprint);
  assert.notEqual(first.localWrite.encryptedPayloads[1].ciphertext, repeated.localWrite.encryptedPayloads[1].ciphertext);
  assert.notEqual(first.localWrite.newSecret.name, repeated.localWrite.newSecret.name);
  assert.doesNotMatch(JSON.stringify(first), new RegExp(canary, "u"));
  assert.notEqual(first.localWrite.requestFingerprint, (await build({
    ...input, values: { ...input.values, password: "another-synthetic-password" },
  })).localWrite.requestFingerprint);
  for (const payload of first.localWrite.encryptedPayloads) {
    const opened = await decryptCompanyPayload({
      encryptedPayload: payload,
      scopePrivateKey: encryption.scopePrivateEncryptionKey.privateKey,
      scopePrivateJwk: encryption.scopePrivateEncryptionKey.privateJwk,
    });
    if (payload.entityType === "agent_secret.value") {
      assert.equal(payload.entityId, secretId);
      assert.equal(payload.entityRevision, 1);
      assert.deepEqual(opened.values.values_json, input.values);
    } else {
      assert.equal(opened.values.name, input.newSecret.name);
      assert.equal(opened.values.field_label_0, fields[0].label);
      assert.equal(opened.values.public_description, "");
    }
  }
  for (const encrypted of [false, true]) {
    await assert.rejects(buildKnownAgentSecretChatWrite({
      input: { ...input, values: { password: canary } },
      context: contextFor(encrypted),
      token: "synthetic-token", companyEncryption: encrypted ? encryption : null,
    }), /полную схему/u);
  }
});

test("local facade sends no E2EE plaintext and returns only whitelisted success fields", async () => {
  const encryption = await encryptionFixture();
  const calls = [];
  const proof = { synthetic: "one-use-hook-proof" };
  const result = await handleKnownAgentSecretChatSave("https://trelio.example", {
    companySlug, arguments: createInput(), runtimeSessionProof: proof,
  }, {
    getToken: async () => "synthetic-paired-token",
    checkCompatibility: async () => {},
    getEncryptionContext: async () => encryption,
    sendRequest: async (_origin, _token, pathname, options) => {
      calls.push({ pathname, ...options });
      assert.doesNotMatch(JSON.stringify(calls), new RegExp(canary, "u"));
      if (calls.length === 1) return { json: async () => contextFor(true) };
      assert.equal(JSON.parse(options.body).nativeTool, "save_known_agent_secret");
      assert.deepEqual(JSON.parse(options.body).runtimeSessionProof, proof);
      return { json: async () => ({
        structuredContent: {
          ok: true, secret: { id: secretId, currentVersion: 1, storageMode: "company_e2ee", hasValue: true, unexpectedValue: canary },
          unexpectedValue: canary,
        },
      }) };
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(result.structuredContent.ok, true);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(canary, "u"));
});

test("policy denial, cancellation and unready device never submit secret bytes", async () => {
  for (const scenario of ["policy", "device", "cancel"]) {
    let calls = 0;
    const controller = new AbortController();
    if (scenario === "cancel") controller.abort();
    const result = await handleKnownAgentSecretChatSave("https://trelio.example", {
      companySlug, arguments: createInput(),
    }, {
      signal: controller.signal,
      getToken: async () => "synthetic-token",
      checkCompatibility: async () => {},
      getEncryptionContext: async () => { throw new Error(canary); },
      sendRequest: async () => {
        calls++;
        if (scenario === "policy") throw Object.assign(new Error(canary), { statusCode: 403, code: canary });
        return { json: async () => contextFor(true) };
      },
    });
    assert.equal(result.isError, true);
    assert.ok(calls <= 1);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(canary, "u"));
  }
});

test("existing-card writes clear optional fields and seal only the value entity", async () => {
  const encryption = await encryptionFixture();
  const input = normalizeKnownAgentSecretChatInput({
    secretId, runId, expectedCurrentVersion: 7, clientRequestId: "rotate",
    userExplicitlyRequestedPersistentStorage: true,
    values: { ...createInput().values, optional: null },
  });
  for (const encrypted of [false, true]) {
    const write = await buildKnownAgentSecretChatWrite({
      input, context: contextFor(encrypted), token: "synthetic-token",
      companyEncryption: encrypted ? encryption : null,
    });
    assert.equal(write.localWrite.newSecret, undefined);
    assert.deepEqual(write.localWrite.fieldKeys, ["username", "password"]);
    if (encrypted) {
      assert.equal(write.localWrite.encryptedPayloads.length, 1);
      assert.equal(write.localWrite.encryptedPayloads[0].entityId, secretId);
      assert.equal(write.localWrite.encryptedPayloads[0].entityRevision, 8);
    } else {
      assert.deepEqual(write.localWrite.values, createInput().values);
    }
  }
});

test("plain facade uses the same local action and sanitizes native policy errors", async () => {
  for (const code of [null, "TRELIO_RUNTIME_HOOK_REQUIRED", "AGENT_RUNTIME_POLICY_NOT_SATISFIED", "MCP_REAUTHORIZATION_REQUIRED"]) {
    let calls = 0;
    const result = await handleKnownAgentSecretChatSave("https://trelio.example", {
      companySlug, arguments: createInput(),
    }, {
      getToken: async () => "synthetic-token", checkCompatibility: async () => {},
      getEncryptionContext: async () => { assert.fail("Plain save must not initialize company encryption."); },
      sendRequest: async (_origin, _token, pathname, options) => {
        if (++calls === 1) return { json: async () => contextFor(false) };
        assert.match(pathname, /\/actions\/execute$/u);
        assert.deepEqual(JSON.parse(options.body).arguments.localWrite.values, createInput().values);
        return { json: async () => code
          ? { isError: true, structuredContent: { code, unexpected: canary }, content: [{ text: canary }] }
          : { structuredContent: { ok: true, secret: { id: secretId, currentVersion: 1, storageMode: "trelio", hasValue: true } } },
        };
      },
    });
    assert.equal(calls, 2);
    if (code) assert.equal(result.structuredContent.code, code);
    else assert.equal(result.structuredContent.ok, true);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(canary, "u"));
  }
});

test("the generic facade intercepts secrets before provider lookup and preserves host recovery", async () => {
  const rejected = await handleTrelioLocalActionOperation("https://trelio.example", {
    companySlug, nativeTool: "save_known_agent_secret",
    arguments: { ...createInput(), userExplicitlyRequestedPersistentStorage: false },
  });
  assert.equal(rejected.structuredContent.code, "AGENT_SECRET_CHAT_INPUT_INVALID");
  assert.doesNotMatch(JSON.stringify(rejected), new RegExp(canary, "u"));
  const unknownField = "unsupported_" + canary;
  const unsupported = await handleTrelioLocalActionOperation("https://trelio.example", {
    companySlug, nativeTool: "save_known_agent_secret",
    arguments: {
      ...createInput(), newSecret: { ...createInput().newSecret, [unknownField]: true },
    },
  });
  assert.equal(unsupported.structuredContent.reason, "unsupported_new_secret_field");
  assert.match(unsupported.structuredContent.message, /сохранив прежние templateType, fields, values и clientRequestId/u);
  assert.doesNotMatch(JSON.stringify(unsupported), new RegExp(canary, "u"));
  for (const error of [
    new BridgePairingRequiredError({ deviceName: "Synthetic device", pairingId: randomUUID(), expiresAt: "2099-01-01" }),
    new BridgePluginUpgradeRequiredError({ minimumVersion: "999.0.0" }),
  ]) {
    await assert.rejects(handleKnownAgentSecretChatSave("https://trelio.example", {
      companySlug, arguments: createInput(),
    }, {
      getToken: async () => { throw error; },
      sendRequest: async () => { assert.fail("No secret request precedes pairing."); },
    }), (actual) => actual === error);
    assert.doesNotMatch(error.message, new RegExp(canary, "u"));
  }
});

const updatedAt = "2026-12-20T10:00:00.000Z";
const editInput = () => ({
  secretId, runId, clientRequestId: "append-http", expectedCurrentVersion: 1,
  userExplicitlyRequestedPersistentStorage: true,
  edit: { expectedUpdatedAt: updatedAt, fields: [
    { key: "http_password", type: "password", label: "HTTP " + canary, required: true },
  ] },
  values: { http_password: canary },
});

test("partial edits send only the plain delta and reject a changed revision before checkout", async () => {
  const context = { ...contextFor(false), currentVersion: 1, updatedAt };
  const input = normalizeKnownAgentSecretChatInput(editInput());
  const make = input => buildKnownAgentSecretChatWrite({ input, context, token: "synthetic", companyEncryption: null });
  const write = await make(input);
  assert.deepEqual(write.localWrite.values, input.values);
  assert.deepEqual(write.localWrite.edit, input.edit);
  assert.deepEqual(write.localWrite.fieldKeys, ["http_password"]);
  const rename = await make(normalizeKnownAgentSecretChatInput({
    ...input, values: undefined, edit: { expectedUpdatedAt: updatedAt, metadataOnly: true,
      fields: [{ key: "optional", label: "Updated", type: "text" }] },
  }));
  assert.equal(rename.localWrite.edit.fields[0].required, false);
  await assert.rejects(make({ ...input, expectedCurrentVersion: 0 }), { code: "AGENT_SECRET_EDIT_CONFLICT" });
  await assert.rejects(make({ ...input, edit: { ...input.edit, expectedUpdatedAt: "2026-01-01T00:00:00Z" } }),
    { code: "AGENT_SECRET_EDIT_CONFLICT" });
  await assert.rejects(make({ ...input, edit: { ...input.edit, fields: [{ ...fields[0], type: "token" }] } }));
  for (const invalid of [
    { ...input, edit: { ...input.edit, metadataOnly: true } },
    { ...input, edit: { ...input.edit, scopeType: "company" } },
    { ...input, values: { password: null } },
    { ...input, values: { password: "" } },
    { ...input, newSecret: createInput().newSecret },
  ]) assert.throws(() => normalizeKnownAgentSecretChatInput(invalid));
});

test("metadata only preserves version zero in both modes without grant or chat opt-in", async () => {
  for (const encrypted of [false, true]) {
    const encryption = encrypted ? await encryptionFixture() : null;
    const { values: _values, ...input } = editInput();
    input.expectedCurrentVersion = 0;
    input.edit = { ...input.edit, metadataOnly: true, publicDescription: "new-" + canary };
    const context = { ...contextFor(encrypted), updatedAt, allowAgentSaveChatSecrets: false };
    const requests = [];
    const result = await handleKnownAgentSecretChatSave("https://example.test", { companySlug, arguments: input }, {
      getToken: async () => "synthetic", checkCompatibility: async () => {}, getEncryptionContext: async () => encryption,
      sendRequest: async (_origin, _token, path, options) => {
        requests.push(path);
        if (path.includes("chat-save-context")) return { json: () => context };
        const { localWrite } = JSON.parse(options.body).arguments;
        assert.deepEqual(localWrite.fieldKeys, []);
        assert.deepEqual(localWrite.values, {});
        assert.equal(localWrite.edit.name, undefined);
        if (encrypted) {
          assert.equal(localWrite.encryptedPayloads.length, 1);
          assert.ok(!options.body.includes(canary));
        }
        return { json: () => ({ structuredContent: { ok: true,
          secret: { id: secretId, storageMode: context.storageMode, hasValue: false, currentVersion: 0 } } }) };
      },
    });
    assert.equal(result.structuredContent.ok, true, JSON.stringify(result));
    assert.equal(result.structuredContent.secret.hasValue, false);
    assert.equal(requests.length, 2);
    assert.match(requests[0], /metadataOnly=true/u);
  }
});

test("encrypted append reseals optional fields and the original TOTP seed with one bound grant", async () => {
  const encryption = await encryptionFixture();
  const context = { ...contextFor(true), currentVersion: 1, updatedAt,
    fields: [...fields, { key: "otp", type: "totp", required: true, label: "TOTP" }] };
  const previous = { ...createInput().values, optional: canary, otp: "JBSWY3DPEHPK3PXP" };
  const prior = await buildKnownAgentSecretChatWrite({
    input: { ...editInput(), edit: undefined, values: previous, expectedCurrentVersion: 0 },
    context: { ...context, currentVersion: 0 }, companyEncryption: encryption,
  });
  const grantId = randomUUID();
  const input = editInput();
  input.edit.grantId = grantId;
  const payload = { grantId, runId, secretId, companyId, companyMemberId, storageMode: "company_e2ee",
    secretVersion: 1, fieldKeys: prior.localWrite.fieldKeys, fields: context.fields, executable: "fippo:secret-edit",
    deliveryMode: "file", values: prior.localWrite.values, encryptedPayload: prior.localWrite.encryptedPayloads[0] };
  let attempts = 0, write;
  const call = () => handleKnownAgentSecretChatSave("https://example.test", { companySlug, arguments: input }, {
    getToken: async () => "synthetic", checkCompatibility: async () => {}, getEncryptionContext: async () => encryption,
    sendRequest: async (_origin, _token, path, options) => {
      if (path.includes("chat-save-context")) return { json: () => context };
      assert.equal(options.headers["x-trelio-e2ee"], "trelio-e2ee-v1");
      if (path.endsWith("/consume")) {
        attempts++;
        assert.equal(path, "/api/agent-secrets/checkout-grants/" + grantId + "/consume");
        assert.deepEqual(JSON.parse(options.body), { runId, editSecretId: secretId });
        return { json: () => payload };
      }
      write = JSON.parse(options.body).arguments.localWrite;
      return { json: () => ({ structuredContent: { ok: true,
        secret: { id: secretId, storageMode: context.storageMode, hasValue: true, currentVersion: 2 } } }) };
    },
  });
  const result = await call();
  assert.equal(result.structuredContent.ok, true, JSON.stringify(result));
  assert.equal(attempts, 1);
  assert.equal(write.edit.grantId, undefined);
  assert.ok(!JSON.stringify([result, write]).includes(canary));
  const open = encryptedPayload => decryptCompanyPayload({ encryptedPayload,
    scopePrivateKey: encryption.scopePrivateEncryptionKey.privateKey,
    scopePrivateJwk: encryption.scopePrivateEncryptionKey.privateJwk });
  assert.equal((await open(write.encryptedPayloads[0])).values.field_label_0, input.edit.fields[0].label);
  assert.deepEqual({ ...(await open(write.encryptedPayloads[1])).values.values_json }, { ...previous, ...input.values });
  write = undefined;
  payload.secretId = randomUUID();
  assert.equal((await call()).isError, true);
  assert.equal(write, undefined);
  context.currentVersion = 2;
  assert.equal((await call()).structuredContent.code, "AGENT_SECRET_EDIT_CONFLICT");
  assert.equal(attempts, 2);
});

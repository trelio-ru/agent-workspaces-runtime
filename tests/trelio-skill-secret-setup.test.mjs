import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import { readSkillSecretSetupCommand, readSkillHumanInputSetupCommand, readSkillHumanInputSetupCommands, deliverSkillSetupEnvironment, } from "../host-runtime/scripts/trelio-skill-secret-setup.mjs";

const command = { id: "configure", arguments: ["configure"], bindingKey: "service_token",
  fieldKey: "value", environmentVariable: "TRELIO_TEST_SETUP_TOKEN" };
const packageWith = (commands, extra = {}) => ({ capabilities: ["secret-checkout"], files: [{
  path: "trelio-secret-setup.json", bytes: Buffer.from(JSON.stringify({ schemaVersion: 1, commands, ...extra })),
}] });

test("setup declaration permits only complete signed argument vectors", () => {
  assert.deepEqual(readSkillSecretSetupCommand(packageWith([command]), ["configure"]), command);
  assert.equal(readSkillSecretSetupCommand(packageWith([command]), ["configure", "--export"]), null);
  assert.equal(readSkillSecretSetupCommand(packageWith([command]), ["query"]), null);
  const authentication={...command,purpose:"authenticate"};
  assert.deepEqual(readSkillSecretSetupCommand(packageWith([authentication],{schemaVersion:2}),["configure"]),authentication);
  for(const invalid of [packageWith([authentication]),packageWith([command],{schemaVersion:2}),
    packageWith([{...authentication,purpose:"create_account"}],{schemaVersion:2})])
    assert.throws(()=>readSkillSecretSetupCommand(invalid,["configure"]));
  for (const descriptor of [
    packageWith([command, command]), packageWith([command], { wildcard: true }),
    packageWith([{ ...command, arguments: ["configure", "*"] }]),
    packageWith([{ ...command, environmentVariable: "NODE_OPTIONS" }]),
    packageWith([{ ...command, environmentVariable: "TRELIO_SKILL_CONNECTION_CONFIG_JSON" }]),
    packageWith([{ ...command, environmentVariable: "TRELIO_ORIGIN" }]),
    { ...packageWith([command]), capabilities: [] },
  ]) assert.throws(() => readSkillSecretSetupCommand(descriptor, ["configure"]));
});

test("human-input declaration is exact signed existing-account auth, never ordinary task or Secret authority", () => {
  const human = { id: "login", purpose: "authenticate_existing", arguments: ["login", "--qr"], maximumDurationMs: 300_000 };
  const descriptor = { schemaVersion: 2, commands: [], humanInputCommands: [human] };
  const fixture = (value, capabilities = ["local-session"]) => ({ capabilities, files: [{
    path: "trelio-secret-setup.json", bytes: Buffer.from(JSON.stringify(value)),
  }] });
  assert.deepEqual(readSkillHumanInputSetupCommand(fixture(descriptor), "login"), human);
  const all = readSkillHumanInputSetupCommands(fixture(descriptor));
  assert.deepEqual(all,[human]);all[0].arguments[0]="changed";
  assert.deepEqual(readSkillHumanInputSetupCommands(fixture(descriptor)),[human],"discovery cannot mutate the signed recipe");
  assert.equal(readSkillHumanInputSetupCommand(fixture(descriptor), "missing"), null);
  assert.equal(readSkillSecretSetupCommand(fixture(descriptor), human.arguments), null);
  const secret = { ...command, purpose: "authenticate" };
  assert.deepEqual(readSkillSecretSetupCommand(fixture({ ...descriptor, commands: [secret] }, ["local-session", "secret-checkout"]), secret.arguments), secret);
  for (const invalid of [
    fixture(descriptor, []), fixture({ ...descriptor, schemaVersion: 1 }), fixture({ ...descriptor, commands: [secret] }),
    fixture({ schemaVersion: 2, commands: [] }), fixture({ ...descriptor, humanInputCommands: [] }),
    fixture({ ...descriptor, humanInputCommands: [human, human] }),
    fixture({ ...descriptor, commands: [secret], humanInputCommands: [{ ...human, id: secret.id }] }, ["local-session", "secret-checkout"]),
    fixture({ ...descriptor, commands: [secret], humanInputCommands: [{ ...human, arguments: secret.arguments }] }, ["local-session", "secret-checkout"]),
    ...[{ purpose: "create_account" }, { value: "MODEL_VALUE" }, { environmentVariable: "NODE_OPTIONS" },
      { arguments: ["login", "*"] }, { maximumDurationMs: 59_999 }, { maximumDurationMs: 600_001 },
      { maximumDurationMs: 60_000.5 }].map(change => fixture({ ...descriptor, humanInputCommands: [{ ...human, ...change }] })),
  ]) assert.throws(() => readSkillHumanInputSetupCommand(invalid, "login"));
});

test("setup delivery rejects changed identity/config/env and never retries or leaks an error value", async () => {
  const inputs = { origin: "https://example.test", token: "fixture-token", command,
    companyId: "company", projectId: null, skillId: "synthetic-skill", releaseId: "release", runtimeSessionId: "session",
    resolution: { companyConnection: { id: "connection", configured: true, config: { baseUrl: "https://example.com/" } },
      localIdentity: { memberId: "member", connectionId: "connection" },
      artifact: { id: "artifact", packageSha256: "a".repeat(64) } } };
  let calls = 0;
  for (const override of [{}, { connectionId: "other" }, { memberId: "other" }, { configSha256: "0".repeat(64) },
    { environmentVariable: "TRELIO_ORIGIN" }, { packageSha256: "b".repeat(64) }]) {
    const request = async (_origin, _token, _path, options) => {
      calls += 1;
      const body = JSON.parse(options.body);
      assert.equal(body.secretId, undefined);
      assert.equal(body.runId, undefined);
      return { json: async () => ({ schemaVersion: 1, companyId: inputs.companyId, memberId: "member", releaseId: "release",
        artifactId: "artifact", packageSha256: "a".repeat(64), connectionId: "connection", configSha256: body.configSha256,
        commandId: command.id, environmentVariable: command.environmentVariable, value: "fixture-sensitive-value", ...override }) };
    };
    if (!Object.keys(override).length) {
      assert.deepEqual(await deliverSkillSetupEnvironment({ ...inputs, request }), { TRELIO_TEST_SETUP_TOKEN: "fixture-sensitive-value" });
    } else await assert.rejects(deliverSkillSetupEnvironment({ ...inputs, request }), (error) => {
      assert.ok(!error.message.includes("fixture-sensitive-value"));
      return true;
    });
  }
  assert.equal(calls, 6);
});

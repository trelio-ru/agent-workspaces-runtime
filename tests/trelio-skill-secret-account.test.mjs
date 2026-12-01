import assert from "node:assert/strict";
import test from "node:test";
import {
  assertSkillSecretAccountUse, decodeAgentSecretFileValue, readSkillSecretAccountProfile, readSkillSecretAccountValues, splitSkillSecretAccountArguments,
} from "../host-runtime/scripts/trelio-skill-secret-setup.mjs";

const secretId = "9ac6cad7-68a5-4dbf-8812-5d4ce4185fd4";
const companyId = "48a2c39f-b728-4d08-9c2a-0b75378dba8c";
const profile = { schemaVersion: 1, fields: ["username", "password"], commands: ["doctor", "search"] };
const parse = (value) => readSkillSecretAccountProfile([{
  path: "trelio-account-secret.json", bytes: Buffer.from(JSON.stringify(value)),
}]);

test("the signed descriptor opts in to a bounded account protocol", () => {
  assert.equal(readSkillSecretAccountProfile([]), null);
  assert.deepEqual(parse(profile), profile);
  assert.throws(() => parse({ ...profile, fields: ["password", "password"] }), { code: "SKILL_SECRET_ACCOUNT_PROFILE_INVALID" });
  assert.throws(() => parse({ ...profile, commands: ["search"] }), { code: "SKILL_SECRET_ACCOUNT_PROFILE_INVALID" });
});

test("portable account selection cannot inherit or override a local mailbox", () => {
  assert.equal(splitSkillSecretAccountArguments(["doctor", "--local-account", secretId]), null);
  assert.deepEqual(splitSkillSecretAccountArguments(["--agent-secret-account", secretId, "search", "--limit", "3"]), {
    secretId, command: "search", providerArguments: ["search", "--limit", "3"],
  });
  for (const args of [
    ["doctor", "--agent-secret-account", secretId],
    [`--agent-secret-account=${secretId}`, "doctor"],
    ["--agent-secret-account", secretId, "doctor", "--local-account", secretId],
    ["--agent-secret-account", secretId, "doctor", "--account=other"],
  ]) {
    assert.throws(() => splitSkillSecretAccountArguments(args), { code: "SKILL_SECRET_ACCOUNT_ARGUMENTS_INVALID" });
  }
});

test("the checkout and verified package must match the selected company, card, command and fields", () => {
  const selector = { secretId, command: "doctor" };
  const checkout = { companyId, secretId, fieldKeys: ["password", "username"], deliveryMode: "file" };
  const trust = { level: "platform_verified", artifactLevel: "platform_verified", requiresDeviceConsent: false };
  const input = { profile, selector, checkout, trust, companyId };
  assert.doesNotThrow(() => assertSkillSecretAccountUse(input));
  for (const change of [
    { checkout: null }, { checkout: { ...checkout, companyId: secretId } },
    { checkout: { ...checkout, secretId: companyId } }, { checkout: { ...checkout, fieldKeys: ["password"] } },
    { checkout: { ...checkout, deliveryMode: "env" } }, { selector: { ...selector, command: "configure" } },
    { trust: { ...trust, artifactLevel: "company_unverified" } },
  ]) {
    assert.throws(() => assertSkillSecretAccountUse({ ...input, ...change }), { code: "SKILL_SECRET_ACCOUNT_UNAVAILABLE" });
  }
});

test("the signed account uses the selected encrypted transport and opens only its current fields", async () => {
  const command = "doctor";
  const artifact = { id: "artifact-fixture", packageSha256: "f".repeat(64) };
  const memberId = "member-fixture";
  const releaseId = "release-fixture";
  const company = { id: companyId, slug: "fixture" };
  const trust = { level: "platform_verified", artifactLevel: "platform_verified", requiresDeviceConsent: false };
  const route = { company, encryptionState: "encrypted", requestOrigin: "https://encrypted.fixture.invalid" };
  const keyContext = { runtime: { state: "encrypted" } };
  const input = {
    profile: { ...profile, optionalFields: ["imap_host"] }, selector: { secretId, command },
    resolution: { trust, company, localIdentity: { memberId }, artifact },
    companyId, projectId: null, skillId: "fixture-mail", releaseId, runtimeSessionId: null,
  };
  const values = { username: "fixture@example.test", password: "synthetic", imap_host: "imap.example.test" };
  let fetches = 0;
  const deps = {
    routeCompany: async slug => { assert.equal(slug, company.slug); return route; },
    unlockCompany: async selected => { assert.equal(selected, route); return keyContext; },
    fetchCheckout: async (target, id, request) => {
      fetches++;
      assert.equal(target, route.requestOrigin);
      assert.equal(id, secretId);
      assert.equal(request.command, command);
      assert.ok(!Object.hasOwn(request, "fieldKeys"));
      return { schemaVersion: 1, companyId, companyMemberId: memberId, releaseId, artifactId: artifact.id,
        packageSha256: artifact.packageSha256, secretId, deliveryMode: "file", command,
        fieldKeys: Object.keys(values), storageMode: "company_e2ee" };
    },
    openValues: async (received, protection) => {
      assert.equal(received.storageMode, "company_e2ee");
      assert.equal(protection, keyContext);
      return values;
    },
  };
  assert.deepEqual(await readSkillSecretAccountValues(input, deps), values);
  await assert.rejects(readSkillSecretAccountValues(input, { ...deps, unlockCompany: async () => null }),
    { code: "SKILL_SECRET_ACCOUNT_KEY_REQUIRED" });
  assert.equal(fetches, 1, "A locked or missing key never requests the values");
  await assert.rejects(readSkillSecretAccountValues(input, {
    ...deps, fetchCheckout: async (...args) => ({ ...await deps.fetchCheckout(...args), storageMode: "trelio" }),
  }), { code: "SKILL_SECRET_ACCOUNT_UNAVAILABLE" });
  assert.equal(fetches, 2, "A mismatched response is never retried against the public origin");
});

test("signed file fields decode bytes and cannot fall back to textual account fields", () => {
  const descriptor = { path: "trelio-account-secret.json", bytes: Buffer.from(JSON.stringify(profile)) };
  const declared = (fields) => readSkillSecretAccountProfile([
    descriptor, { path: "trelio-account-secret-files.json", bytes: Buffer.from(JSON.stringify(fields)) },
  ]);
  assert.deepEqual(declared(["password"]), { ...profile, fileFields: ["password"] });
  assert.throws(() => declared(["undeclared"]), { code: "SKILL_SECRET_ACCOUNT_PROFILE_INVALID" });

  const content = Buffer.from([0x00, 0x80, 0xff]);
  const wire = JSON.stringify({name: "fixture.p12", base64: content.toString("base64")});
  assert.deepEqual(decodeAgentSecretFileValue(wire), {name: "fixture.p12", bytes: content});
  assert.throws(() => decodeAgentSecretFileValue(JSON.stringify({name: "../fixture.p12", base64: "AAAA"})));

  const selector = { secretId, command: "doctor" };
  const checkout = { companyId, secretId, fieldKeys: profile.fields, deliveryMode: "file" };
  const trust = { level: "platform_verified", artifactLevel: "platform_verified", requiresDeviceConsent: false };
  const input = { profile: declared(["password"]), selector, checkout, trust, companyId };
  assert.throws(() => assertSkillSecretAccountUse(input), { code: "SKILL_SECRET_ACCOUNT_UNAVAILABLE" });
  assert.doesNotThrow(() => assertSkillSecretAccountUse({ ...input, checkout: { ...checkout, fileKeys: ["password"] } }));
});

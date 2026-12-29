import crypto from "node:crypto";
import path from "node:path";
import { canonicalJson } from "./trelio-company-encryption.mjs";
import { sameLocalPath } from "./trelio-local-path.mjs";
import { splitAccountArguments } from "./trelio-skill-accounts.mjs";
import { SkillRunGuardError } from "./trelio-process-diagnostics.mjs";

export const SKILL_SECRET_SETUP_FILE = "trelio-secret-setup.json";
const invalid = () => new Error("Подписанная декларация настройки навыка недействительна.");
const exactKeys = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const nativeSourceCommands = new Set([
  'monitor', 'ack-reference', 'source-original', 'reply-reference', 'unsubscribe-reference',
]);
const visualAccountCommands = new Set(['disconnect', 'show-login', 'credentials-setup', 'credentials-forget']);

/** Both setup purposes read the SAME complete signed descriptor. A human-input
 * declaration contains no Secret binding/env or model slots and never weakens
 * the legacy v1 or value-bearing v2 command grammar. */
const readSkillSetupDescriptor = (parsedPackage) => {
  const file = parsedPackage.files.find((item) => item.path === SKILL_SECRET_SETUP_FILE);
  if (!file) return null;
  if (!Buffer.isBuffer(file.bytes) || file.bytes.length > 16 * 1024) throw invalid();
  let descriptor;
  try { descriptor = JSON.parse(file.bytes.toString("utf8")); } catch { throw invalid(); }
  if (!exactKeys(descriptor, ["schemaVersion", "commands", ...(Object.hasOwn(descriptor ?? {}, "humanInputCommands") ? ["humanInputCommands"] : [])])
    || ![1,2].includes(descriptor.schemaVersion) || !Array.isArray(descriptor.commands) || descriptor.commands.length > 8
    || descriptor.schemaVersion === 1 && (descriptor.humanInputCommands !== undefined || !descriptor.commands.length)
    || descriptor.humanInputCommands !== undefined && (!Array.isArray(descriptor.humanInputCommands)
      || !descriptor.humanInputCommands.length || descriptor.humanInputCommands.length > 8)
    || !descriptor.commands.length && !descriptor.humanInputCommands?.length
    || descriptor.commands.length && !parsedPackage.capabilities.includes("secret-checkout")
    || descriptor.humanInputCommands?.length && !parsedPackage.capabilities.includes("local-session")) throw invalid();
  const ids = new Set();
  const argumentSets = new Set();
  for (const command of descriptor.commands) {
    if (!exactKeys(command, ["id", "arguments", "bindingKey", "fieldKey", "environmentVariable",
      ...(descriptor.schemaVersion===2?["purpose"]:[])])
      || descriptor.schemaVersion===2 && command.purpose!=="authenticate"
      || typeof command.id !== "string" || !/^[a-z][a-z0-9-]{0,47}$/u.test(command.id)
      || !Array.isArray(command.arguments) || !command.arguments.length || command.arguments.length > 8
      || command.arguments.some((arg) => typeof arg !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/u.test(arg))
      || [command.bindingKey, command.fieldKey].some((key) => typeof key !== "string" || !/^[a-z][a-z0-9_]{0,63}$/u.test(key))
      || typeof command.environmentVariable !== "string" || !/^TRELIO_[A-Z0-9_]{1,100}$/u.test(command.environmentVariable)
      || command.environmentVariable.startsWith("TRELIO_SKILL_")
      || ["TRELIO_CONFIG_HOME", "TRELIO_CACHE_HOME", "TRELIO_ORIGIN"].includes(command.environmentVariable)
      || ids.has(command.id) || argumentSets.has(JSON.stringify(command.arguments))) throw invalid();
    ids.add(command.id);
    argumentSets.add(JSON.stringify(command.arguments));
  }
  for (const command of descriptor.humanInputCommands ?? []) {
    if (!exactKeys(command, ["id", "purpose", "arguments", ...(Object.hasOwn(command ?? {}, "maximumDurationMs") ? ["maximumDurationMs"] : [])])
      || command.purpose !== "authenticate_existing"
      || typeof command.id !== "string" || !/^[a-z][a-z0-9-]{0,47}$/u.test(command.id)
      || !Array.isArray(command.arguments) || !command.arguments.length || command.arguments.length > 8
      || command.arguments.some(arg => typeof arg !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/u.test(arg))
      || command.maximumDurationMs !== undefined && (!Number.isSafeInteger(command.maximumDurationMs)
        || command.maximumDurationMs < 60_000 || command.maximumDurationMs > 600_000)
      || ids.has(command.id) || argumentSets.has(JSON.stringify(command.arguments))) throw invalid();
    ids.add(command.id); argumentSets.add(JSON.stringify(command.arguments));
  }
  return descriptor;
};

/** Read only bytes whose package signature and per-file hashes were verified. */
export const readSkillSecretSetupCommands = parsedPackage =>
  structuredClone(readSkillSetupDescriptor(parsedPackage)?.commands.filter(command=>command.purpose==='authenticate')??[]);
export const readSkillSecretSetupCommand = (parsedPackage, runtimeArguments) =>
  readSkillSetupDescriptor(parsedPackage)?.commands.find(command => JSON.stringify(command.arguments) === JSON.stringify(runtimeArguments)) ?? null;

/** A native-owned ID selects exact signed argv; no caller argv, Secret field,
 * environment override or registration purpose is accepted by this reader. */
export const readSkillHumanInputSetupCommands = parsedPackage =>
  structuredClone(readSkillSetupDescriptor(parsedPackage)?.humanInputCommands ?? []);
export const readSkillHumanInputSetupCommand = (parsedPackage, commandId) =>
  readSkillHumanInputSetupCommands(parsedPackage).find(command => command.id === commandId) ?? null;

/**
 * A setup request cannot use an arbitrary secret id, executable, env name or
 * argument prefix. The server resolves them from its own signed package and
 * current connection. Never cache/print the response or retry a failed delivery.
 */
export const deliverSkillSetupEnvironment = async ({ request, origin, token, command, resolution,
  companyId, projectId, skillId, releaseId, runtimeSessionId }) => {
  const connection = resolution.companyConnection;
  const identity = resolution.localIdentity;
  if (!connection?.configured || !identity?.memberId || identity.connectionId !== connection.id) {
    throw new Error("Сначала настройте подключение навыка для компании.");
  }
  const configSha256 = crypto.createHash("sha256").update(canonicalJson(connection.config)).digest("hex");
  const expected = {
    schemaVersion: 1, companyId, memberId: identity.memberId, releaseId,
    artifactId: resolution.artifact.id, packageSha256: resolution.artifact.packageSha256,
    connectionId: connection.id, configSha256, commandId: command.id,
    environmentVariable: command.environmentVariable,
  };
  const response = await request(origin, token, "/api/agent-skills/runtime/setup-secret", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ companyId, projectId, skillId, expectedReleaseId: releaseId,
      artifactId: expected.artifactId, packageSha256: expected.packageSha256,
      connectionId: connection.id, configSha256, commandId: command.id, runtimeSessionId }),
  });
  const result = await response.json();
  if (!exactKeys(result, [...Object.keys(expected), "value"])
    || Object.entries(expected).some(([key, value]) => result[key] !== value)
    || typeof result.value !== "string" || !result.value.length
    || Buffer.byteLength(result.value, "utf8") > 64 * 1024 || result.value.includes("\0")) {
    // Never interpolate a malformed value-bearing response in an error.
    throw new Error("Fippo вернул несовпадающее разрешение настройки навыка.");
  }
  return { [command.environmentVariable]: result.value };
};

const FIELD_KEY = /^[a-z][a-z0-9_]{0,63}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const COMMAND = /^[a-z][a-z0-9-]{0,47}$/u;

const invalidAccount = code => code === undefined
  ? new SkillRunGuardError('SKILL_SECRET_ACCOUNT_UNAVAILABLE')
  : Object.assign(new Error(code), { code });

// A Secret account is a portable card, not an alias for a device-local entry.
// The signed provider controls which top-level commands and exact field set
// it can consume. A capability on its own does not authorize credential use.
export function readSkillSecretAccountProfile(files) {
  const file = files.find(item => item.path === 'trelio-account-secret.json');
  const extension = files.find(item => item.path === 'trelio-account-secret-files.json');
  if (!file && !extension) return null;
  const readJson = (source) => {
    try {
      if (!source || source.bytes.length > 4096) throw new Error();
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(source.bytes));
    } catch { throw invalidAccount('SKILL_SECRET_ACCOUNT_PROFILE_INVALID'); }
  };
  const profile = readJson(file);
  const unique = (list, pattern) => Array.isArray(list) && list.length > 0 && list.length <= 16
    && list.every(value => typeof value === 'string' && pattern.test(value))
    && new Set(list).size === list.length;
  const keys = profile && Object.keys(profile).sort().join(',');
  if (!['commands,fields,schemaVersion', 'commands,fields,optionalFields,schemaVersion'].includes(keys)
    || profile.schemaVersion !== 1 || !unique(profile.fields, FIELD_KEY)
    || (Object.hasOwn(profile, 'optionalFields') && (!unique(profile.optionalFields, FIELD_KEY)
      || profile.optionalFields.some(key => profile.fields.includes(key))
      || profile.fields.length + profile.optionalFields.length > 16))
    || !unique(profile.commands, COMMAND) || !profile.commands.includes('doctor')) {
    throw invalidAccount('SKILL_SECRET_ACCOUNT_PROFILE_INVALID');
  }
  if (!extension) return profile;
  const fileFields = readJson(extension);
  if (!unique(fileFields, FIELD_KEY) || fileFields.some(key => (
    !profile.fields.includes(key) && !profile.optionalFields?.includes(key)
  ))) throw invalidAccount('SKILL_SECRET_ACCOUNT_PROFILE_INVALID');
  return { ...profile, fileFields };
}

export function splitSkillSecretAccountArguments(args) {
  const markers = args.filter(value => /^--agent-secret-account(?:=|$)/u.test(value));
  if (!markers.length) return null;
  if (markers.length !== 1 || args[0] !== '--agent-secret-account' || !UUID.test(args[1] ?? '')
    || !COMMAND.test(args[2] ?? '')
    || args.slice(3).some(value => /^--(?:local-account|account)(?:=|$)/u.test(value))) {
    throw invalidAccount('SKILL_SECRET_ACCOUNT_ARGUMENTS_INVALID');
  }
  return { secretId: args[1], command: args[2], providerArguments: args.slice(2) };
}

export function assertSkillSecretAccountUse({ profile, selector, checkout, trust, companyId }) {
  // The host creates checkout through the protected signed account endpoint.
  // A normal skill invocation, an ambient env or a user-supplied UUID alone
  // cannot substitute for that receipt or widen it to another company/card.
  if (!profile || !selector || checkout?.secretId !== selector.secretId
    || checkout.companyId !== companyId || checkout.deliveryMode !== 'file'
    || trust?.level !== 'platform_verified' || trust.artifactLevel !== 'platform_verified'
    || trust.requiresDeviceConsent || !profile.commands.includes(selector.command)
    || !Array.isArray(checkout.fieldKeys) || new Set(checkout.fieldKeys).size !== checkout.fieldKeys.length
    || !profile.fields.every(key => checkout.fieldKeys.includes(key))
    || checkout.fieldKeys.some(key => !profile.fields.includes(key) && !profile.optionalFields?.includes(key))) {
    throw invalidAccount();
  }
  const fileKeys = checkout.fieldKeys.filter(key => profile.fileFields?.includes(key));
  const deliveredFileKeys = checkout.fileKeys ?? [];
  if (!Array.isArray(deliveredFileKeys) || deliveredFileKeys.length !== fileKeys.length
    || fileKeys.some(key => !deliveredFileKeys.includes(key))) throw invalidAccount();
}

// Parse the value only inside the protected host. Names are metadata for the
// consumer: they are never used as paths in the temporary delivery directory.
export function decodeAgentSecretFileValue(value) {
  try {
    if (typeof value !== 'string' || value.length > 702_000) throw new Error();
    const { name, base64, ...extra } = JSON.parse(value);
    if (Object.keys(extra).length || typeof name !== 'string' || !name || name.length > 255
      || /[\\/\u0000-\u001f\u007f]/u.test(name) || name === '.' || name === '..'
      || typeof base64 !== 'string' || !base64.length) throw new Error();
    const bytes = Buffer.from(base64, 'base64');
    if (!bytes.length || bytes.length > 512 * 1024 || bytes.toString('base64') !== base64) throw new Error();
    return { name, bytes };
  } catch {
    // Don't retain the source value as the cause or include it in diagnostics.
    throw invalidAccount('AGENT_SECRET_FILE_INVALID');
  }
}

export async function readSkillSecretAccountValues({
  profile, selector, resolution, companyId, projectId, skillId, releaseId, runtimeSessionId,
}, { routeCompany, unlockCompany, fetchCheckout, openValues }) {
  const { trust, company, localIdentity, artifact } = resolution;
  if (!profile?.commands.includes(selector.command) || trust.level !== "platform_verified"
    || trust.artifactLevel !== "platform_verified" || trust.requiresDeviceConsent) throw invalidAccount();
  if (company?.id !== companyId || typeof company.slug !== "string") throw invalidAccount();

  // Resolve the live target before asking for the credential. An encrypted
  // card can only cross its selected transport as ciphertext, with a locally
  // available recipient key, never via a retry on the unencrypted origin.
  const routing = await routeCompany(company.slug);
  if (routing.company.id !== companyId || !["plain", "encrypted"].includes(routing.encryptionState)) throw invalidAccount();
  const protection = routing.encryptionState === "encrypted" ? await unlockCompany(routing) : null;
  if (routing.encryptionState === "encrypted" && !protection) throw invalidAccount("SKILL_SECRET_ACCOUNT_KEY_REQUIRED");

  const checkout = await fetchCheckout(routing.requestOrigin, selector.secretId, {
    companyId, projectId, skillId, expectedReleaseId: releaseId,
    artifactId: artifact.id, packageSha256: artifact.packageSha256,
    runtimeSessionId, command: selector.command,
  });
  if (checkout.schemaVersion !== 1 || checkout.companyMemberId !== localIdentity.memberId
    || checkout.releaseId !== releaseId || checkout.artifactId !== artifact.id
    || checkout.packageSha256 !== artifact.packageSha256 || checkout.command !== selector.command
    || checkout.storageMode !== (protection ? "company_e2ee" : "trelio")) throw invalidAccount();
  assertSkillSecretAccountUse({ profile, selector, checkout, trust, companyId });

  const fileKeys = checkout.fileKeys ?? [];
  const values = await openValues(checkout, protection);
  const keys = Object.keys(values);
  if (keys.length !== checkout.fieldKeys.length || keys.some(key => !checkout.fieldKeys.includes(key))
    || Object.entries(values).some(([key, value]) => typeof value !== "string" || !value.trim()
      || (!fileKeys.includes(key) && (Buffer.byteLength(value, "utf8") > 4096 || value.includes("\0"))))) throw invalidAccount();
  return values;
}

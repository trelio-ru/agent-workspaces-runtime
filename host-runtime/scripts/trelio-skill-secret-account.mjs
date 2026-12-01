const FIELD_KEY = /^[a-z][a-z0-9_]{0,63}$/u;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const COMMAND = /^[a-z][a-z0-9-]{0,47}$/u;

const invalid = (code = 'SKILL_SECRET_ACCOUNT_UNAVAILABLE') =>
  Object.assign(new Error(code), { code });

// A Secret account is a portable card, not an alias for a device-local entry.
// The signed provider controls which top-level commands and exact field set
// it can consume. A capability on its own does not authorize credential use.
export function readSkillSecretAccountProfile(files) {
  const file = files.find(item => item.path === 'trelio-account-secret.json');
  if (!file) return null;
  if (file.bytes.length > 4096) throw invalid('SKILL_SECRET_ACCOUNT_PROFILE_INVALID');
  let profile;
  try { profile = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)); }
  catch { throw invalid('SKILL_SECRET_ACCOUNT_PROFILE_INVALID'); }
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
    throw invalid('SKILL_SECRET_ACCOUNT_PROFILE_INVALID');
  }
  return profile;
}

export function splitSkillSecretAccountArguments(args) {
  const markers = args.filter(value => /^--agent-secret-account(?:=|$)/u.test(value));
  if (!markers.length) return null;
  if (markers.length !== 1 || args[0] !== '--agent-secret-account' || !UUID.test(args[1] ?? '')
    || !COMMAND.test(args[2] ?? '')
    || args.slice(3).some(value => /^--(?:local-account|account)(?:=|$)/u.test(value))) {
    throw invalid('SKILL_SECRET_ACCOUNT_ARGUMENTS_INVALID');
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
    throw invalid();
  }
}

export async function readSkillSecretAccountValues({
  profile, selector, resolution, companyId, projectId, skillId, releaseId, runtimeSessionId,
}, { routeCompany, unlockCompany, fetchCheckout, openValues }) {
  const { trust, company, localIdentity, artifact } = resolution;
  if (!profile?.commands.includes(selector.command) || trust.level !== "platform_verified"
    || trust.artifactLevel !== "platform_verified" || trust.requiresDeviceConsent) throw invalid();
  if (company?.id !== companyId || typeof company.slug !== "string") throw invalid();

  // Resolve the live target before asking for the credential. An encrypted
  // card can only cross its selected transport as ciphertext, with a locally
  // available recipient key, never via a retry on the unencrypted origin.
  const routing = await routeCompany(company.slug);
  if (routing.company.id !== companyId || !["plain", "encrypted"].includes(routing.encryptionState)) throw invalid();
  const protection = routing.encryptionState === "encrypted" ? await unlockCompany(routing) : null;
  if (routing.encryptionState === "encrypted" && !protection) throw invalid("SKILL_SECRET_ACCOUNT_KEY_REQUIRED");

  const checkout = await fetchCheckout(routing.requestOrigin, selector.secretId, {
    companyId, projectId, skillId, expectedReleaseId: releaseId,
    artifactId: artifact.id, packageSha256: artifact.packageSha256,
    runtimeSessionId, command: selector.command,
  });
  if (checkout.schemaVersion !== 1 || checkout.companyMemberId !== localIdentity.memberId
    || checkout.releaseId !== releaseId || checkout.artifactId !== artifact.id
    || checkout.packageSha256 !== artifact.packageSha256 || checkout.command !== selector.command
    || checkout.storageMode !== (protection ? "company_e2ee" : "trelio")) throw invalid();
  assertSkillSecretAccountUse({ profile, selector, checkout, trust, companyId });

  const values = await openValues(checkout, protection);
  const keys = Object.keys(values);
  if (keys.length !== checkout.fieldKeys.length || keys.some(key => !checkout.fieldKeys.includes(key))
    || Object.values(values).some(value => typeof value !== "string" || !value.trim()
      || Buffer.byteLength(value, "utf8") > 4096 || value.includes("\0"))) throw invalid();
  return values;
}

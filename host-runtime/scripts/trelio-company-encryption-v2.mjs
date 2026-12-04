import { Aes256Gcm, CipherSuite, HkdfSha256 } from "@hpke/core";
import { MlKem768 } from "@hpke/ml-kem";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const COMPANY_ENCRYPTION_PQ_SUITE = "trelio-e2ee-v2";

const kem = new MlKem768();
export const companyEncryptionPqHpke = new CipherSuite({
  kem,
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm(),
});

const signingAlgorithm = "ML-DSA-65";
const signingContext = new TextEncoder().encode(COMPANY_ENCRYPTION_PQ_SUITE);

const encodeKeyBytes = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");

const decodeKeyBytes = (encoded, size) => {
  // Check size before decoding network input. Each parameter set has exactly one
  // canonical unpadded representation and neither key type accepts the other.
  if (typeof encoded !== "string"
    || encoded.length !== Math.ceil(size * 4 / 3)
    || !/^[A-Za-z0-9_-]+$/u.test(encoded)) {
    throw new TypeError("Invalid post-quantum key encoding.");
  }

  const bytes = Uint8Array.from(
    atob(encoded.replaceAll("-", "+").replaceAll("_", "/")),
    (character) => character.charCodeAt(0),
  );
  if (bytes.length !== size || encodeKeyBytes(bytes) !== encoded) {
    throw new TypeError("Invalid post-quantum key encoding.");
  }
  return bytes;
};

const keyParameters = {
  encryption: { algorithm: kem.name, publicSize: kem.publicKeySize, privateSize: kem.privateKeySize },
  signing: { algorithm: signingAlgorithm, publicSize: ml_dsa65.lengths.publicKey, privateSize: ml_dsa65.lengths.seed },
};

export const normalizeCompanyPqPublicKey = (key, purpose) => {
  const { algorithm, publicSize } = keyParameters[purpose];
  if (key?.kty !== "AKP" || key.alg !== algorithm || "priv" in key || "d" in key) {
    throw new TypeError("Expected a public post-quantum key for the specified purpose.");
  }
  decodeKeyBytes(key.pub, publicSize);
  return { kty: "AKP", alg: algorithm, pub: key.pub };
};

const packPublicKey = (algorithm, bytes) =>
  ({ kty: "AKP", alg: algorithm, pub: encodeKeyBytes(bytes) });

const privateKeyBytes = (key, purpose) => {
  const { priv, ...publicKey } = key ?? {};
  normalizeCompanyPqPublicKey(publicKey, purpose);
  return decodeKeyBytes(priv, keyParameters[purpose].privateSize);
};

export const generateCompanyPqEncryptionKeys = async () => {
  const { publicKey, privateKey } = await kem.generateKeyPair();
  const publicJwk = packPublicKey(kem.name, new Uint8Array(await kem.serializePublicKey(publicKey)));
  const seed = await kem.serializePrivateKey(privateKey);
  return { publicJwk, privateJwk: { ...publicJwk, priv: encodeKeyBytes(new Uint8Array(seed)) }, privateKey };
};

export const importCompanyPqEncryptionKey = async (key, isPublic) => {
  if (isPublic) {
    const { pub } = normalizeCompanyPqPublicKey(key, "encryption");
    return kem.deserializePublicKey(decodeKeyBytes(pub, kem.publicKeySize));
  }
  const seed = privateKeyBytes(key, "encryption");
  try {
    // The pinned KEM library takes its own copy when deriving from a view.
    const pair = await kem.deriveKeyPair(seed);
    const publicBytes = new Uint8Array(await kem.serializePublicKey(pair.publicKey));
    if (encodeKeyBytes(publicBytes) !== key.pub) {
      new Uint8Array(await kem.serializePrivateKey(pair.privateKey)).fill(0);
      throw new TypeError("Post-quantum encryption key pair does not match.");
    }
    return pair.privateKey;
  } finally {
    seed.fill(0);
  }
};

export const generateCompanyPqSigningKeys = () => {
  // The serialized private key stores the FIPS 204 seed. Only the local session
  // holds the expanded key used by the signing implementation.
  const seed = crypto.getRandomValues(new Uint8Array(ml_dsa65.lengths.seed));
  try {
    const { publicKey, secretKey } = ml_dsa65.keygen(seed);
    const publicJwk = packPublicKey(signingAlgorithm, publicKey);
    return { publicJwk, privateJwk: { ...publicJwk, priv: encodeKeyBytes(seed) }, privateKey: secretKey };
  } finally {
    seed.fill(0);
  }
};

export const importCompanyPqSigningKey = (key) => {
  const seed = privateKeyBytes(key, "signing");
  try {
    const { publicKey, secretKey } = ml_dsa65.keygen(seed);
    if (encodeKeyBytes(publicKey) !== key.pub) {
      secretKey.fill(0);
      throw new TypeError("Post-quantum signing key pair does not match.");
    }
    return secretKey;
  } finally {
    seed.fill(0);
  }
};

// FIPS 204 fixes the ML-DSA-65 signature size, regardless of record length.
export const COMPANY_PQ_SIGNATURE_BYTES = 3309;

export const signCompanyPqRecord = (recordBytes, privateKey) =>
  ml_dsa65.sign(recordBytes, privateKey, { context: signingContext });

export const verifyCompanyPqRecord = (recordBytes, signature, publicKey) => {
  const { pub } = normalizeCompanyPqPublicKey(publicKey, "signing");
  return ml_dsa65.verify(signature, recordBytes, decodeKeyBytes(pub, ml_dsa65.lengths.publicKey), {
    context: signingContext,
  });
};

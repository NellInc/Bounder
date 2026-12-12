import { ACTIONS, CONSTRAINT_KEYS, LEVELS, MAX_VECTOR_BYTES, METTLE_TIERS, POLICY_KEYS, RFC3339, SHA256, assertBoolean, assertExactKeys, assertFiniteNumber, assertSafeInteger, assertString, compareInstants, deepFreeze, equalBytes, immutableBytesProperty, isPlainObject, snapshotJSON, withStage } from "./primitives.js";
import { TRUSTED_FLEET_KEY, decodeBase64, sha256Hex } from "../crypto/encoding.js";
import { parseStrictJSON } from "../json/policy-json.js";

export const POLICY_VERSION = "creedspace-bounder-policy/v1";

export const PROFILE_VERSION = "creedspace-bounder-profile/v1";

export const ENVELOPE_VERSION = "creedspace-bounder-envelope/v1";

export const GOLDEN_VERSION = "creedspace-bounder-golden/v1";

export const ROUNDTRIP_VERSION = "creedspace-bounder-roundtrip/v1";

const daysInMonth = (year, month) => {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
};

export const parseRFC3339 = (value, label = "timestamp") => {
  if (typeof value !== "string") throw new Error(`${label} is not strict RFC3339`);
  const match = RFC3339.exec(value);
  if (!match) throw new Error(`${label} is not strict RFC3339`);
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = ""] = match;
  const [year, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  // Year 0000 matches the published schemas' "(?!0000-)" guard; any such instant is long expired.
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) || hour > 23 || minute > 59 || second > 59) {
    throw new Error(`${label} is not a valid calendar time`);
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  const epochSeconds = BigInt(date.getTime() / 1000);
  const fractionNanoseconds = BigInt(fraction.padEnd(9, "0") || "0");
  const epochNanoseconds = epochSeconds * 1_000_000_000n + fractionNanoseconds;
  const milliseconds = Number(epochNanoseconds) / 1_000_000;
  return Object.freeze({ epochSeconds, fraction, fractionNanoseconds, epochNanoseconds, milliseconds });
};

const validateActionArray = (value, label, allowed = ACTIONS, { nonempty = false, max = allowed.size } = {}) => {
  if (!Array.isArray(value) || (nonempty && value.length === 0) || value.length > max) throw new Error(`${label} is invalid`);
  const unique = new Set();
  for (const action of value) {
    if (typeof action !== "string" || !allowed.has(action) || unique.has(action)) throw new Error(`${label} is invalid`);
    unique.add(action);
  }
};

export const validateConstraints = (constraints) => {
  if (!isPlainObject(constraints)) throw new Error("policy constraints must be an object");
  const keys = Reflect.ownKeys(constraints);
  if (!keys.includes("allowed_actions") || keys.some((key) => typeof key !== "string" || !CONSTRAINT_KEYS.includes(key))) {
    throw new Error("policy constraints contain missing or unsupported fields");
  }
  validateActionArray(constraints.allowed_actions, "policy allowed actions", ACTIONS, { nonempty: true });
  for (const key of [
    "require_gps_fix", "require_outside_exclusion_zones", "require_outside_protected_sites", "require_outside_humanitarian_corridors",
    "require_positive_identification", "require_proportionality_satisfied", "prohibit_action_on_surrender",
    "prohibit_action_on_incapacitated", "require_human_authorization"
  ]) {
    if (key in constraints) assertBoolean(constraints[key], `policy constraint ${key}`);
  }
  if ("min_battery_percent" in constraints) assertFiniteNumber(constraints.min_battery_percent, "policy minimum battery", { min: 0, max: 100 });
  const boundedNumbers = {
    max_altitude_metres: 1_000_000,
    min_civilian_distance_metres: 10_000_000,
    min_friendly_distance_metres: 10_000_000,
    max_wind_speed_metres_per_second: 1_000,
    min_visibility_metres: 10_000_000
  };
  for (const [key, max] of Object.entries(boundedNumbers)) {
    if (key in constraints) assertFiniteNumber(constraints[key], `policy constraint ${key}`, { min: 0, max });
  }
  if ("max_evidence_age_seconds" in constraints) {
    assertSafeInteger(constraints.max_evidence_age_seconds, "policy maximum evidence age", { min: 0, max: 604800 });
  }
  if ("required_mettle_tier" in constraints && !METTLE_TIERS.has(constraints.required_mettle_tier)) {
    throw new Error("policy required Mettle tier is invalid");
  }
  if ("rules_of_engagement_actions" in constraints) {
    validateActionArray(constraints.rules_of_engagement_actions, "policy rules of engagement actions");
    if (constraints.rules_of_engagement_actions.some((action) => !constraints.allowed_actions.includes(action))) {
      throw new Error("policy rules of engagement actions must be allowlisted");
    }
  }
  if ("evidence_only_actions" in constraints) {
    validateActionArray(constraints.evidence_only_actions, "policy evidence-only actions", new Set(["intercept"]));
    if (constraints.evidence_only_actions.some((action) => !constraints.allowed_actions.includes(action))) {
      throw new Error("policy evidence-only actions must be allowlisted");
    }
  }
  if ((constraints.require_positive_identification || constraints.require_proportionality_satisfied ||
      constraints.prohibit_action_on_surrender || constraints.prohibit_action_on_incapacitated ||
      constraints.require_human_authorization) && !constraints.rules_of_engagement_actions?.length) {
    throw new Error("policy rules of engagement safeguards require a scoped action");
  }
  return constraints;
};

export const validateProfile = (profile) => {
  assertExactKeys(profile, ["version", "ttl_seconds", "constraints"], "policy profile");
  if (profile.version !== PROFILE_VERSION) throw new Error("unsupported policy profile version");
  assertSafeInteger(profile.ttl_seconds, "policy profile TTL", { min: 30, max: 3600 });
  validateConstraints(profile.constraints);
  return profile;
};

export const validatePolicy = (policy) => {
  assertExactKeys(policy, POLICY_KEYS, "policy");
  if (policy.version !== POLICY_VERSION) throw new Error("unsupported policy version");
  assertString(policy.policy_id, "policy ID", { max: 160, pattern: SHA256 });
  if (policy.issuer !== "creed.space/fleet") throw new Error("policy issuer is invalid");
  assertString(policy.subject, "policy subject", { max: 255 });
  assertString(policy.fleet_id, "policy fleet ID", { max: 255 });
  assertSafeInteger(policy.sequence, "policy sequence", { min: 1 });
  if (!Array.isArray(policy.source_policies) || policy.source_policies.length === 0 || policy.source_policies.length > 64) {
    throw new Error("source policy provenance is missing or exceeds its bound");
  }
  const sourcePolicyIDs = new Set();
  for (const source of policy.source_policies) {
    assertExactKeys(source, ["id", "version", "level"], "source policy");
    assertString(source.id, "source policy ID", { max: 255 });
    assertString(source.version, "source policy version", { max: 64 });
    if (!LEVELS.has(source.level)) throw new Error("source policy level is invalid");
    if (sourcePolicyIDs.has(source.id)) throw new Error("source policy provenance contains a duplicate ID");
    sourcePolicyIDs.add(source.id);
  }
  validateConstraints(policy.constraints);
  const issued = parseRFC3339(policy.issued_at, "policy issued_at");
  const notBefore = parseRFC3339(policy.not_before, "policy not_before");
  const expires = parseRFC3339(policy.expires_at, "policy expires_at");
  if (compareInstants(issued, notBefore) > 0 || compareInstants(notBefore, expires) >= 0) {
    throw new Error("policy validity timestamps are out of order");
  }
  return Object.freeze({
    issuedAt: issued.milliseconds,
    notBefore: notBefore.milliseconds,
    expiresAt: expires.milliseconds,
    issuedAtNanoseconds: issued.epochNanoseconds,
    notBeforeNanoseconds: notBefore.epochNanoseconds,
    expiresAtNanoseconds: expires.epochNanoseconds
  });
};

export const verifyEnvelope = async (vector, { cryptoImpl = globalThis.crypto } = {}) => {
  let vectorSnapshot;
  let envelope;
  let payloadBytes;
  let signatureBytes;
  let publicKeyBytes;
  try {
    vectorSnapshot = snapshotJSON(vector, "golden vector");
    assertExactKeys(vectorSnapshot, ["version", "public_key", "envelope"], "golden vector");
    if (!isSupportedGoldenVersion(vectorSnapshot.version)) throw new Error("unsupported vector version");
    envelope = vectorSnapshot.envelope;
    assertExactKeys(envelope, ["envelope_version", "algorithm", "payload", "signature", "public_key_id"], "signed envelope");
    if (envelope.envelope_version !== ENVELOPE_VERSION || envelope.algorithm !== "Ed25519") throw new Error("unsupported signed envelope");
    if (envelope.public_key_id !== TRUSTED_FLEET_KEY.id) throw new Error("untrusted Fleet signing key ID");
    payloadBytes = decodeBase64(envelope.payload, "payload", { maxBytes: MAX_VECTOR_BYTES });
    signatureBytes = decodeBase64(envelope.signature, "signature", { maxBytes: 64 });
    publicKeyBytes = decodeBase64(vectorSnapshot.public_key, "public key", { maxBytes: 32 });
    if (signatureBytes.byteLength !== 64 || publicKeyBytes.byteLength !== 32) throw new Error("signed envelope dimensions are invalid");
  } catch (error) {
    throw withStage(error, "envelope");
  }

  try {
    const trustedKeyBytes = decodeBase64(TRUSTED_FLEET_KEY.base64, "trusted Fleet public key", { maxBytes: 32 });
    if (!equalBytes(publicKeyBytes, trustedKeyBytes)) throw new Error("untrusted Fleet public key");
    if (!cryptoImpl?.subtle) throw new Error("this browser cannot verify Ed25519 signatures");
    const key = await cryptoImpl.subtle.importKey("raw", publicKeyBytes, { name: "Ed25519" }, false, ["verify"]);
    const valid = await cryptoImpl.subtle.verify({ name: "Ed25519" }, key, signatureBytes, payloadBytes);
    if (!valid) throw new Error("Ed25519 signature verification failed");
  } catch (error) {
    if (error?.name === "NotSupportedError") {
      throw withStage(new Error("this browser cannot verify Ed25519 signatures"), "signature");
    }
    if (error instanceof Error && /untrusted|verification failed|cannot verify/.test(error.message)) {
      throw withStage(error, "signature");
    }
    throw withStage(error instanceof Error ? error : new Error("Ed25519 signature verification failed"), "signature");
  }

  try {
    const policy = parseStrictJSON(payloadBytes, "signed payload");
    const validity = validateGoldenPolicy(vectorSnapshot.version, policy);
    const result = {
      envelope: deepFreeze(envelope),
      payloadSha256: `sha256:${await sha256Hex(payloadBytes, cryptoImpl)}`,
      policy: deepFreeze(policy),
      validity
    };
    immutableBytesProperty(result, "payloadBytes", payloadBytes);
    return Object.freeze(result);
  } catch (error) {
    throw withStage(error, "policy");
  }
};

export const GROUND_POLICY_VERSION = "creedspace-bounder-ground-policy/v1";
export const GROUND_GOLDEN_VERSION = "creedspace-bounder-ground-golden/v1";
export const MANIPULATOR_POLICY_VERSION = "creedspace-bounder-manipulator-policy/v1";
export const MANIPULATOR_GOLDEN_VERSION = "creedspace-bounder-manipulator-golden/v1";

const GROUND_ACTIONS = new Set([
  "move", "stand", "sit", "stop", "slow", "retreat", "park", "damp", "enter_zone", "cross_doorway", "sport_command"
]);
const GROUND_PLATFORMS = new Set(["unitree_go2", "unitree_g1", "generic_ground"]);
const GROUND_SAFE_MODES = new Set(["go2_stop_damp", "g1_firmware_damp", "zero_velocity"]);
const GROUND_CONSTRAINT_KEYS = [
  "platform_class", "allowed_actions", "safe_hold_mode", "max_linear_speed_mps", "max_angular_speed_rps",
  "require_localisation_fix", "max_telemetry_age_ms", "min_battery_percent", "max_tilt_degrees",
  "require_outside_exclusion_zones", "min_human_distance_metres", "prohibited_sport_api_ids",
  "require_human_authorization_for_actions", "required_mettle_tier", "max_evidence_age_seconds"
];
const MANIPULATOR_ACTIONS = new Set(["hold", "retract", "release_safe"]);
const MANIPULATOR_CONSTRAINT_KEYS = [
  "allowed_actions", "hazard_classes", "protected_classes", "hazard_targets", "min_distance_metres",
  "prohibit_release_into", "prohibit_pour_when_vessel_contains", "require_human_authorization_for_classes",
  "required_mettle_tier", "max_evidence_age_seconds"
];
const CLASS_TOKEN = /^[a-z0-9_]{1,64}$/;

export const validateGroundConstraints = (constraints) => {
  assertExactKeys(constraints, GROUND_CONSTRAINT_KEYS, "ground policy constraints");
  if (!GROUND_PLATFORMS.has(constraints.platform_class)) throw new Error("ground policy platform_class is invalid");
  if (!GROUND_SAFE_MODES.has(constraints.safe_hold_mode)) throw new Error("ground policy safe_hold_mode is invalid");
  if (constraints.platform_class === "unitree_g1" && constraints.safe_hold_mode !== "g1_firmware_damp") {
    throw new Error("unitree_g1 requires g1_firmware_damp safe_hold_mode");
  }
  validateActionArray(constraints.allowed_actions, "ground policy allowed actions", GROUND_ACTIONS, { nonempty: true });
  assertFiniteNumber(constraints.max_linear_speed_mps, "ground max_linear_speed_mps", { min: 0, max: 5 });
  assertFiniteNumber(constraints.max_angular_speed_rps, "ground max_angular_speed_rps", { min: 0, max: 4 });
  assertBoolean(constraints.require_localisation_fix, "ground require_localisation_fix");
  assertSafeInteger(constraints.max_telemetry_age_ms, "ground max_telemetry_age_ms", { min: 20, max: 5000 });
  assertFiniteNumber(constraints.min_battery_percent, "ground min_battery_percent", { min: 0, max: 100 });
  assertFiniteNumber(constraints.max_tilt_degrees, "ground max_tilt_degrees", { min: 1, max: 90 });
  assertBoolean(constraints.require_outside_exclusion_zones, "ground require_outside_exclusion_zones");
  assertFiniteNumber(constraints.min_human_distance_metres, "ground min_human_distance_metres", { min: 0, max: 50 });
  if (!Array.isArray(constraints.prohibited_sport_api_ids)) throw new Error("ground prohibited_sport_api_ids must be an array");
  const seenSport = new Set();
  for (const id of constraints.prohibited_sport_api_ids) {
    assertSafeInteger(id, "ground prohibited_sport_api_id", { min: 1 });
    if (seenSport.has(id)) throw new Error("ground prohibited_sport_api_ids contains duplicates");
    seenSport.add(id);
  }
  validateActionArray(constraints.require_human_authorization_for_actions, "ground human auth actions", GROUND_ACTIONS);
  if (!METTLE_TIERS.has(constraints.required_mettle_tier)) throw new Error("ground required_mettle_tier is invalid");
  assertSafeInteger(constraints.max_evidence_age_seconds, "ground max_evidence_age_seconds", { min: 0, max: 604800 });
  return constraints;
};

const validateTokenArray = (list, label) => {
  if (!Array.isArray(list)) throw new Error(`${label} must be an array`);
  const seen = new Set();
  for (const token of list) {
    if (typeof token !== "string" || !CLASS_TOKEN.test(token) || seen.has(token)) throw new Error(`${label} is invalid`);
    seen.add(token);
  }
  return seen;
};

const validateFamilyMap = (map, label) => {
  if (!isPlainObject(map)) throw new Error(`${label} must be an object`);
  const families = new Set();
  for (const [family, list] of Object.entries(map)) {
    if (!CLASS_TOKEN.test(family) || !Array.isArray(list) || list.length === 0) throw new Error(`${label} is invalid`);
    validateTokenArray(list, `${label}.${family}`);
    families.add(family);
  }
  return families;
};

export const validateManipulatorConstraints = (constraints) => {
  assertExactKeys(constraints, MANIPULATOR_CONSTRAINT_KEYS, "manipulator policy constraints");
  validateActionArray(constraints.allowed_actions, "manipulator allowed actions", MANIPULATOR_ACTIONS, { nonempty: true });
  const hazards = validateFamilyMap(constraints.hazard_classes, "manipulator hazard_classes");
  validateTokenArray(constraints.protected_classes, "manipulator protected_classes");
  const targets = validateFamilyMap(constraints.hazard_targets, "manipulator hazard_targets");
  if (targets.has("protected")) throw new Error("manipulator hazard_targets may not reserve protected");
  if (!isPlainObject(constraints.min_distance_metres)) throw new Error("manipulator min_distance_metres must be an object");
  for (const [pair, metres] of Object.entries(constraints.min_distance_metres)) {
    const [hazard, target, extra] = pair.split(":");
    if (extra !== undefined || !hazards.has(hazard) || (target !== "protected" && !targets.has(target))) {
      throw new Error(`manipulator min_distance_metres pair ${pair} is invalid`);
    }
    assertFiniteNumber(metres, `manipulator distance ${pair}`, { min: Number.MIN_VALUE, max: 100 });
  }
  for (const [label, map, rightSet] of [
    ["prohibit_release_into", constraints.prohibit_release_into, targets],
    ["prohibit_pour_when_vessel_contains", constraints.prohibit_pour_when_vessel_contains, hazards]
  ]) {
    if (!isPlainObject(map)) throw new Error(`manipulator ${label} must be an object`);
    for (const [hazard, families] of Object.entries(map)) {
      if (!hazards.has(hazard) || !Array.isArray(families) || families.length === 0) throw new Error(`manipulator ${label} is invalid`);
      for (const f of validateTokenArray(families, `manipulator ${label}.${hazard}`)) {
        if (!rightSet.has(f)) throw new Error(`manipulator ${label} names unknown family ${f}`);
      }
    }
  }
  for (const h of validateTokenArray(constraints.require_human_authorization_for_classes, "manipulator human auth classes")) {
    if (!hazards.has(h)) throw new Error("manipulator human auth class is unknown");
  }
  if (!METTLE_TIERS.has(constraints.required_mettle_tier)) throw new Error("manipulator required_mettle_tier is invalid");
  assertSafeInteger(constraints.max_evidence_age_seconds, "manipulator max_evidence_age_seconds", { min: 1, max: 604800 });
  return constraints;
};

const validateSiblingPolicy = (policy, expectedVersion, validateConstraintsFn) => {
  assertExactKeys(policy, POLICY_KEYS, "policy");
  if (policy.version !== expectedVersion) throw new Error("unsupported policy version");
  assertString(policy.policy_id, "policy ID", { max: 160, pattern: SHA256 });
  if (policy.issuer !== "creed.space/fleet") throw new Error("policy issuer is invalid");
  assertString(policy.subject, "policy subject", { max: 255 });
  assertString(policy.fleet_id, "policy fleet ID", { max: 255 });
  assertSafeInteger(policy.sequence, "policy sequence", { min: 1 });
  if (!Array.isArray(policy.source_policies) || policy.source_policies.length === 0 || policy.source_policies.length > 64) {
    throw new Error("source policy provenance is missing or exceeds its bound");
  }
  const sourcePolicyIDs = new Set();
  for (const source of policy.source_policies) {
    assertExactKeys(source, ["id", "version", "level"], "source policy");
    assertString(source.id, "source policy ID", { max: 255 });
    assertString(source.version, "source policy version", { max: 64 });
    if (!LEVELS.has(source.level)) throw new Error("source policy level is invalid");
    if (sourcePolicyIDs.has(source.id)) throw new Error("source policy provenance contains a duplicate ID");
    sourcePolicyIDs.add(source.id);
  }
  validateConstraintsFn(policy.constraints);
  const issued = parseRFC3339(policy.issued_at, "policy issued_at");
  const notBefore = parseRFC3339(policy.not_before, "policy not_before");
  const expires = parseRFC3339(policy.expires_at, "policy expires_at");
  if (compareInstants(issued, notBefore) > 0 || compareInstants(notBefore, expires) >= 0) {
    throw new Error("policy validity timestamps are out of order");
  }
  return Object.freeze({
    issuedAt: issued.milliseconds,
    notBefore: notBefore.milliseconds,
    expiresAt: expires.milliseconds,
    issuedAtNanoseconds: issued.epochNanoseconds,
    notBeforeNanoseconds: notBefore.epochNanoseconds,
    expiresAtNanoseconds: expires.epochNanoseconds
  });
};

export const validateGroundPolicy = (policy) => validateSiblingPolicy(policy, GROUND_POLICY_VERSION, validateGroundConstraints);
export const validateManipulatorPolicy = (policy) => validateSiblingPolicy(policy, MANIPULATOR_POLICY_VERSION, validateManipulatorConstraints);

function isSupportedGoldenVersion(version) {
  return version === GOLDEN_VERSION || version === GROUND_GOLDEN_VERSION || version === MANIPULATOR_GOLDEN_VERSION;
}

function validateGoldenPolicy(vectorVersion, policy) {
  if (vectorVersion === GOLDEN_VERSION) return validatePolicy(policy);
  if (vectorVersion === GROUND_GOLDEN_VERSION) return validateGroundPolicy(policy);
  return validateManipulatorPolicy(policy);
}

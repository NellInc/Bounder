import { MAX_VECTOR_BYTES, hasUnpairedSurrogate } from "../policy/primitives.js";

export const MAX_JSON_DEPTH = 32;
export const MAX_JSON_BYTES = MAX_VECTOR_BYTES;

const normalizedDecimal = (token) => {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(token);
  if (!match) return undefined;
  const [, sign, integer, fraction = "", exponent = "0"] = match;
  let digits = `${integer}${fraction}`.replace(/^0+/, "");
  if (digits === "") return "0e0";
  let scale = BigInt(exponent) - BigInt(fraction.length);
  while (digits.endsWith("0")) {
    digits = digits.slice(0, -1);
    scale += 1n;
  }
  return `${sign}${digits}e${scale}`;
};

export class DuplicateJsonMemberError extends Error {
  constructor(message = "duplicate JSON member") {
    super(message);
    this.name = "DuplicateJsonMemberError";
  }
}

function scanStrictJson(source, maxDepth = MAX_JSON_DEPTH, maxBytes = MAX_JSON_BYTES) {
  if (typeof source !== "string") throw new TypeError("JSON source must be a string");
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 256) {
    throw new TypeError("JSON maximum depth is invalid");
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError("JSON byte limit is invalid");
  }
  if (new TextEncoder().encode(source).byteLength > maxBytes) {
    throw new SyntaxError(`JSON exceeds the ${maxBytes}-byte limit`);
  }
  if (source.length === 0 || source.charCodeAt(0) === 0xfeff) {
    throw new SyntaxError("invalid JSON");
  }

  let index = 0;
  const numberPattern = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const syntaxError = (message = "invalid JSON") => { throw new SyntaxError(message); };
  const skipWhitespace = () => {
    while (index < source.length && /[\t\n\r ]/.test(source[index])) index += 1;
  };
  const readString = () => {
    if (source[index] !== '"') syntaxError();
    const start = index;
    index += 1;
    while (index < source.length) {
      const character = source[index];
      if (character === '"') {
        index += 1;
        const value = JSON.parse(source.slice(start, index));
        if (hasUnpairedSurrogate(value)) syntaxError("JSON contains an unpaired Unicode surrogate");
        return value;
      }
      if (character === "\\") {
        index += 1;
        if (index >= source.length) syntaxError();
        if (source[index] === "u") {
          if (!/^[0-9a-fA-F]{4}$/.test(source.slice(index + 1, index + 5))) syntaxError();
          index += 5;
        } else if ('"\\/bfnrt'.includes(source[index])) {
          index += 1;
        } else {
          syntaxError();
        }
      } else {
        if (source.charCodeAt(index) <= 0x1f) syntaxError();
        index += 1;
      }
    }
    syntaxError();
  };
  const scanValue = (depth) => {
    if (depth > maxDepth) syntaxError();
    skipWhitespace();
    const character = source[index];
    if (character === "{") {
      index += 1;
      const result = {};
      const names = new Set();
      skipWhitespace();
      if (source[index] === "}") {
        index += 1;
        return result;
      }
      while (index < source.length) {
        skipWhitespace();
        const name = readString();
        if (names.has(name)) throw new DuplicateJsonMemberError();
        names.add(name);
        skipWhitespace();
        if (source[index] !== ":") syntaxError();
        index += 1;
        const value = scanValue(depth + 1);
        Object.defineProperty(result, name, { value, enumerable: true, configurable: true, writable: true });
        skipWhitespace();
        if (source[index] === "}") {
          index += 1;
          return result;
        }
        if (source[index] !== ",") syntaxError();
        index += 1;
      }
      syntaxError();
    }
    if (character === "[") {
      index += 1;
      const result = [];
      skipWhitespace();
      if (source[index] === "]") {
        index += 1;
        return result;
      }
      while (index < source.length) {
        result.push(scanValue(depth + 1));
        skipWhitespace();
        if (source[index] === "]") {
          index += 1;
          return result;
        }
        if (source[index] !== ",") syntaxError();
        index += 1;
      }
      syntaxError();
    }
    if (character === '"') {
      return readString();
    }
    numberPattern.lastIndex = index;
    const number = numberPattern.exec(source)?.[0];
    if (number) {
      index = numberPattern.lastIndex;
      const value = Number(number);
      if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
        syntaxError("JSON contains a non-finite or unsafe number");
      }
      if (normalizedDecimal(number) !== normalizedDecimal(JSON.stringify(value))) {
        syntaxError("JSON contains a lossy or underflowed number");
      }
      return value;
    }
    for (const [literal, value] of [["true", true], ["false", false], ["null", null]]) {
      if (source.startsWith(literal, index)) {
        index += literal.length;
        return value;
      }
    }
    syntaxError();
  };

  const value = scanValue(0);
  skipWhitespace();
  if (index !== source.length) syntaxError();
  return value;
}

export function rejectDuplicateJsonMembers(source, maxDepth = MAX_JSON_DEPTH, maxBytes = MAX_JSON_BYTES) {
  scanStrictJson(source, maxDepth, maxBytes);
}

export function parseUniqueJson(source, maxDepth = MAX_JSON_DEPTH, maxBytes = MAX_JSON_BYTES) {
  return scanStrictJson(source, maxDepth, maxBytes);
}

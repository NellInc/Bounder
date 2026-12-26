// Compare decimal tokens without relaxing either parser’s byte, depth or syntax rules.
export const normalizedDecimal = (token) => {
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

/**
 * A plain check that a typed address looks like an address: something, an @, something, a dot,
 * something, with no spaces. The mail server and the API decide whether it really exists.
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailAddress(value: string): boolean {
  return value.length <= 254 && EMAIL_PATTERN.test(value);
}

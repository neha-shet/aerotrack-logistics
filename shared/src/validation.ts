const INDIAN_PHONE_RE = /^(?:\+91)?([6-9]\d{9})$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Validates and normalizes an Indian mobile number.
 * Accepts only 10 digits starting with 6-9, with optional +91 prefix
 * (spaces, hyphens, and parentheses are stripped before validation).
 * Returns normalized `+91 XXXXX XXXXX` or null if invalid.
 */
export function normalizeIndianPhone(input: string): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/[\s\-()]/g, '');
  const match = INDIAN_PHONE_RE.exec(cleaned);
  if (!match) return null;
  const digits = match[1]!;
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

export function isValidIndianPhone(input: string): boolean {
  return normalizeIndianPhone(input) !== null;
}

export function normalizeEmail(input: string): string {
  return input.trim().toLowerCase();
}

export function isValidEmail(input: string): boolean {
  if (typeof input !== 'string') return false;
  const normalized = normalizeEmail(input);
  return normalized.length <= 254 && EMAIL_RE.test(normalized);
}

const COMMON_PASSWORDS = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'admin123',
  'admin@123',
  'letmein1',
  'welcome1',
  'welcome123',
  'iloveyou',
  'aerotrack',
  'aerotrack123',
  'changeme',
  'changeme123',
  'pass@123',
  'test1234',
  'abcd1234',
  '11111111',
  '00000000',
]);

export function isCommonPassword(password: string): boolean {
  return COMMON_PASSWORDS.has(password.trim().toLowerCase());
}

export function validatePasswordRules(
  password: string,
  label = 'Password',
  minLength = 8,
): { valid: boolean; error?: string } {
  if (typeof password !== 'string' || password.length < minLength) {
    return { valid: false, error: `${label} must be at least ${minLength} characters.` };
  }
  if (password.length > 128) {
    return { valid: false, error: `${label} must be 128 characters or fewer.` };
  }
  if (isCommonPassword(password)) {
    return {
      valid: false,
      error: `${label} is too common. Please choose a stronger, unique password.`,
    };
  }
  return { valid: true };
}

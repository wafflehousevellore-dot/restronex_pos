/** Pure helpers for the login screen (unit-tested in scripts/test-mobile-login-validation.ts). */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface LoginFieldErrors {
  email?: string;
  password?: string;
}

export function validateEmail(raw: string): string | undefined {
  const v = raw.trim();
  if (!v) return "Enter your email address.";
  if (!EMAIL_RE.test(v)) return "Enter a valid email address.";
  return undefined;
}

export function validateCredentials(email: string, password: string): LoginFieldErrors {
  const errors: LoginFieldErrors = {};
  const e = validateEmail(email);
  if (e) errors.email = e;
  if (!password) errors.password = "Enter your password.";
  return errors;
}

export function validateNewPassword(password: string): string | undefined {
  if (password.length < 8) return "Use at least 8 characters.";
  return undefined;
}

export function hasErrors(errors: LoginFieldErrors): boolean {
  return Boolean(errors.email || errors.password);
}

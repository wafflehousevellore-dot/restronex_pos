/**
 * Validates & normalizes customer phone numbers with explicit country-code checking (E.164 digits without '+').
 */
export function validateAndNormalizeWhatsAppPhone(
  rawPhone: string,
  defaultCountryCode = "91"
): { valid: true; waDigits: string; e164: string } | { valid: false; error: string } {
  const trimmed = (rawPhone || "").trim();
  if (!trimmed) {
    return { valid: false, error: "Customer mobile number is required for WhatsApp delivery." };
  }
  // Reject non-phone alphabetic characters
  if (/[a-zA-Z]/.test(trimmed) || !/^[\d\s+\-().]+$/.test(trimmed)) {
    return { valid: false, error: "Phone number contains invalid characters." };
  }

  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (hasPlus) {
    if (digits.length < 8 || digits.length > 15 || digits.startsWith("0")) {
      return { valid: false, error: "Enter a valid international number with country code (e.g. +91 9876543210)." };
    }
    if (digits.startsWith("91")) {
      const local = digits.slice(2);
      if (!/^[6-9]\d{9}$/.test(local)) {
        return { valid: false, error: "Enter a valid 10-digit Indian mobile number after +91." };
      }
    }
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  // Without leading '+': handle standard 10-digit Indian numbers or 12-digit 91xxxxxxxxxx
  if (digits.length === 10 && defaultCountryCode === "91") {
    if (!/^[6-9]\d{9}$/.test(digits)) {
      return { valid: false, error: "Enter a valid 10-digit Indian mobile number starting with 6–9 or include country code (+)." };
    }
    const full = `91${digits}`;
    return { valid: true, waDigits: full, e164: `+${full}` };
  }

  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("0")) {
    return { valid: true, waDigits: digits, e164: `+${digits}` };
  }

  return {
    valid: false,
    error: "Invalid phone number or missing country code (e.g. +91 9876543210).",
  };
}

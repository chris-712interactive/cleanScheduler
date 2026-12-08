import { inspectLaunchProof } from '@/lib/programs/launchProgramProof';
import {
  isFormationDateEligible,
  isUsStateCode,
  normalizeLaunchEmail,
  normalizeRegistrationKey,
  utcDateString,
} from '@/lib/programs/newBusinessLaunch';

export type LaunchApplicationInput = {
  businessLegalName: string;
  stateCode: string;
  formedOn: string;
  registrationNumber: string;
  ein: string | null;
  ownerName: string;
  email: string;
  phone: string;
  city: string;
  services: string;
  plansAndImpact: string;
  registrationKey: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeLaunchEin(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const digits = trimmed.replace(/-/g, '');
  if (!/^\d{9}$/.test(digits)) return null;
  if (trimmed !== digits && trimmed !== `${digits.slice(0, 2)}-${digits.slice(2)}`) return null;
  return digits;
}

export function normalizeLaunchPhone(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return digits;
}

export function validateLaunchApplicationFields(
  raw: {
    businessLegalName: string;
    stateCode: string;
    formedOn: string;
    registrationNumber: string;
    ein: string;
    ownerName: string;
    email: string;
    phone: string;
    city: string;
    services: string;
    plansAndImpact: string;
  },
  todayUtc: string = utcDateString(new Date()),
):
  | { ok: true; value: LaunchApplicationInput }
  | { ok: false; code: 'fields' | 'eligibility'; error: string } {
  const businessLegalName = raw.businessLegalName.trim().replace(/\s+/g, ' ');
  const ownerName = raw.ownerName.trim().replace(/\s+/g, ' ');
  const city = raw.city.trim().replace(/\s+/g, ' ');
  const services = raw.services.trim().replace(/\s+/g, ' ');
  const plansAndImpact = raw.plansAndImpact.trim();
  const registrationNumber = raw.registrationNumber.trim();
  const stateCode = raw.stateCode.trim().toUpperCase();
  const email = normalizeLaunchEmail(raw.email);
  const formedOn = raw.formedOn.trim();

  if (businessLegalName.length < 2 || businessLegalName.length > 200) {
    return {
      ok: false,
      code: 'fields',
      error: 'Enter the business legal name (2–200 characters).',
    };
  }
  if (!isUsStateCode(stateCode)) {
    return {
      ok: false,
      code: 'fields',
      error: 'Choose the U.S. state where the business is registered.',
    };
  }
  if (!isFormationDateEligible(formedOn, todayUtc)) {
    return {
      ok: false,
      code: 'eligibility',
      error: 'The business must have been registered within the last 12 months.',
    };
  }
  if (registrationNumber.length < 2 || registrationNumber.length > 64) {
    return {
      ok: false,
      code: 'fields',
      error: 'Enter the state registration number (2–64 characters).',
    };
  }
  if (/[\u0000-\u001f]/.test(registrationNumber)) {
    return {
      ok: false,
      code: 'fields',
      error: 'The registration number has characters we cannot store.',
    };
  }
  const einRaw = raw.ein.trim();
  const ein = normalizeLaunchEin(einRaw);
  if (einRaw && !ein) {
    return {
      ok: false,
      code: 'fields',
      error: 'EIN must be 9 digits, with or without a hyphen (XX-XXXXXXX).',
    };
  }
  if (ownerName.length < 2 || ownerName.length > 200) {
    return { ok: false, code: 'fields', error: 'Enter the owner name (2–200 characters).' };
  }
  if (!EMAIL_PATTERN.test(email) || email.length > 320) {
    return { ok: false, code: 'fields', error: 'Enter a valid email address.' };
  }
  const phone = normalizeLaunchPhone(raw.phone);
  if (!phone) {
    return { ok: false, code: 'fields', error: 'Enter a phone number with 10 to 15 digits.' };
  }
  if (city.length < 2 || city.length > 80) {
    return { ok: false, code: 'fields', error: 'Enter the city (2–80 characters).' };
  }
  if (services.length < 2 || services.length > 500) {
    return { ok: false, code: 'fields', error: 'Describe the services in 2–500 characters.' };
  }
  if (plansAndImpact.length < 20 || plansAndImpact.length > 2000) {
    return {
      ok: false,
      code: 'fields',
      error: 'Plans and community impact must be 20–2,000 characters.',
    };
  }

  return {
    ok: true,
    value: {
      businessLegalName,
      stateCode,
      formedOn,
      registrationNumber,
      ein,
      ownerName,
      email,
      phone,
      city,
      services,
      plansAndImpact,
      registrationKey: normalizeRegistrationKey(registrationNumber),
    },
  };
}

export function validateLaunchProofFile(
  fileName: string,
  bytes: Uint8Array,
): ReturnType<typeof inspectLaunchProof> {
  return inspectLaunchProof(fileName, bytes);
}

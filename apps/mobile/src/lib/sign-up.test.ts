import {
  companyRegistrationSchema,
  REGISTRATION_ACCOUNT_FIELDS,
  registerCompanyPayload,
  registrationSignUpSchema,
  signUpStepOfField,
  validationMessages,
} from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { validateForm } from './forms';
import {
  companyErrorField,
  companyFormValues,
  EMPTY_SIGN_UP,
  firstFieldWithError,
  isCarrierKind,
  personTypeForKind,
  SIGN_UP_FIELD_ORDER,
  signUpErrorField,
  signUpInput,
  signUpStepIndex,
  validateSignUp,
  type SignUpFormValues,
} from './sign-up';

const FILLED: SignUpFormValues = {
  ...EMPTY_SIGN_UP,
  kind: 'owner_operator',
  fullName: 'José Sánchez',
  phone: '81 1234 5678',
  email: 'jose@camion.mx',
  password: 'camion2026',
  passwordConfirmation: 'camion2026',
  personType: 'fisica',
  legalName: 'José Sánchez Méndez',
  rfc: 'SAMJ800101AB4',
  legalRepresentativeName: 'Alguien más',
  fiscalStreet: 'Av. Constitución',
  fiscalExteriorNumber: '100',
  fiscalNeighborhood: 'Centro',
  fiscalPostalCode: '64000',
  fiscalMunicipality: 'Monterrey',
  fiscalState: 'Nuevo León',
  address: ' Carretera a Laredo km 12, Apodaca ',
  acceptTerms: true,
};

describe('the sign-up of the app (D42, R2)', () => {
  it('starts as a carrier company, persona moral, with nothing typed', () => {
    expect(EMPTY_SIGN_UP.kind).toBe('carrier');
    expect(EMPTY_SIGN_UP.personType).toBe('moral');
    expect(EMPTY_SIGN_UP.password).toBe('');
    expect(EMPTY_SIGN_UP.acceptTerms).toBe(false);
  });

  it('takes a hombre-camión as a persona física until the person picks', () => {
    expect(personTypeForKind('owner_operator')).toBe('fisica');
    expect(personTypeForKind('carrier')).toBe('moral');
  });

  it('never sends a legal representative for a persona física', () => {
    expect(signUpInput(FILLED).legalRepresentativeName).toBe('');
    const moral = { ...FILLED, personType: 'moral' as const, rfc: 'TRN010101AB3' };
    expect(signUpInput(moral).legalRepresentativeName).toBe('Alguien más');
  });

  it('validates with the web sign-up schema, without new rules', () => {
    const parsed = validateForm(registrationSignUpSchema, signUpInput(FILLED));
    expect(parsed.ok).toBe(true);
    const moral = validateForm(
      registrationSignUpSchema,
      signUpInput({
        ...FILLED,
        personType: 'moral',
        rfc: 'TRN010101AB3',
        legalRepresentativeName: '',
      }),
    );
    expect(moral.ok ? {} : moral.errors).toHaveProperty('legalRepresentativeName');
  });

  it('asks for the address of the company too (D57), with the other errors', () => {
    const parsed = validateSignUp(FILLED);
    expect(parsed.ok && parsed.data.address).toBe('Carretera a Laredo km 12, Apodaca');
    const missing = validateSignUp({ ...FILLED, address: '' });
    expect(missing.ok ? [] : Object.keys(missing.errors)).toEqual(['address']);
    const both = validateSignUp({ ...FILLED, address: 'Km 12', legalName: '' });
    expect(both.ok ? [] : Object.keys(both.errors).sort()).toEqual(['address', 'legalName']);
    expect(signUpStepOfField('address')).toBe('fiscal');
  });

  it('takes an RFC in any format, normalized, and keeps the chosen person type (D58-E1)', () => {
    const parsed = validateSignUp({ ...FILLED, rfc: 'samj-800101 ab5' });
    expect(parsed.ok && [parsed.data.rfc, parsed.data.personType]).toEqual([
      'SAMJ800101AB5',
      FILLED.personType,
    ]);
    const empty = validateSignUp({ ...FILLED, rfc: ' ' });
    expect(empty.ok ? {} : empty.errors).toEqual({ rfc: validationMessages.required });
    expect(companyErrorField('rfcTaken')).toBe('rfc');
  });

  it('lists every field once, step 1 first, in the order of the screen', () => {
    expect(new Set(SIGN_UP_FIELD_ORDER).size).toBe(SIGN_UP_FIELD_ORDER.length);
    expect([...SIGN_UP_FIELD_ORDER].sort()).toEqual(Object.keys(EMPTY_SIGN_UP).sort());
    const steps = SIGN_UP_FIELD_ORDER.map((field) => signUpStepOfField(field));
    const lastAccount = steps.lastIndexOf('account');
    expect(steps.slice(0, lastAccount + 1).every((step) => step === 'account')).toBe(true);
    expect(SIGN_UP_FIELD_ORDER.slice(0, lastAccount + 1)).toEqual(
      expect.arrayContaining([...REGISTRATION_ACCOUNT_FIELDS]),
    );
  });

  it('finds the first field with an error, as the screen shows them', () => {
    expect(firstFieldWithError({})).toBeNull();
    expect(firstFieldWithError({ rfc: 'x', email: 'y', acceptTerms: 'z' })).toBe('email');
    expect(firstFieldWithError({ fiscalState: 'x', acceptTerms: 'z' })).toBe('fiscalState');
    expect(firstFieldWithError({ contactPhone: 'x' }, ['rfc', 'contactPhone'])).toBe(
      'contactPhone',
    );
  });

  it('places the two form steps among the five of D42', () => {
    expect(signUpStepIndex('account')).toBe(0);
    expect(signUpStepIndex('fiscal')).toBe(1);
  });

  it('puts a server error on its field, and in its step', () => {
    expect(signUpErrorField('userAlreadyExists')).toBe('email');
    expect(signUpErrorField('weakPassword')).toBe('password');
    expect(signUpErrorField('phoneInvalid')).toBe('phone');
    expect(signUpErrorField('network')).toBeNull();
    expect(signUpErrorField('rateLimited')).toBeNull();
    expect(signUpStepOfField('email')).toBe('account');
    expect(companyErrorField('rfcTaken')).toBe('rfc');
    expect(companyErrorField('unknown')).toBeNull();
  });

  it('only registers carrier kinds in the app (D06-E1)', () => {
    expect(isCarrierKind('carrier')).toBe(true);
    expect(isCarrierKind('owner_operator')).toBe(true);
    expect(isCarrierKind('shipper')).toBe(false);
  });

  it('turns a saved company back into the form, which validates as it was', () => {
    const company = companyRegistrationSchema.parse({
      kind: 'carrier',
      personType: 'moral',
      legalName: 'Transportes Regios del Norte',
      rfc: 'TRN010101AB3',
      fiscalStreet: 'Av. Constitución',
      fiscalExteriorNumber: '100',
      fiscalNeighborhood: 'Centro',
      fiscalPostalCode: '64000',
      fiscalMunicipality: 'Monterrey',
      fiscalState: 'Nuevo León',
      legalRepresentativeName: 'Jorge Villarreal',
      contactName: 'Jorge Villarreal',
      contactEmail: 'jorge@regios.mx',
      contactPhone: '81 1234 5678',
    });
    const form = companyFormValues(company);
    expect(form.fiscalInteriorNumber).toBe('');
    // Saved by a version from before W4 (D57): empty, and it still registers.
    expect(form.address).toBe('');
    // A company saved without business units comes back with none (D19-E1).
    expect(form.businessUnits).toEqual([]);
    expect(companyRegistrationSchema.parse(form)).toEqual({
      ...company,
      fiscalInteriorNumber: undefined,
      businessUnits: [],
    });
  });

  it('keeps the business units the company named at sign-up (D19-E1)', () => {
    const company = companyRegistrationSchema.parse({
      kind: 'carrier',
      personType: 'moral',
      legalName: 'Transportes Regios del Norte',
      rfc: 'TRN010101AB3',
      fiscalStreet: 'Av. Constitución',
      fiscalExteriorNumber: '100',
      fiscalNeighborhood: 'Centro',
      fiscalPostalCode: '64000',
      fiscalMunicipality: 'Monterrey',
      fiscalState: 'Nuevo León',
      legalRepresentativeName: 'Jorge Villarreal',
      contactName: 'Jorge Villarreal',
      contactEmail: 'jorge@regios.mx',
      contactPhone: '81 1234 5678',
      businessUnits: [' Corredor Norte ', '', 'Bajío'],
    });
    expect(company.businessUnits).toEqual(['Corredor Norte', 'Bajío']);
    const form = companyFormValues(company);
    expect(form.businessUnits).toEqual(['Corredor Norte', 'Bajío']);
    expect(registerCompanyPayload(companyRegistrationSchema.parse(form)).businessUnits).toEqual([
      'Corredor Norte',
      'Bajío',
    ]);
  });

  it('sends no business units when the form names none: the company keeps its internal unit', () => {
    expect(EMPTY_SIGN_UP.businessUnits).toEqual([]);
    expect(SIGN_UP_FIELD_ORDER).toContain('businessUnits');
    expect(signUpStepOfField('businessUnits')).toBe('fiscal');
  });
});

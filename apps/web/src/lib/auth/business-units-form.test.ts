import { companyRegistrationSchema, validationMessages } from '@transport/shared';
import { describe, expect, it } from 'vitest';

import { invalidForm } from '../forms';
import {
  businessUnitInitialRows,
  businessUnitRefill,
  businessUnitRowError,
  businessUnitRows,
  withBusinessUnits,
} from './business-units-form';

function form(rows: string[]): FormData {
  const data = new FormData();
  for (const row of rows) data.append('businessUnits', row);
  return data;
}

const COMPANY = {
  kind: 'carrier',
  personType: 'moral',
  legalName: 'Transportes del Norte SA de CV',
  rfc: 'TNO970701NN3',
  legalRepresentativeName: 'Ana Pérez',
  fiscalStreet: 'Av. Constitución',
  fiscalExteriorNumber: '100',
  fiscalNeighborhood: 'Centro',
  fiscalPostalCode: '64000',
  fiscalMunicipality: 'Monterrey',
  fiscalState: 'Nuevo León',
  contactName: 'Ana Pérez',
  contactEmail: 'ana@example.com',
  contactPhone: '8112345678',
};

describe('businessUnitRows', () => {
  it('keeps the rows in order, with the empty ones between them', () => {
    expect(businessUnitRows(form(['Norte', '', 'Bajío']))).toEqual(['Norte', '', 'Bajío']);
  });

  it('is undefined without rows or when every row is empty', () => {
    expect(businessUnitRows(new FormData())).toBeUndefined();
    expect(businessUnitRows(form(['', '   ']))).toBeUndefined();
  });
});

describe('withBusinessUnits', () => {
  it('replaces the single entry of the generic reader with the rows', () => {
    const entries = { legalName: 'X', businessUnits: 'Bajío' };
    expect(withBusinessUnits(entries, form(['Norte', 'Bajío']))).toEqual({
      legalName: 'X',
      businessUnits: ['Norte', 'Bajío'],
    });
    expect(withBusinessUnits({ legalName: 'X' }, form(['']))).toEqual({ legalName: 'X' });
  });

  it('parses with the shared schema, which trims and drops the empty rows', () => {
    const parsed = companyRegistrationSchema.safeParse(
      withBusinessUnits(COMPANY, form([' Corredor Norte ', '', 'Bajío'])),
    );
    expect(parsed.success && parsed.data.businessUnits).toEqual(['Corredor Norte', 'Bajío']);
    const none = companyRegistrationSchema.safeParse(withBusinessUnits(COMPANY, form([''])));
    expect(none.success && none.data.businessUnits).toBeUndefined();
  });

  it('reports a repeated name on its own row', () => {
    const rows = ['Norte', '', 'norte'];
    const parsed = companyRegistrationSchema.safeParse(withBusinessUnits(COMPANY, form(rows)));
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const state = invalidForm(parsed.error, {});
      expect(businessUnitRowError(state.fieldErrors, 2)).toBe(
        validationMessages.businessUnitDuplicate,
      );
      expect(businessUnitRowError(state.fieldErrors, 0)).toBeUndefined();
    }
  });
});

describe('refill', () => {
  it('sends the rows back under indexed keys and reads them again', () => {
    const values = businessUnitRefill(['Norte', '', 'Bajío']);
    expect(values).toEqual({
      'businessUnits.0': 'Norte',
      'businessUnits.1': '',
      'businessUnits.2': 'Bajío',
    });
    expect(businessUnitInitialRows(values)).toEqual(['Norte', '', 'Bajío']);
  });

  it('starts with one empty row', () => {
    expect(businessUnitInitialRows(undefined)).toEqual(['']);
    expect(businessUnitInitialRows({ legalName: 'X' })).toEqual(['']);
    expect(businessUnitRefill(undefined)).toEqual({});
  });
});

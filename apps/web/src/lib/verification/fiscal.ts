import type { FiscalAddressParts, Tables } from '@transport/shared';

/** The fiscal address of a company, as "Igual que el domicilio fiscal" reads it (D57). */
export function fiscalPartsOf(
  company: Pick<
    Tables<'companies'>,
    | 'fiscal_street'
    | 'fiscal_exterior_number'
    | 'fiscal_interior_number'
    | 'fiscal_neighborhood'
    | 'fiscal_postal_code'
    | 'fiscal_municipality'
    | 'fiscal_state'
  >,
): FiscalAddressParts {
  return {
    fiscalStreet: company.fiscal_street,
    fiscalExteriorNumber: company.fiscal_exterior_number,
    fiscalInteriorNumber: company.fiscal_interior_number,
    fiscalNeighborhood: company.fiscal_neighborhood,
    fiscalPostalCode: company.fiscal_postal_code,
    fiscalMunicipality: company.fiscal_municipality,
    fiscalState: company.fiscal_state,
  };
}

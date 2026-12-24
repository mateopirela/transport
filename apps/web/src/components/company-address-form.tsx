'use client';

import { companyAddressCopy, type FiscalAddressParts } from '@transport/shared';

import { ActionForm } from '@/components/auth-forms';
import { CompanyAddressField } from '@/components/company-address';
import { updateCompanyAddress } from '@/lib/verification/actions';

const c = companyAddressCopy;

/**
 * Adding or changing the address of a company that exists ("Mi empresa",
 * "Empresa" and the data of a company in review). Secondary: these pages have
 * their own main action, or none.
 */
export function CompanyAddressForm({
  address,
  fiscal,
}: {
  address: string | null;
  fiscal: FiscalAddressParts;
}) {
  return (
    <div className="max-w-xl border bg-cell p-5" data-testid="company-address">
      <ActionForm
        action={updateCompanyAddress}
        initial={{ values: { address: address ?? '' } }}
        submit={c.save}
        pending={c.saving}
        submitVariant="secondary"
      >
        {/* Example placeholders for the address text inputs are set in CompanyAddressField. */}
        {(state) => <CompanyAddressField state={state} fiscal={fiscal} />}
      </ActionForm>
    </div>
  );
}

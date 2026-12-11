import {
  addressFromFiscal,
  appCompanyAddressCopy,
  COMPANY_ADDRESS_MAX,
  companyAddressCopy as copy,
  companyAddressSchema,
  type FiscalAddressParts,
} from '@transport/shared';
import { useRef, useState, type Ref } from 'react';
import type { TextInput } from 'react-native';

import { saveCompanyAddress, type CompanyAddress } from '../lib/company-api';
import { companyErrorMessage } from '../lib/fleet-errors';
import { validateForm } from '../lib/forms';
import type { CarrierContext } from '../lib/use-carrier';
import { Sheet, type SheetHandle } from './sheet';
import { Button, FieldCell, Footnote, Group, Notice, SectionHeader, TextCell } from './ui';

interface AddressFieldProps {
  value: string;
  fiscal: FiscalAddressParts;
  onChange: (address: string) => void;
  error?: string | undefined;
  inputRef?: Ref<TextInput>;
  inSheet?: boolean;
}

/**
 * Where the company operates (D57): one free text, which "Igual que el
 * domicilio fiscal" fills in a tap from the fiscal address. While that one is
 * incomplete the button says so on the field.
 */
function AddressField({
  value,
  fiscal,
  onChange,
  error,
  inputRef,
  inSheet = false,
}: AddressFieldProps) {
  const [incomplete, setIncomplete] = useState(false);

  function copyFiscal() {
    const address = addressFromFiscal(fiscal);
    setIncomplete(address === null);
    if (address !== null) onChange(address);
  }

  return (
    <>
      <Group>
        <FieldCell
          inSheet={inSheet}
          label={copy.label}
          value={value}
          onChangeText={(text) => {
            setIncomplete(false);
            onChange(text);
          }}
          error={incomplete ? copy.fiscalIncomplete : error}
          inputRef={inputRef}
          // It wraps as it grows, and the return key closes the keyboard.
          multiline
          submitBehavior="blurAndSubmit"
          autoComplete="off"
          maxLength={COMPANY_ADDRESS_MAX}
        />
      </Group>
      <Footnote>{copy.hint}</Footnote>
      <Button label={copy.sameAsFiscal} variant="secondary" size="small" onPress={copyFiscal} />
    </>
  );
}

/** The address as a section of the registration forms, under the fiscal one. */
export function CompanyAddressFields(props: AddressFieldProps) {
  return (
    <>
      <SectionHeader title={copy.label} />
      <AddressField {...props} />
    </>
  );
}

/**
 * The address in "Mi empresa" (D57): a company from before W1 has none and
 * the Gerente adds it here; it may change at any time, also once approved.
 */
export function CompanyAddressSection({
  carrier,
  company,
  onChanged,
}: {
  carrier: CarrierContext;
  company: CompanyAddress;
  onChanged: () => Promise<void>;
}) {
  const sheet = useRef<SheetHandle>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  async function save() {
    if (saving) return;
    const parsed = validateForm(companyAddressSchema, { address: draft });
    if (!parsed.ok) {
      setError(parsed.errors.address);
      return;
    }
    setError(undefined);
    setSaving(true);
    try {
      await saveCompanyAddress(carrier.client, carrier.companyId, parsed.data.address);
      setSaved(true);
      sheet.current?.close();
      await onChanged();
    } catch (e) {
      setError(companyErrorMessage(e, copy.saveFailed));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <SectionHeader title={copy.label} />
      {saved ? <Notice tone="done">{copy.saved}</Notice> : null}
      <Group>
        <TextCell icon="location" tone={company.address ? 'body' : 'dim'}>
          {company.address ?? copy.missing}
        </TextCell>
      </Group>
      <Button
        label={company.address ? appCompanyAddressCopy.edit : copy.add}
        variant="secondary"
        onPress={() => {
          setDraft(company.address ?? '');
          setError(undefined);
          setSaved(false);
          sheet.current?.open();
        }}
      />
      <Sheet ref={sheet} title={copy.label}>
        <AddressField
          inSheet
          value={draft}
          fiscal={company.fiscal}
          onChange={setDraft}
          error={error}
        />
        <Button label={copy.save} loading={saving} onPress={() => void save()} />
      </Sheet>
    </>
  );
}

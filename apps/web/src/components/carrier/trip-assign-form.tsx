'use client';

import {
  adjustmentsWebCopy,
  canAssignTrip,
  carrierTripsCopy,
  carrierWebCopy,
  checkAssignment,
  defaultAssignment,
  documentGateCopy,
  loadMatchingCopy,
  type SpecialRequirement,
  type TripStatus,
  type UnitType,
} from '@transport/shared';
import { useActionState, useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Notice } from '@/components/ui/notice';
import { Select } from '@/components/ui/select';
import { assignCarrierTrip } from '@/lib/carrier/trip-actions';
import type { AssignmentOptions } from '@/lib/carrier/trips';
import { submitWithoutReset } from '@/lib/submit-without-reset';

const c = carrierWebCopy.trips.assign;
const app = carrierTripsCopy.assign;
const hints = adjustmentsWebCopy.assign;

/**
 * "Asignar camión y operador" (G10b; B20 on the app): the unit and the operator of a
 * won trip, until the operator departs. assign_trip validates everything
 * again (business unit, load, documents, license D16) and notifies the operator;
 * the form only explains beforehand what the server would reject, with the
 * same pure rules as the app (checkAssignment). Assigning is the primary of
 * the trip's screen until the trip has its unit and operator.
 */
export function TripAssignForm({
  tripId,
  status,
  loadUnitType,
  loadRequirements,
  current,
  options,
  isManager,
}: {
  tripId: string;
  status: TripStatus;
  loadUnitType: UnitType;
  /** Special requirements of the load (a hazmat permit needs a type E license, D16). */
  loadRequirements: readonly SpecialRequirement[];
  current: { vehicleId: string | null; operatorId: string | null };
  options: AssignmentOptions;
  /** The Gerente picks from every business unit; a Coordinador from the trip's. */
  isManager: boolean;
}) {
  const id = useId();
  const [state, action, pending] = useActionState(assignCarrierTrip, {});
  const initial = defaultAssignment({
    current,
    offeredUnitId: options.offeredUnitId,
    units: options.units,
    operators: options.operators,
  });
  const [vehicleId, setVehicleId] = useState(state.values?.vehicleId ?? initial.vehicleId ?? '');
  const [operatorId, setOperatorId] = useState(
    state.values?.operatorId ?? initial.operatorId ?? '',
  );
  const [confirming, setConfirming] = useState(false);

  const assigned = current.vehicleId !== null && current.operatorId !== null;
  const unit = options.units.find((u) => u.id === vehicleId) ?? null;
  const operator = options.operators.find((o) => o.id === operatorId) ?? null;
  const unchanged =
    assigned && vehicleId === current.vehicleId && operatorId === current.operatorId;
  const { blockers, warnings, details } = checkAssignment({
    unit,
    operator,
    loadUnitType,
    loadRequirements,
    licensePairs: options.licensePairs,
  });

  // What the server refused is of the unit and the operator that were sent: with
  // another choice, even one made while it answered, it no longer applies.
  const sent = state.values;
  const refusal =
    !sent || ((sent.vehicleId ?? '') === vehicleId && (sent.operatorId ?? '') === operatorId)
      ? state.error
      : undefined;

  if (!canAssignTrip(status)) {
    return <p className="text-subhead text-text-dim">{app.locked}</p>;
  }

  // D19-E2: the business unit is never named here; the trip takes the truck's.
  const tagged = (name: string, tag: string | null) => [name, tag].filter(Boolean).join(' · ');

  return (
    <form
      action={action}
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        // First click asks for confirmation; the second one submits.
        if (!confirming) {
          event.preventDefault();
          setConfirming(true);
          return;
        }
        // A refused assignment keeps the unit and the operator chosen.
        submitWithoutReset(action)(event);
      }}
    >
      <div className="space-y-1">
        <p className="text-subhead text-text-dim">{assigned ? app.reassignHelp : app.help}</p>
        <p className="text-footnote text-text-dim">
          {isManager ? hints.managerHint : hints.coordinatorHint}
        </p>
      </div>
      {refusal && <Notice tone="error">{refusal}</Notice>}
      {state.message && <Notice tone="success">{state.message}</Notice>}
      {options.units.length === 0 && <Notice tone="info">{app.noUnits}</Notice>}
      {options.operators.length === 0 && <Notice tone="info">{app.noOperators}</Notice>}
      {options.units.length > 0 && options.units.every((u) => u.conflicts) && (
        <Notice tone="attention">{loadMatchingCopy.assign.noneFits}</Notice>
      )}
      <input type="hidden" name="tripId" value={tripId} />
      <Field label={c.unit} htmlFor={`${id}-unit`}>
        <Select
          id={`${id}-unit`}
          name="vehicleId"
          value={vehicleId}
          onChange={(event) => {
            setVehicleId(event.target.value);
            setConfirming(false);
          }}
        >
          <option value="">{c.choose}</option>
          {options.units.map((u) => (
            <option key={u.id} value={u.id}>
              {tagged(
                u.name,
                u.conflicts
                  ? loadMatchingCopy.assign.tag(u.conflicts)
                  : u.expiredDocuments
                    ? app.unitExpiredTag
                    : u.documentIssue
                      ? documentGateCopy.assign.notReadyTag
                      : null,
              )}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={c.operator} htmlFor={`${id}-operator`}>
        <Select
          id={`${id}-operator`}
          name="operatorId"
          value={operatorId}
          onChange={(event) => {
            setOperatorId(event.target.value);
            setConfirming(false);
          }}
        >
          <option value="">{c.choose}</option>
          {options.operators.map((o) => (
            <option key={o.id} value={o.id}>
              {tagged(
                o.name,
                !o.hasAccount
                  ? app.noAccountTag
                  : o.documentIssue && o.licenseCurrent
                    ? documentGateCopy.assign.notReadyTag
                    : o.licenseType
                      ? app.licenseTag(o.licenseType, o.licenseCurrent)
                      : app.noLicenseTag,
              )}
            </option>
          ))}
        </Select>
      </Field>
      {blockers
        .filter((b) => b !== 'missingSelection')
        .map((b) => ({ key: b, text: details[b] ?? app.blockers[b] }))
        // The server just said it above.
        .filter(({ text }) => text !== refusal)
        .map(({ key, text }) => (
          <Notice key={key} tone="error">
            {text}
          </Notice>
        ))}
      {warnings.map((w) => (
        <Notice key={w} tone="info">
          {app.warnings[w]}
        </Notice>
      ))}
      {confirming && unit && operator && blockers.length === 0 ? (
        <div className="space-y-3 border border-control bg-surface-high px-4 py-4">
          <div className="space-y-0.5">
            <p className="text-headline text-text">{c.confirmTitle}</p>
            <p className="text-subhead text-text">{app.confirmBody(unit.name, operator.name)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={pending}>
              {pending ? c.submitting : c.confirm}
            </Button>
            <Button
              type="button"
              variant="plain"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              {c.cancel}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          type="submit"
          // Reassigning is a correction: once assigned, the trip's primary is sending it (H2).
          variant={assigned ? 'secondary' : 'primary'}
          disabled={pending || blockers.length > 0 || unchanged}
          className="w-full"
        >
          {assigned ? c.resubmit : c.submit}
        </Button>
      )}
    </form>
  );
}

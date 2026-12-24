'use client'

import { useActionState, useState } from 'react'

import { fleetCopy } from '@transport/shared'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogTrigger } from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { assignOperatorTruck } from '@/lib/carrier/fleet-actions'
import type { FormState } from '@/lib/forms'

export interface AssignableVehicle {
  id: string
  label: string
}

interface OperatorTruckAssignFormProps {
  operatorId: string
  operatorName: string
  vehicles: AssignableVehicle[]
  currentVehicleId: string | null
}

const initialState: FormState = {}

export function OperatorTruckAssignForm({
  operatorId,
  operatorName,
  vehicles,
  currentVehicleId,
}: OperatorTruckAssignFormProps) {
  const copy = fleetCopy.operators.assignTruck
  const [open, setOpen] = useState(false)
  // An empty value means "no truck".
  const [selected, setSelected] = useState<string>(currentVehicleId ?? '')

  const [state, formAction, pending] = useActionState<FormState, FormData>(
    async (prev, formData) => {
      const result = await assignOperatorTruck(prev, formData)
      if (!result.error) setOpen(false)
      return result
    },
    initialState,
  )

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (next) setSelected(currentVehicleId ?? '')
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant="secondary" size="sm">
          {currentVehicleId ? copy.changeButton : copy.assignButton}
        </Button>
      </DialogTrigger>
      <DialogContent title={copy.dialogTitle} description={copy.dialogDescription(operatorName)}>
        <form action={formAction} className="space-y-4">
          <input type="hidden" name="operatorId" value={operatorId} />

          <Select
            name="vehicleId"
            aria-label={copy.selectLabel}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            disabled={pending}
          >
            <option value="">{copy.noTruck}</option>
            {vehicles.map((vehicle) => (
              <option key={vehicle.id} value={vehicle.id}>
                {vehicle.label}
              </option>
            ))}
          </Select>

          {state.error ? (
            <p role="alert" className="text-sm text-red-600">
              {state.error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setOpen(false)}
              disabled={pending}
            >
              {copy.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? copy.saving : copy.confirm}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

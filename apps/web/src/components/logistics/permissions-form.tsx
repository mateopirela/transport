"use client";

import { useMemo, useState, useTransition } from "react";
import {
  LOGISTICS_FEATURES,
  LOGISTICS_PERMISSION_TEMPLATES,
  LOGISTICS_TABS,
  logisticsCopy,
  type LogisticsFeature,
  type LogisticsTab,
} from "@transport/shared";

type SaveResult = { ok: true } | { ok: false; error: string };

export interface PermissionsFormProps {
  userId: string;
  userName: string;
  initialFeatures: readonly LogisticsFeature[];
  disabled?: boolean;
  onSave: (userId: string, features: LogisticsFeature[]) => Promise<SaveResult>;
}

const copy = logisticsCopy.permissions;

export function PermissionsForm({
  userId,
  userName,
  initialFeatures,
  disabled = false,
  onSave,
}: PermissionsFormProps) {
  const [selected, setSelected] = useState<Set<LogisticsFeature>>(() => new Set(initialFeatures));
  const [isPending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  // Features exclusive to the lead (JP) can never be granted to an employee.
  const assignableByTab = useMemo(() => {
    const groups = new Map<LogisticsTab, typeof LOGISTICS_FEATURES>();
    for (const tab of LOGISTICS_TABS) {
      const features = LOGISTICS_FEATURES.filter((f) => f.tab === tab && !f.exclusiveToLead);
      if (features.length > 0) {
        groups.set(tab, features);
      }
    }
    return groups;
  }, []);

  const assignableIds = useMemo(() => {
    const ids = new Set<LogisticsFeature>();
    for (const features of assignableByTab.values()) {
      for (const feature of features) {
        ids.add(feature.id);
      }
    }
    return ids;
  }, [assignableByTab]);

  function toggle(feature: LogisticsFeature, checked: boolean) {
    setMessage(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) {
        next.add(feature);
      } else {
        next.delete(feature);
      }
      return next;
    });
  }

  function toggleTab(tab: LogisticsTab, checked: boolean) {
    setMessage(null);
    const features = assignableByTab.get(tab) ?? [];
    setSelected((prev) => {
      const next = new Set(prev);
      for (const feature of features) {
        if (checked) {
          next.add(feature.id);
        } else {
          next.delete(feature.id);
        }
      }
      return next;
    });
  }

  function applyTemplate(features: readonly LogisticsFeature[]) {
    setMessage(null);
    setSelected(new Set(features.filter((f) => assignableIds.has(f))));
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const features = Array.from(selected).filter((f) => assignableIds.has(f));
    startTransition(async () => {
      try {
        const result = await onSave(userId, features);
        if (result.ok) {
          setMessage({ kind: "ok", text: copy.saved });
        } else {
          setMessage({ kind: "error", text: result.error });
        }
      } catch {
        setMessage({ kind: "error", text: copy.saveError });
      }
    });
  }

  const locked = disabled || isPending;

  return (
    <form onSubmit={handleSubmit} className="space-y-6" aria-label={`${copy.title}: ${userName}`}>
      <div className="space-y-2">
        <h3 className="text-base font-semibold">{copy.title}</h3>
        <p className="text-sm text-muted-foreground">{copy.description}</p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{copy.templatesLabel}</p>
        <div className="flex flex-wrap gap-2">
          {LOGISTICS_PERMISSION_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              disabled={locked}
              onClick={() => applyTemplate(template.features)}
              className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
            >
              {copy.templates[template.id]}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-4">
        {Array.from(assignableByTab.entries()).map(([tab, features]) => {
          const allChecked = features.every((f) => selected.has(f.id));
          return (
            <fieldset key={tab} className="space-y-2 rounded-md border p-4" disabled={locked}>
              <legend className="px-1 text-sm font-semibold">{copy.tabs[tab]}</legend>
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={(e) => toggleTab(tab, e.target.checked)}
                />
                {copy.allInTab}
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                {features.map((feature) => (
                  <label key={feature.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.has(feature.id)}
                      onChange={(e) => toggle(feature.id, e.target.checked)}
                    />
                    {copy.features[feature.id]}
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">{copy.leadOnlyNotice}</p>

      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={locked}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {isPending ? copy.saving : copy.save}
        </button>
        {message ? (
          <p
            role={message.kind === "error" ? "alert" : "status"}
            className={
              message.kind === "error" ? "text-sm text-red-600" : "text-sm text-green-700"
            }
          >
            {message.text}
          </p>
        ) : null}
      </div>
    </form>
  );
}
"use client";

import { useActionState, useState } from "react";
import { FieldMessage, Input, Label, NativeSelect } from "@loadlane/ui";
import { saveRecordAction, type SaveRecordState } from "../app/master-data-actions";
import type { FieldSpec, MasterDataConfig } from "../lib/master-data";
import { Notice } from "./notices";
import { Wizard, type Requirement } from "./wizard";

/**
 * Create or edit form for customers, carriers and locations, in two steps: what is required, then
 * optional details. The server validates again.
 */
export function MasterDataForm({
  config,
  id,
  values,
}: {
  config: MasterDataConfig;
  /** Empty for a new record. */
  id: string;
  values: Record<string, string>;
}) {
  const initial: SaveRecordState = { values, fieldErrors: {} };
  const [state, action, pending] = useActionState(
    saveRecordAction.bind(null, config.key, id),
    initial,
  );
  const [entered, setEntered] = useState<Record<string, string>>(() => {
    const start: Record<string, string> = {};
    for (const field of config.fields)
      start[field.name] = state.values[field.name] ?? field.options?.[0]?.value ?? "";
    return start;
  });

  const required = config.fields.filter((field) => field.required);
  const optional = config.fields.filter((field) => !field.required);
  const requirements: Requirement[] = required.map((field) => ({
    label: field.label.toLowerCase(),
    done: (entered[field.name] ?? "").trim() !== "",
  }));

  const renderField = (field: FieldSpec) => {
    const error = state.fieldErrors[field.name];
    const hintId = `${field.name}-hint`;
    const common = {
      id: field.name,
      name: field.name,
      value: entered[field.name] ?? "",
      "aria-invalid": error ? true : undefined,
      "aria-describedby": field.hint || error ? hintId : undefined,
    } as const;
    const change = (value: string) =>
      setEntered((current) => ({ ...current, [field.name]: value }));
    return (
      <div key={field.name}>
        <Label htmlFor={field.name}>
          {field.label}
          {field.required ? null : (
            <span className="font-normal text-muted-foreground"> (optional)</span>
          )}
        </Label>
        {field.type === "textarea" ? (
          <textarea
            {...common}
            rows={3}
            maxLength={field.maxLength}
            onChange={(event) => change(event.target.value)}
            className="w-full rounded-control border border-border bg-background px-3 py-2 text-sm"
          />
        ) : field.type === "select" ? (
          <NativeSelect {...common} onChange={(event) => change(event.target.value)}>
            {field.options?.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        ) : (
          <Input
            {...common}
            type={field.type}
            required={field.required}
            maxLength={field.maxLength}
            autoComplete={field.autoComplete}
            onChange={(event) => change(event.target.value)}
          />
        )}
        {field.hint || error ? (
          <FieldMessage id={hintId} invalid={Boolean(error)}>
            {error ?? field.hint}
          </FieldMessage>
        ) : null}
      </div>
    );
  };

  const failed = (list: FieldSpec[]) => list.some((field) => state.fieldErrors[field.name]);
  const steps = [
    {
      id: "required",
      title: config.singular === "location" ? "Address" : "Basics",
      hint: `What we need to save this ${config.singular}.`,
      done: requirements.every((item) => item.done),
      canFinish: true,
      hasError: failed(required),
      children: <div className="space-y-5">{required.map(renderField)}</div>,
    },
    ...(optional.length > 0
      ? [
          {
            id: "details",
            title: "Details",
            hint: "Optional. You can add these later.",
            done: true,
            hasError: failed(optional),
            children: <div className="space-y-5">{optional.map(renderField)}</div>,
          },
        ]
      : []),
  ];

  return (
    <form action={action} className="max-w-xl space-y-5" noValidate>
      {state.message ? <Notice>{state.message}</Notice> : null}
      <Wizard
        pending={pending}
        errorSignal={state}
        requirements={requirements}
        submitLabel={id === "" ? `Add ${config.singular}` : "Save changes"}
        pendingLabel="Saving…"
        cancelHref={config.path}
        steps={steps}
      />
    </form>
  );
}

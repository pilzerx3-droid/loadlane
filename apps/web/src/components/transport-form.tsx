"use client";

import { useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  composeFreightCode,
  describeFreightCode,
  EQUIPMENT_LABELS,
  EQUIPMENT_MODES,
  EQUIPMENT_TYPES,
  isEquipmentType,
  parseFreightCode,
  TRANSPORT_MODE_LABELS,
  TRANSPORT_MODES,
} from "@loadlane/shared";
import { Button, Card, FieldMessage, Input, Label, NativeSelect } from "@loadlane/ui";
import { saveTransportAction, type TransportFormState } from "../app/transport-actions";
import {
  addHoursLocal,
  emptyStop,
  type StopValues,
  type TransportFormValues,
} from "../lib/transport-form";
import { Notice } from "./notices";
import { Wizard, type Requirement } from "./wizard";

export interface Option {
  id: string;
  label: string;
  /** For locations: the state, used to suggest the state letters of a freight code. */
  state?: string;
}

const MAX_STOPS = 20;

function Field({
  id,
  label,
  error,
  hint,
  optional,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  hint?: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <Label htmlFor={id}>
        {label}
        {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
      </Label>
      {children}
      {error || hint ? (
        <FieldMessage id={`${id}-message`} invalid={Boolean(error)}>
          {error ?? hint}
        </FieldMessage>
      ) : null}
    </div>
  );
}

/**
 * A folded group of optional fields. The fields stay in the form and are sent either way; the group
 * opens by itself when it already holds a value or an error, so nothing is hidden that matters.
 */
function More({
  title,
  hint,
  open,
  children,
}: {
  title: string;
  hint: string;
  open: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={open} className="group rounded-control border border-dashed border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span>
          <span className="font-display font-semibold">{title}</span>
          <span className="ml-2 text-sm text-muted-foreground">{hint}</span>
        </span>
        <span
          aria-hidden="true"
          className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45"
        >
          +
        </span>
      </summary>
      <div className="space-y-5 px-4 pb-4">{children}</div>
    </details>
  );
}

/** Create or edit a transport with its stops. Times are typed in the time zone of each stop's location. */
export function TransportForm({
  id,
  values,
  customers,
  carriers,
  locations,
  carrierSuggestions = {},
  drivers = [],
}: {
  /** Empty for a new transport. */
  id: string;
  values: TransportFormValues;
  customers: Option[];
  carriers: Option[];
  locations: Option[];
  /** The carrier used last for each customer id, offered when a customer is chosen. */
  carrierSuggestions?: Record<string, string>;
  /** Drivers to choose from (Loadlane Detention); the field is hidden when there are none. */
  drivers?: Option[];
}) {
  const initial: TransportFormState = { values, errors: {} };
  const [state, action, pending] = useActionState(saveTransportAction.bind(null, id), initial);
  const [stops, setStops] = useState<StopValues[]>(state.values.stops);
  const [carrierId, setCarrierId] = useState(state.values.carrierId);
  const [customerId, setCustomerId] = useState(state.values.customerId);
  const [equipment, setEquipment] = useState(state.values.equipment);
  const [mode, setMode] = useState(state.values.transportMode);
  const [freightCode, setFreightCode] = useState(state.values.freightCode);
  const parsedCode = freightCode === "" ? undefined : parseFreightCode(freightCode);
  const modeChoices = isEquipmentType(equipment) ? EQUIPMENT_MODES[equipment] : TRANSPORT_MODES;

  // The state of the first pickup is the usual middle part of the code: offer it when it is missing or differs.
  const pickupState = locations
    .find((place) => place.id === stops[0]?.locationId)
    ?.state?.toUpperCase();
  const modeValue = TRANSPORT_MODES.find((item) => item === mode);
  const suggestedCode =
    isEquipmentType(equipment) && modeValue !== undefined && pickupState !== undefined
      ? composeFreightCode(equipment, pickupState, modeValue)
      : undefined;
  const showSuggestion = suggestedCode !== undefined && suggestedCode !== freightCode.toUpperCase();

  // A code decides equipment and mode. Changing either by hand keeps the state and rebuilds the code.
  const onCode = (value: string) => {
    const upper = value.toUpperCase();
    setFreightCode(upper);
    const parsed = parseFreightCode(upper);
    if (parsed.ok) {
      setEquipment(parsed.equipment);
      setMode(parsed.mode);
    }
  };
  const onEquipment = (value: string) => {
    setEquipment(value);
    const allowed = isEquipmentType(value) ? EQUIPMENT_MODES[value] : TRANSPORT_MODES;
    const nextMode = allowed.some((item) => item === mode) ? mode : "";
    setMode(nextMode);
    rebuildCode(value, nextMode);
  };
  const onMode = (value: string) => {
    setMode(value);
    rebuildCode(equipment, value);
  };
  const rebuildCode = (nextEquipment: string, nextMode: string) => {
    const current = parseFreightCode(freightCode);
    if (!current.ok) return;
    const rebuilt =
      isEquipmentType(nextEquipment) && TRANSPORT_MODES.some((item) => item === nextMode)
        ? composeFreightCode(
            nextEquipment,
            current.state,
            TRANSPORT_MODES.find((item) => item === nextMode) ?? "road",
          )
        : undefined;
    setFreightCode(rebuilt ?? "");
  };
  const [suggested, setSuggested] = useState<string | undefined>(undefined);
  const errors = state.errors;
  const v = state.values;

  const update = (index: number, change: Partial<StopValues>) =>
    setStops((current) =>
      current.map((stop, position) => (position === index ? { ...stop, ...change } : stop)),
    );

  const invalid = (key: string) => (errors[key] ? true : undefined);
  const describedBy = (key: string) => (errors[key] ? `${key}-message` : undefined);

  const stepDone = stops.every(
    (stop) => stop.locationId !== "" && stop.start !== "" && stop.end !== "",
  );
  const requirements: Requirement[] = [
    { label: "customer", done: customerId !== "" },
    ...stops.flatMap((stop, index) => [
      { label: `stop ${index + 1} location`, done: stop.locationId !== "" },
      { label: `stop ${index + 1} times`, done: stop.start !== "" && stop.end !== "" },
    ]),
  ];
  const hasError = (test: (key: string) => boolean) => Object.keys(errors).some(test);

  const orderStep = (
    <Card className="space-y-5 p-5">
      <p className="eyebrow">Required</p>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="customerId" label="Customer" error={errors["customerId"]}>
          <NativeSelect
            id="customerId"
            name="customerId"
            value={customerId}
            onChange={(event) => {
              setCustomerId(event.target.value);
              const suggestion = carrierSuggestions[event.target.value];
              if (suggestion && carrierId === "") {
                setCarrierId(suggestion);
                setSuggested(suggestion);
              }
            }}
            aria-invalid={invalid("customerId")}
            aria-describedby={describedBy("customerId")}
          >
            <option value="">Choose a customer</option>
            {customers.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field
          id="carrierId"
          label="Carrier"
          optional
          error={errors["carrierId"]}
          hint={
            suggested !== undefined && suggested === carrierId
              ? "Suggested: the carrier you used last for this customer. Change it if needed."
              : "Needed before the transport can be assigned."
          }
        >
          <NativeSelect
            id="carrierId"
            name="carrierId"
            value={carrierId}
            onChange={(event) => setCarrierId(event.target.value)}
            aria-invalid={invalid("carrierId")}
            aria-describedby={describedBy("carrierId")}
          >
            <option value="">Not assigned yet</option>
            {carriers.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {drivers.length > 0 ? (
          <Field id="driverId" label="Driver" optional error={errors["driverId"]}>
            <NativeSelect id="driverId" name="driverId" defaultValue={v.driverId}>
              <option value="">Not set</option>
              {drivers.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ) : null}
      </div>
      <More
        title="Reference numbers"
        hint="Customer reference and purchase order"
        open={
          v.customerReference !== "" ||
          v.purchaseOrder !== "" ||
          Boolean(errors["customerReference"] ?? errors["purchaseOrder"])
        }
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            id="customerReference"
            label="Customer reference"
            optional
            error={errors["customerReference"]}
          >
            <Input
              id="customerReference"
              name="customerReference"
              maxLength={80}
              defaultValue={v.customerReference}
              autoComplete="off"
            />
          </Field>
          <Field id="purchaseOrder" label="Purchase order" optional error={errors["purchaseOrder"]}>
            <Input
              id="purchaseOrder"
              name="purchaseOrder"
              maxLength={80}
              defaultValue={v.purchaseOrder}
              autoComplete="off"
            />
          </Field>
        </div>
      </More>
    </Card>
  );

  const freightStep = (
    <More
      title="Freight code and equipment"
      hint="Optional, for example ITTX02"
      open={
        freightCode !== "" ||
        equipment !== "" ||
        mode !== "" ||
        Boolean(errors["freightCode"] ?? errors["equipment"] ?? errors["transportMode"])
      }
    >
      <Field
        id="freightCode"
        label="Freight code"
        optional
        error={
          errors["freightCode"] ?? (parsedCode && !parsedCode.ok ? parsedCode.reason : undefined)
        }
        hint={
          describeFreightCode(freightCode) ??
          "Equipment, US state and mode in one code, for example ITTX02 (ISO tank, Texas, truck). It fills the two fields below."
        }
      >
        <Input
          id="freightCode"
          name="freightCode"
          value={freightCode}
          maxLength={6}
          onChange={(event) => onCode(event.target.value)}
          autoComplete="off"
          className="font-mono uppercase"
          placeholder="ITTX02"
          aria-invalid={invalid("freightCode") ?? (parsedCode && !parsedCode.ok ? true : undefined)}
          aria-describedby="freightCode-message"
        />
      </Field>
      {showSuggestion ? (
        <p className="text-sm">
          The first pickup is in {pickupState}.{" "}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFreightCode(suggestedCode)}
          >
            Use {suggestedCode}
          </Button>
        </p>
      ) : null}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="equipment" label="Equipment" optional error={errors["equipment"]}>
          <NativeSelect
            id="equipment"
            name="equipment"
            value={equipment}
            onChange={(event) => onEquipment(event.target.value)}
          >
            <option value="">Not set</option>
            {EQUIPMENT_TYPES.map((value) => (
              <option key={value} value={value}>
                {EQUIPMENT_LABELS[value]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field id="transportMode" label="Mode" optional error={errors["transportMode"]}>
          <NativeSelect
            id="transportMode"
            name="transportMode"
            value={mode}
            onChange={(event) => onMode(event.target.value)}
          >
            <option value="">Not set</option>
            {modeChoices.map((value) => (
              <option key={value} value={value}>
                {TRANSPORT_MODE_LABELS[value]}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
    </More>
  );

  const stopsStep = (
    <div className="space-y-4">
      {stops.map((stop, index) => {
        const key = (field: string) => `stops.${index}.${field}`;
        return (
          <Card key={index} className="space-y-4 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono text-sm font-semibold">Stop {index + 1}</p>
              {stops.length > 2 ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setStops((current) => current.filter((_, p) => p !== index))}
                >
                  <Trash2 aria-hidden="true" /> Remove
                </Button>
              ) : null}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={key("type")} label="Type" error={errors[key("type")]}>
                <NativeSelect
                  id={key("type")}
                  name={key("type")}
                  value={stop.type}
                  onChange={(event) =>
                    update(index, {
                      type: event.target.value === "delivery" ? "delivery" : "pickup",
                    })
                  }
                >
                  <option value="pickup">Pickup</option>
                  <option value="delivery">Delivery</option>
                </NativeSelect>
              </Field>
              <Field id={key("locationId")} label="Location" error={errors[key("locationId")]}>
                <NativeSelect
                  id={key("locationId")}
                  name={key("locationId")}
                  value={stop.locationId}
                  onChange={(event) => update(index, { locationId: event.target.value })}
                  aria-invalid={invalid(key("locationId"))}
                  aria-describedby={describedBy(key("locationId"))}
                >
                  <option value="">Choose a location</option>
                  {locations.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field
                id={key("start")}
                label="Window starts"
                error={errors[key("start")]}
                hint="Local time at the location."
              >
                <Input
                  id={key("start")}
                  name={key("start")}
                  type="datetime-local"
                  value={stop.start}
                  onChange={(event) => {
                    const start = event.target.value;
                    // Keep the window sensible: move the end along when it would fall before the start.
                    const end =
                      stop.end === "" || stop.end < start ? addHoursLocal(start, 2) : stop.end;
                    update(index, { start, end });
                  }}
                  aria-invalid={invalid(key("start"))}
                  aria-describedby={`${key("start")}-message`}
                />
              </Field>
              <Field id={key("end")} label="Window ends" error={errors[key("end")]}>
                <Input
                  id={key("end")}
                  name={key("end")}
                  type="datetime-local"
                  value={stop.end}
                  onChange={(event) => update(index, { end: event.target.value })}
                  aria-invalid={invalid(key("end"))}
                  aria-describedby={describedBy(key("end"))}
                />
              </Field>
              <Field
                id={key("reference")}
                label="Appointment number"
                optional
                error={errors[key("reference")]}
              >
                <Input
                  id={key("reference")}
                  name={key("reference")}
                  maxLength={80}
                  value={stop.reference}
                  onChange={(event) => update(index, { reference: event.target.value })}
                  autoComplete="off"
                />
              </Field>
            </div>
          </Card>
        );
      })}
      {stops.length < MAX_STOPS ? (
        <Button
          type="button"
          variant="outline"
          onClick={() => setStops((current) => [...current, emptyStop("delivery")])}
        >
          <Plus aria-hidden="true" /> Add stop
        </Button>
      ) : null}
      <p className="text-sm text-muted-foreground">
        The first stop must be a pickup and the last a delivery.
      </p>
    </div>
  );

  const cargoStep = (
    <Card className="space-y-5 p-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="weightLb" label="Weight (lb)" optional error={errors["weightLb"]}>
          <Input
            id="weightLb"
            name="weightLb"
            inputMode="decimal"
            defaultValue={v.weightLb}
            autoComplete="off"
            aria-invalid={invalid("weightLb")}
            aria-describedby={describedBy("weightLb")}
          />
        </Field>
        <Field id="pieces" label="Pieces" optional error={errors["pieces"]}>
          <Input
            id="pieces"
            name="pieces"
            inputMode="numeric"
            defaultValue={v.pieces}
            autoComplete="off"
            aria-invalid={invalid("pieces")}
            aria-describedby={describedBy("pieces")}
          />
        </Field>
      </div>
      <Field id="notes" label="Notes" optional error={errors["notes"]}>
        <textarea
          id="notes"
          name="notes"
          rows={3}
          maxLength={2000}
          defaultValue={v.notes}
          className="w-full rounded-control border border-border bg-card px-3 py-2 text-sm"
        />
      </Field>
    </Card>
  );

  return (
    <form action={action} className="max-w-3xl space-y-6" noValidate>
      {v.quoteId !== "" ? <input type="hidden" name="quoteId" value={v.quoteId} /> : null}
      {v.quoteId !== "" ? (
        <Notice>
          This transport is made from an accepted quote. Add the stops and times; the quote is
          linked when you save.
        </Notice>
      ) : null}
      {state.message ? <Notice>{state.message}</Notice> : null}
      {errors["stops"] ? <Notice>{errors["stops"]}</Notice> : null}
      <Wizard
        pending={pending}
        errorSignal={state}
        requirements={requirements}
        submitLabel={id === "" ? "Create transport" : "Save changes"}
        pendingLabel="Saving…"
        cancelHref={id === "" ? "/transports" : `/transports/${id}`}
        steps={[
          {
            id: "order",
            title: "Order",
            hint: "Who the transport is for, and who hauls it.",
            done: customerId !== "",
            hasError: hasError(
              (key) => !key.startsWith("stops.") && !["weightLb", "pieces", "notes"].includes(key),
            ),
            children: (
              <div className="space-y-5">
                {orderStep}
                {freightStep}
              </div>
            ),
          },
          {
            id: "stops",
            title: "Stops",
            hint: "Where to pick up and deliver, and when. The times are suggested; change them if needed.",
            done: stepDone,
            canFinish: true,
            hasError: hasError((key) => key.startsWith("stops")),
            children: stopsStep,
          },
          {
            id: "cargo",
            title: "Cargo",
            hint: "Optional. Weight, pieces and a note help the carrier.",
            done: true,
            hasError: hasError((key) => ["weightLb", "pieces", "notes"].includes(key)),
            children: cargoStep,
          },
        ]}
      />
    </form>
  );
}

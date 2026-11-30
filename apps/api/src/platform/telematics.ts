// Prepared interface for telematics and electronic logging device (ELD) data (ADR 0026). Nothing is
// connected: no provider, no test system, no mapping. The shape below is what a future adapter would
// deliver; the Detention module would turn it into stop events with a new, separately reviewed source.

export interface TelematicsPosition {
  /** The provider's id for the vehicle, mapped to a Loadlane transport by the adapter. */
  vehicleId: string;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  recordedAt: Date;
}

export interface TelematicsSource {
  /** Positions of a vehicle in a time range, in time order. */
  positions(vehicleId: string, from: Date, to: Date): Promise<TelematicsPosition[]>;
}

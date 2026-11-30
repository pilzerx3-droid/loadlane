import { z } from "zod";

// Reading truck positions from a telematics provider with the carrier's own token (ADR 0029, stage 2).
//
// The Samsara client follows the provider's published documentation of the vehicle locations feed
// (GET /fleet/vehicles/locations/feed, bearer token, cursor in `after`/`endCursor`; fields `time`,
// `latitude`, `longitude`). It is tested against a local stub that answers in that documented shape
// (telematics.test.ts). It has NOT been run against a real Samsara account. Samsara marks this feed as
// the older one and points to its vehicle stats feed; switching is a change inside this class.
// Nothing here guesses: a reading the provider did not send is not made up, and a gap stays a gap.

export type TelematicsRegion = "us" | "eu" | "ca";

export const SAMSARA_BASE_URLS: Record<TelematicsRegion, string> = {
  us: "https://api.samsara.com",
  eu: "https://api.eu.samsara.com",
  ca: "https://api.ca.samsara.com",
};

export interface FeedPosition {
  /** The provider's id of the vehicle. */
  vehicleId: string;
  latitude: number;
  longitude: number;
  recordedAt: Date;
}

export interface FeedPage {
  positions: FeedPosition[];
  /** Where to continue next time. Empty means: keep the cursor you have. */
  endCursor: string;
  /** True when more is available right away; false means wait before asking again. */
  hasNextPage: boolean;
}

export class TelematicsError extends Error {
  constructor(
    readonly code: "unauthorized" | "unavailable" | "bad_answer",
    message: string,
  ) {
    super(message);
  }
}

/** What a provider adapter delivers. */
export interface TelematicsFeed {
  /** Reads the next page of positions after `cursor` (null on the first call). */
  read(options: {
    token: string;
    region: TelematicsRegion;
    cursor: string | null;
  }): Promise<FeedPage>;
}

const feedSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      locations: z.array(
        z.object({
          time: z.string(),
          latitude: z.number(),
          longitude: z.number(),
        }),
      ),
    }),
  ),
  pagination: z.object({ endCursor: z.string(), hasNextPage: z.boolean() }),
});

export class SamsaraFeed implements TelematicsFeed {
  /** `baseUrl` replaces the regional address (tests point it at a local stub). */
  constructor(
    private readonly baseUrl?: string,
    private readonly timeoutMs = 20_000,
  ) {}

  async read(options: {
    token: string;
    region: TelematicsRegion;
    cursor: string | null;
  }): Promise<FeedPage> {
    const base = this.baseUrl ?? SAMSARA_BASE_URLS[options.region];
    const url = new URL("/fleet/vehicles/locations/feed", base);
    if (options.cursor) url.searchParams.set("after", options.cursor);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: { authorization: `Bearer ${options.token}`, accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new TelematicsError("unavailable", "The telematics provider could not be reached.");
    }
    if (response.status === 401 || response.status === 403) {
      throw new TelematicsError(
        "unauthorized",
        "The provider refused the token. Check the token and its permission to read vehicle statistics.",
      );
    }
    if (!response.ok) {
      throw new TelematicsError("unavailable", `The provider answered HTTP ${response.status}.`);
    }
    const parsed = feedSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new TelematicsError(
        "bad_answer",
        "The provider's answer was not in the documented shape.",
      );
    }
    const positions: FeedPosition[] = [];
    for (const vehicle of parsed.data.data) {
      for (const location of vehicle.locations) {
        const recordedAt = new Date(location.time);
        if (Number.isNaN(recordedAt.getTime())) continue; // an unreadable time is dropped, not guessed
        positions.push({
          vehicleId: vehicle.id,
          latitude: location.latitude,
          longitude: location.longitude,
          recordedAt,
        });
      }
    }
    return {
      positions,
      endCursor: parsed.data.pagination.endCursor,
      hasNextPage: parsed.data.pagination.hasNextPage,
    };
  }
}

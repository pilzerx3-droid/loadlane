import { ServiceUnavailableException } from "@nestjs/common";

// Prepared interface for text messages (ADR 0026): a driver link or a warning could be sent by SMS.
// No provider is connected. The only adapter answers 503 with a stable code, and nothing is simulated.

export interface SmsMessage {
  /** E.164 number, for example +15555550123. */
  to: string;
  text: string;
}

export interface SmsProvider {
  /** Whether text messages can be sent at all. */
  readonly configured: boolean;
  send(message: SmsMessage): Promise<{ messageId: string }>;
}

/** Used until a provider such as Twilio is connected and tested. */
export class UnconfiguredSmsProvider implements SmsProvider {
  readonly configured = false;
  send(): Promise<{ messageId: string }> {
    return Promise.reject(
      new ServiceUnavailableException({
        statusCode: 503,
        code: "sms_not_configured",
        message: "Text messages are not set up on this server.",
      }),
    );
  }
}

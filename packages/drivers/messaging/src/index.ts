export const MESSAGING_DRIVER_VERSION = "0.1.0";

export { MessagingDriver, createMessagingDriver } from "./driver.js";
export { NodeSmtpTransport } from "./smtp.js";
export {
  SendTelegramArgsSchema,
  SendWebhookArgsSchema,
  SendEmailArgsSchema,
  type TelegramConfig,
  type SmtpConfig,
  type WebhookConfig,
  type ResolvedMessagingConfig,
  type EmailMessage,
  type EmailSendResult,
  type EmailTransport,
  type MessagingDriverOptions,
  type MessagingChannelStatus,
  type SendTelegramArgs,
  type SendWebhookArgs,
  type SendEmailArgs,
} from "./types.js";

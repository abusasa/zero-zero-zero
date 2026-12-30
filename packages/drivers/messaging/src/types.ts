import { z } from "zod";

export interface TelegramConfig {
  botToken?: string;
  defaultChatId?: string;
  apiBaseUrl?: string;
}

export interface SmtpConfig {
  host?: string;
  port?: number;
  user?: string;
  pass?: string;
  from?: string;
  secure?: boolean;
  requireTls?: boolean;
  rejectUnauthorized?: boolean;
  ehloDomain?: string;
}

export interface WebhookConfig {
  allowDomains?: string[];
  blockDomains?: string[];
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export interface ResolvedMessagingConfig {
  telegram?: TelegramConfig;
  smtp?: SmtpConfig;
  webhook?: WebhookConfig;
}

export interface EmailMessage {
  from: string;
  to: string[];
  subject: string;
  body: string;
  replyTo?: string;
}

export interface EmailSendResult {
  messageId: string;
  accepted: string[];
  response: string;
}

export interface EmailTransport {
  sendMail(message: EmailMessage, signal?: AbortSignal): Promise<EmailSendResult>;
}

export interface MessagingDriverOptions {
  id?: string;
  displayName?: string;
  telegram?: TelegramConfig;
  smtp?: SmtpConfig;
  webhook?: WebhookConfig;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  emailTransport?: EmailTransport;
  getConfig?: () => Promise<ResolvedMessagingConfig> | ResolvedMessagingConfig;
}

export interface MessagingChannelStatus {
  telegram: boolean;
  webhook: boolean;
  email: boolean;
}

const noHeaderBreaks = (value: string): boolean => !/[\r\n\0]/.test(value);

const SafeEmailSchema = z
  .string()
  .trim()
  .email("Must be a valid email address")
  .refine(noHeaderBreaks, "Email address must not contain control or newline characters");

export const SendTelegramArgsSchema = z.object({
  chatId: z.string().trim().min(1).optional(),
  text: z.string().min(1, "Message text is required").max(4096, "Telegram message exceeds 4096 characters"),
  parseMode: z.enum(["HTML", "MarkdownV2", "Markdown"]).optional(),
  disableWebPagePreview: z.boolean().optional(),
  disableNotification: z.boolean().optional(),
});
export type SendTelegramArgs = z.infer<typeof SendTelegramArgsSchema>;

export const SendWebhookArgsSchema = z.object({
  url: z.string().trim().min(1, "Webhook URL is required"),
  payload: z.unknown().refine((val) => val !== undefined, {
    message: "Webhook payload is required",
  }),
  method: z.enum(["POST", "PUT"]).default("POST"),
  headers: z
    .record(
      z.string().refine(noHeaderBreaks, "Header value must not contain newline characters"),
    )
    .optional(),
});
export type SendWebhookArgs = z.infer<typeof SendWebhookArgsSchema>;

export const SendEmailArgsSchema = z.object({
  to: z.union([
    SafeEmailSchema,
    z.array(SafeEmailSchema).min(1, "At least one recipient email is required").max(50),
  ]),
  subject: z
    .string()
    .trim()
    .min(1, "Email subject is required")
    .max(998, "Email subject exceeds RFC 5322 line length limit")
    .refine(noHeaderBreaks, "Email subject must not contain newline characters"),
  body: z.string().min(1, "Email body is required").max(100_000, "Email body exceeds 100KB limit"),
  from: SafeEmailSchema.optional(),
  replyTo: SafeEmailSchema.optional(),
});
export type SendEmailArgs = z.infer<typeof SendEmailArgsSchema>;

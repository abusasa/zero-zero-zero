import { describe, it } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import type { ToolCallRequest, ToolExecutionContext } from "@zzz/shared";
import {
  MessagingDriver,
  NodeSmtpTransport,
  createMessagingDriver,
  type EmailMessage,
  type EmailTransport,
} from "../index.js";

const TEST_CTX: ToolExecutionContext = {
  sessionId: "sess-1",
  taskId: "task-1",
  stepIndex: 0,
};

function makeCall(toolName: string, args: Record<string, unknown>): ToolCallRequest {
  return {
    id: `call-${toolName}`,
    toolName,
    driver: "messaging",
    args,
  };
}

describe("MessagingDriver contract & tools", () => {
  it("lists send_telegram, send_webhook, and send_email as HIGH risk mutating tools with preview", async () => {
    const driver = createMessagingDriver();
    assert.equal(driver.category, "messaging");
    assert.equal(await driver.isAvailable(), true);

    const tools = await driver.listTools();
    assert.equal(tools.length, 3);
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, ["send_email", "send_telegram", "send_webhook"]);

    for (const tool of tools) {
      assert.equal(tool.driver, "messaging");
      assert.equal(tool.defaultRisk, "HIGH");
      assert.equal(tool.mutating, true);
      assert.equal(tool.supportsPreview, true);
    }
  });

  it("reports per-channel configuration status", async () => {
    const driver = new MessagingDriver({
      telegram: { botToken: "123:test-token", defaultChatId: "999" },
      smtp: { host: "smtp.example.com", port: 587, from: "bot@example.com" },
    });
    const status = await driver.getChannelStatus();
    assert.deepEqual(status, { telegram: true, webhook: true, email: true });
  });
});

describe("send_telegram", () => {
  it("generates preview with chatId and full message text without exposing botToken", async () => {
    const driver = new MessagingDriver({
      telegram: {
        botToken: "999999:SUPER_SECRET_BOT_TOKEN",
        defaultChatId: "-100123456",
      },
    });

    const preview = await driver.preview(
      makeCall("send_telegram", {
        text: "Deployment finished cleanly.",
        parseMode: "HTML",
      }),
    );

    assert.ok(preview);
    assert.equal(preview.details.chatId, "-100123456");
    assert.equal(preview.details.text, "Deployment finished cleanly.");
    assert.equal(preview.details.parseMode, "HTML");
    assert.ok(!JSON.stringify(preview).includes("SUPER_SECRET_BOT_TOKEN"));
  });

  it("calls Telegram Bot API sendMessage with expected URL and JSON body", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          ok: true,
          result: { message_id: 42, date: 1735600000, chat: { id: 777 } },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const driver = new MessagingDriver({
      telegram: {
        botToken: "12345:TEST_TOKEN",
        defaultChatId: "777",
      },
      fetchImpl: mockFetch,
    });

    const result = await driver.execute(
      makeCall("send_telegram", {
        text: "Hello from ZZZ",
        disableNotification: true,
      }),
      TEST_CTX,
    );

    assert.equal(result.ok, true);
    assert.equal(result.untrustedContent, false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, "https://api.telegram.org/bot12345%3ATEST_TOKEN/sendMessage");
    assert.equal(calls[0]?.init?.method, "POST");
    const parsedBody = JSON.parse(String(calls[0]?.init?.body)) as Record<string, unknown>;
    assert.deepEqual(parsedBody, {
      chat_id: "777",
      text: "Hello from ZZZ",
      disable_notification: true,
    });
    assert.deepEqual(result.output, {
      ok: true,
      chatId: 777,
      messageId: 42,
      date: 1735600000,
    });
  });

  it("redacts botToken on network error and fails cleanly on validation errors", async () => {
    const mockFetch: typeof fetch = async () => {
      throw new Error("Connection failed to https://api.telegram.org/bot12345:SECRET/sendMessage");
    };

    const driver = new MessagingDriver({
      telegram: { botToken: "12345:SECRET", defaultChatId: "777" },
      fetchImpl: mockFetch,
    });

    const invalid = await driver.execute(makeCall("send_telegram", { text: "" }), TEST_CTX);
    assert.equal(invalid.ok, false);
    assert.match(invalid.error ?? "", /Validation error/);

    const failed = await driver.execute(makeCall("send_telegram", { text: "ping" }), TEST_CTX);
    assert.equal(failed.ok, false);
    assert.ok(failed.error);
    assert.ok(!failed.error.includes("12345:SECRET"));
    assert.ok(failed.error.includes("[REDACTED]"));
  });
});

describe("send_webhook", () => {
  it("generates preview showing targetUrl and payload summary", async () => {
    const driver = new MessagingDriver();
    const preview = await driver.preview(
      makeCall("send_webhook", {
        url: "https://hooks.example.com/events",
        payload: { event: "task.done", ok: true },
      }),
    );

    assert.ok(preview);
    assert.equal(preview.targetUrl, "https://hooks.example.com/events");
    assert.equal(preview.details.url, "https://hooks.example.com/events");
    assert.ok(preview.details.payloadSummary?.includes("task.done"));
  });

  it("blocks private, loopback, metadata, and non-HTTP URLs against SSRF", async () => {
    let fetchCalled = false;
    const mockFetch: typeof fetch = async () => {
      fetchCalled = true;
      return new Response("should not happen", { status: 200 });
    };

    const driver = new MessagingDriver({
      fetchImpl: mockFetch,
      webhook: { blockDomains: ["evil.example.org"] },
    });

    const blockedUrls = [
      "http://localhost:3000/hook",
      "http://127.0.0.1:8080/hook",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/internal",
      "http://192.168.1.10/admin",
      "http://[::1]/hook",
      "file:///etc/passwd",
      "https://sub.evil.example.org/hook",
    ];

    for (const url of blockedUrls) {
      const result = await driver.execute(
        makeCall("send_webhook", { url, payload: { test: 1 } }),
        TEST_CTX,
      );
      assert.equal(result.ok, false, `Expected ${url} to be blocked`);
      assert.ok(result.error);
    }
    assert.equal(fetchCalled, false, "fetch must never be invoked for SSRF-blocked URLs");
  });

  it("blocks 3xx redirects and posts JSON cleanly to public URLs", async () => {
    const requests: Array<{ url: string; method?: string; body?: string }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      requests.push({ url, method: init?.method, body: String(init?.body ?? "") });
      if (url.includes("redirect")) {
        return new Response("", {
          status: 302,
          headers: { Location: "http://127.0.0.1/secret" },
        });
      }
      return new Response(JSON.stringify({ received: true }), {
        status: 200,
        statusText: "OK",
      });
    };

    const driver = new MessagingDriver({ fetchImpl: mockFetch });

    const redirectRes = await driver.execute(
      makeCall("send_webhook", {
        url: "https://hooks.example.com/redirect",
        payload: { a: 1 },
      }),
      TEST_CTX,
    );
    assert.equal(redirectRes.ok, false);
    assert.match(redirectRes.error ?? "", /redirect/i);

    const okRes = await driver.execute(
      makeCall("send_webhook", {
        url: "https://hooks.example.com/notify",
        payload: { status: "green", count: 3 },
      }),
      TEST_CTX,
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.untrustedContent, true);
    assert.equal(okRes.sourceUrl, "https://hooks.example.com/notify");
    assert.equal(requests[1]?.method, "POST");
    assert.deepEqual(JSON.parse(requests[1]?.body ?? "{}"), { status: "green", count: 3 });
  });
});

describe("send_email", () => {
  it("generates preview with from, to, subject, and body, and sends via injected transport", async () => {
    const sent: EmailMessage[] = [];
    const mockTransport: EmailTransport = {
      async sendMail(message) {
        sent.push(message);
        return {
          messageId: "<msg-1@example.com>",
          accepted: message.to,
          response: "250 2.0.0 OK",
        };
      },
    };

    const driver = new MessagingDriver({
      smtp: { from: "agent@example.com" },
      emailTransport: mockTransport,
    });

    const call = makeCall("send_email", {
      to: ["alice@example.com", "bob@example.com"],
      subject: "Weekly Summary",
      body: "All checks passed.",
    });

    const preview = await driver.preview(call);
    assert.ok(preview);
    assert.equal(preview.details.from, "agent@example.com");
    assert.equal(preview.details.to, "alice@example.com, bob@example.com");
    assert.equal(preview.details.subject, "Weekly Summary");
    assert.equal(preview.details.body, "All checks passed.");

    const result = await driver.execute(call, TEST_CTX);
    assert.equal(result.ok, true);
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0]?.to, ["alice@example.com", "bob@example.com"]);
    assert.equal(sent[0]?.from, "agent@example.com");
  });

  it("rejects invalid email addresses and CRLF header injection attempts", async () => {
    const driver = new MessagingDriver({
      smtp: { from: "agent@example.com" },
      emailTransport: {
        async sendMail() {
          throw new Error("Should not send");
        },
      },
    });

    const badEmail = await driver.execute(
      makeCall("send_email", {
        to: "not-an-email",
        subject: "Test",
        body: "Body",
      }),
      TEST_CTX,
    );
    assert.equal(badEmail.ok, false);
    assert.match(badEmail.error ?? "", /Validation error/);

    const injectedSubject = await driver.execute(
      makeCall("send_email", {
        to: "alice@example.com",
        subject: "Hello\r\nBcc: attacker@evil.com",
        body: "Body",
      }),
      TEST_CTX,
    );
    assert.equal(injectedSubject.ok, false);
    assert.match(injectedSubject.error ?? "", /Validation error/);
  });

  it("sends plain-text email via NodeSmtpTransport against a local mock SMTP server", async () => {
    const receivedCommands: string[] = [];
    let receivedData = "";

    const server = net.createServer((socket) => {
      let inDataMode = false;
      let buffer = "";
      socket.write("220 mock.smtp.local ESMTP Ready\r\n");

      socket.on("data", (chunk) => {
        buffer += chunk.toString("utf8");
        if (inDataMode) {
          const endIdx = buffer.indexOf("\r\n.\r\n");
          if (endIdx !== -1) {
            receivedData = buffer.slice(0, endIdx);
            buffer = buffer.slice(endIdx + 5);
            inDataMode = false;
            socket.write("250 2.0.0 Queued as MOCK123\r\n");
          }
          return;
        }

        while (buffer.includes("\r\n")) {
          const idx = buffer.indexOf("\r\n");
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          receivedCommands.push(line);

          if (line.startsWith("EHLO ")) {
            socket.write("250-mock.smtp.local\r\n250 AUTH PLAIN LOGIN\r\n");
          } else if (line.startsWith("AUTH PLAIN ")) {
            socket.write("235 2.7.0 Authentication successful\r\n");
          } else if (line.startsWith("MAIL FROM:")) {
            socket.write("250 2.1.0 OK\r\n");
          } else if (line.startsWith("RCPT TO:")) {
            socket.write("250 2.1.5 OK\r\n");
          } else if (line === "DATA") {
            inDataMode = true;
            socket.write("354 Start mail input\r\n");
            break;
          } else if (line === "QUIT") {
            socket.write("221 2.0.0 Bye\r\n");
            socket.end();
          } else {
            socket.write("500 Unrecognized command\r\n");
          }
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");

    try {
      const transport = new NodeSmtpTransport(
        {
          host: "127.0.0.1",
          port: address.port,
          user: "sender@example.com",
          pass: "secret-pass",
          from: "sender@example.com",
          secure: false,
          requireTls: false,
        },
        5000,
      );

      const res = await transport.sendMail({
        from: "sender@example.com",
        to: ["recipient@example.com"],
        subject: "SMTP Dot Stuffing Test",
        body: "Line one\n.Dot leading line\nLine three",
      });

      assert.deepEqual(res.accepted, ["recipient@example.com"]);
      assert.match(res.response, /250 2\.0\.0 Queued/);
      assert.ok(receivedCommands.some((c) => c.startsWith("AUTH PLAIN ")));
      assert.ok(receivedCommands.includes("MAIL FROM:<sender@example.com>"));
      assert.ok(receivedCommands.includes("RCPT TO:<recipient@example.com>"));
      assert.ok(receivedData.includes("Subject: SMTP Dot Stuffing Test"));
      assert.ok(receivedData.includes("\r\n..Dot leading line\r\n"));
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

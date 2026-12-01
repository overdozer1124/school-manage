import { createServer, type Server, type Socket } from "node:net";
import { afterAll, describe, expect, it } from "vitest";
import { loadLagAlertConfig } from "../src/alerts/lag.js";
import { createSmtpMailer, loadSmtpConfig } from "../src/alerts/mail.js";

// Alert mail (Issue #135): the configuration is read from the
// environment only, and the SMTP send is exercised against a fake
// server on loopback — no real server, no real address anywhere.

describe("loadSmtpConfig", () => {
  it("is undefined without a host or a destination", () => {
    expect(loadSmtpConfig({})).toBeUndefined();
    expect(loadSmtpConfig({ SMTP_HOST: "smtp.example.test" })).toBeUndefined();
    expect(loadSmtpConfig({ ALERT_EMAIL_TO: "ops@example.test" })).toBeUndefined();
  });

  it("defaults the port and sender from the shape of the setup", () => {
    const starttls = loadSmtpConfig({
      SMTP_HOST: "smtp.example.test",
      ALERT_EMAIL_TO: "ops@example.test",
    });
    expect(starttls?.port).toBe(587);
    expect(starttls?.secure).toBe("starttls");
    expect(starttls?.from).toBe("ops@example.test");

    const tls = loadSmtpConfig({
      SMTP_HOST: "smtp.example.test",
      ALERT_EMAIL_TO: "ops@example.test",
      SMTP_SECURE: "tls",
      SMTP_USER: "alerts@example.test",
      SMTP_PASSWORD: "not-a-real-password",
    });
    expect(tls?.port).toBe(465);
    expect(tls?.secure).toBe("tls");
    expect(tls?.pass).toBe("not-a-real-password");
    expect(tls?.from).toBe("alerts@example.test");

    const plain = loadSmtpConfig({
      SMTP_HOST: "smtp.example.test",
      ALERT_EMAIL_TO: "ops@example.test",
      SMTP_SECURE: "plain",
    });
    expect(plain?.port).toBe(587);
    expect(plain?.secure).toBe("plain");
  });
});

describe("loadLagAlertConfig", () => {
  it("defaults to 30 minutes and 60 seconds", () => {
    expect(loadLagAlertConfig({})).toEqual({ thresholdMs: 30 * 60_000, intervalMs: 60_000 });
  });

  it("reads the overrides and ignores unusable values", () => {
    expect(
      loadLagAlertConfig({ ALERT_LAG_THRESHOLD_MINUTES: "10", ALERT_CHECK_INTERVAL_SECONDS: "5" }),
    ).toEqual({ thresholdMs: 10 * 60_000, intervalMs: 5_000 });
    expect(
      loadLagAlertConfig({
        ALERT_LAG_THRESHOLD_MINUTES: "soon",
        ALERT_CHECK_INTERVAL_SECONDS: "0",
      }),
    ).toEqual({ thresholdMs: 30 * 60_000, intervalMs: 60_000 });
  });
});

interface FakeSmtp {
  port: number;
  messages: string[];
  /** Every command line received outside the DATA payload. */
  commands: string[];
  close(): Promise<void>;
}

function startFakeSmtp(): Promise<FakeSmtp> {
  const messages: string[] = [];
  const commands: string[] = [];
  const server: Server = createServer((socket: Socket) => {
    // A real server tolerates a client that hangs up abruptly (the
    // mailer destroys its socket after QUIT); without this handler
    // the reset surfaces as an unhandled error in the test process.
    socket.on("error", () => {});
    socket.write("220 fake ESMTP\r\n");
    let buffer = "";
    let dataLines: string[] | null = null;
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let end = buffer.indexOf("\r\n");
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (dataLines === null) commands.push(line);
        if (dataLines !== null) {
          if (line === ".") {
            messages.push(dataLines.join("\r\n"));
            dataLines = null;
            socket.write("250 queued\r\n");
          } else {
            dataLines.push(line);
          }
        } else if (line.startsWith("EHLO")) {
          socket.write("250-fake\r\n250 AUTH PLAIN LOGIN\r\n");
        } else if (line.startsWith("AUTH PLAIN")) {
          socket.write("235 authenticated\r\n");
        } else if (line.startsWith("MAIL FROM")) {
          socket.write("250 ok\r\n");
        } else if (line.startsWith("RCPT TO")) {
          socket.write("250 ok\r\n");
        } else if (line === "DATA") {
          dataLines = [];
          socket.write("354 go ahead\r\n");
        } else if (line === "QUIT") {
          socket.write("221 bye\r\n");
          socket.end();
        } else {
          socket.write("250 ok\r\n");
        }
        end = buffer.indexOf("\r\n");
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no smtp address");
      resolve({
        port: address.port,
        messages,
        commands,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe("createSmtpMailer against a fake server", () => {
  let smtp: FakeSmtp;

  afterAll(async () => {
    await smtp.close();
  });

  it("delivers the message with its subject and body intact", async () => {
    smtp = await startFakeSmtp();
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: smtp.port,
      secure: "plain",
      user: "alerts@example.test",
      pass: "not-a-real-password",
      from: "alerts@example.test",
      to: "ops@example.test",
    });
    await mailer.send({
      subject: "[school-manage] 変更の配送が滞っています（schedule）",
      text: "配送を待っている変更: 3 件",
    });
    expect(smtp.messages).toHaveLength(1);
    const raw = smtp.messages[0] as string;
    expect(raw).toContain("From: alerts@example.test");
    expect(raw).toContain("To: ops@example.test");
    // The Japanese subject travels as an RFC 2047 encoded-word and
    // the body as base64; both decode back to the original text.
    const subjectMatch = /Subject: =\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/.exec(raw);
    expect(subjectMatch).not.toBeNull();
    expect(Buffer.from(subjectMatch?.[1] as string, "base64").toString("utf8")).toBe(
      "[school-manage] 変更の配送が滞っています（schedule）",
    );
    const body = raw.split("\r\n\r\n")[1] as string;
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")).toContain(
      "配送を待っている変更: 3 件",
    );
    // "plain" mode never authenticates, even with a user configured:
    // it is for unauthenticated internal relays only, and credentials
    // are never sent unencrypted.
    expect(smtp.commands.some((line) => line.startsWith("AUTH"))).toBe(false);
  });

  it("fails without sending AUTH when STARTTLS is required but not offered", async () => {
    // The fake server never advertises STARTTLS in its EHLO reply.
    const commandsBefore = smtp.commands.length;
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: smtp.port,
      secure: "starttls",
      user: "alerts@example.test",
      pass: "not-a-real-password",
      from: "alerts@example.test",
      to: "ops@example.test",
    });
    await expect(mailer.send({ subject: "s", text: "t" })).rejects.toThrow(/STARTTLS/);
    const sent = smtp.commands.slice(commandsBefore);
    expect(sent.some((line) => line.startsWith("AUTH"))).toBe(false);
    expect(sent.some((line) => line.startsWith("MAIL FROM"))).toBe(false);
    expect(smtp.messages).toHaveLength(1);
  });

  it("rejects when the server cannot be reached, so the caller can log and carry on", async () => {
    const mailer = createSmtpMailer({
      host: "127.0.0.1",
      port: 1,
      secure: "plain",
      from: "alerts@example.test",
      to: "ops@example.test",
    });
    await expect(mailer.send({ subject: "s", text: "t" })).rejects.toThrow();
  });
});

import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

/**
 * The operator alert mail (Issue #135, DESIGN-INTEGRATION 8-3-3):
 * how the platform tells the operator, by mail, that change
 * delivery is stuck. Configuration is entirely from the
 * environment — SMTP_HOST and ALERT_EMAIL_TO are the minimum; see
 * docs/ENVIRONMENT.md for the whole set. Values are never logged
 * and never stored: the password is used only inside the SMTP
 * dialogue.
 *
 * The send is a small hand-rolled SMTP client over node:net /
 * node:tls, so the platform gains no dependency for one message
 * shape. Sending is best-effort by design: send() rejects on any
 * failure and the caller (the lag monitor) catches it — a broken
 * mail route must never stop the service (the Issue's rule).
 */
export interface MailMessage {
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export interface SmtpConfig {
  host: string;
  port: number;
  /** Direct TLS from the first byte (the port-465 style). */
  secure: boolean;
  /** Upgrade a plain connection with STARTTLS when the server
   *  offers it (the port-587 style). Ignored when secure. */
  startTls: boolean;
  user?: string;
  pass?: string;
  from: string;
  to: string;
}

export function loadSmtpConfig(env: NodeJS.ProcessEnv = process.env): SmtpConfig | undefined {
  const host = env.SMTP_HOST || undefined;
  const to = env.ALERT_EMAIL_TO || undefined;
  // Without a server or a destination there is nowhere to send:
  // the monitor then falls back to logging its alerts.
  if (!host || !to) return undefined;
  const secure = env.SMTP_SECURE === "true" || env.SMTP_SECURE === "1";
  const parsedPort = Number(env.SMTP_PORT);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : secure ? 465 : 587;
  const user = env.SMTP_USER || undefined;
  const pass = env.SMTP_PASS || undefined;
  return {
    host,
    port,
    secure,
    startTls: !secure && env.SMTP_STARTTLS !== "false" && env.SMTP_STARTTLS !== "0",
    ...(user ? { user } : {}),
    ...(pass ? { pass } : {}),
    // Alerts are sent to the operator; with no explicit sender the
    // login account — or, without one, the operator's own address —
    // is the sender, which is how small alert setups usually run.
    from: env.SMTP_FROM || user || to,
    to,
  };
}

/** A configured mailer, or undefined when mail is not configured. */
export function loadAlertMailer(env: NodeJS.ProcessEnv = process.env): Mailer | undefined {
  const config = loadSmtpConfig(env);
  return config ? createSmtpMailer(config) : undefined;
}

export function createSmtpMailer(config: SmtpConfig): Mailer {
  return {
    send: (message) => sendSmtp(config, message),
  };
}

const SMTP_TIMEOUT_MS = 15_000;

interface LineReader {
  readLine(): Promise<string>;
}

function createLineReader(socket: Socket): LineReader {
  let buffer = "";
  const lines: string[] = [];
  const waiters: Array<{
    resolve: (line: string) => void;
    reject: (error: Error) => void;
  }> = [];
  let failure: Error | null = null;
  const fail = (error: Error) => {
    if (!failure) failure = error;
    for (const waiter of waiters.splice(0)) waiter.reject(failure);
  };
  socket.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let end = buffer.indexOf("\r\n");
    while (end >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(line);
      else lines.push(line);
      end = buffer.indexOf("\r\n");
    }
  });
  socket.on("error", fail);
  socket.on("close", () => fail(new Error("SMTP connection closed")));
  return {
    readLine() {
      const line = lines.shift();
      if (line !== undefined) return Promise.resolve(line);
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
  };
}

interface SmtpReply {
  code: number;
  /** The reply's text lines, without the numeric code. */
  lines: string[];
}

async function readReply(reader: LineReader): Promise<SmtpReply> {
  const lines: string[] = [];
  for (;;) {
    const line = await reader.readLine();
    const match = /^(\d{3})([ -]?)(.*)$/.exec(line);
    if (!match) throw new Error("unexpected SMTP reply");
    lines.push(match[3] as string);
    // "250-text" continues the reply; "250 text" (or a bare "250")
    // ends it.
    if (match[2] !== "-") return { code: Number(match[1]), lines };
  }
}

function expectCode(reply: SmtpReply, ...codes: number[]): SmtpReply {
  if (!codes.includes(reply.code)) {
    throw new Error(`SMTP refused with ${reply.code}`);
  }
  return reply;
}

/** RFC 2047 encoded-word for a header value with non-ASCII text. */
function encodeHeader(value: string): string {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function buildMessage(config: SmtpConfig, message: MailMessage): string {
  const headers = [
    `From: ${config.from}`,
    `To: ${config.to}`,
    `Subject: ${encodeHeader(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(message.text, "utf8").toString("base64");
  const wrapped = body.replace(/.{1,76}/g, "$&\r\n").trimEnd();
  return `${headers.join("\r\n")}\r\n\r\n${wrapped}\r\n`;
}

async function sendSmtp(config: SmtpConfig, message: MailMessage): Promise<void> {
  let socket: Socket = config.secure
    ? tlsConnect({ host: config.host, port: config.port, servername: config.host })
    : netConnect({ host: config.host, port: config.port });
  let reader = createLineReader(socket);
  const command = async (line: string, ...codes: number[]) => {
    socket.write(`${line}\r\n`);
    return expectCode(await readReply(reader), ...codes);
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("SMTP timed out")), SMTP_TIMEOUT_MS);
      timer.unref();
      const done = () => {
        clearTimeout(timer);
        resolve();
      };
      if (config.secure) {
        socket.once("secureConnect", done);
      } else {
        socket.once("connect", done);
      }
      socket.once("error", reject);
    });
    expectCode(await readReply(reader), 220);
    let ehlo = await command(`EHLO ${config.host}`, 250);
    if (!config.secure && config.startTls && ehlo.lines.some((l) => l.includes("STARTTLS"))) {
      await command("STARTTLS", 220);
      const upgraded = tlsConnect({ socket, servername: config.host });
      await new Promise<void>((resolve, reject) => {
        upgraded.once("secureConnect", () => resolve());
        upgraded.once("error", reject);
      });
      socket = upgraded;
      reader = createLineReader(socket);
      ehlo = await command(`EHLO ${config.host}`, 250);
    }
    if (config.user) {
      const pass = config.pass ?? "";
      const plain = Buffer.from(`\0${config.user}\0${pass}`, "utf8").toString("base64");
      if (ehlo.lines.some((l) => l.includes("PLAIN"))) {
        await command(`AUTH PLAIN ${plain}`, 235);
      } else {
        await command("AUTH LOGIN", 334);
        await command(Buffer.from(config.user, "utf8").toString("base64"), 334);
        await command(Buffer.from(pass, "utf8").toString("base64"), 235);
      }
    }
    await command(`MAIL FROM:<${config.from}>`, 250);
    await command(`RCPT TO:<${config.to}>`, 250, 251);
    await command("DATA", 354);
    socket.write(`${buildMessage(config, message)}.\r\n`);
    expectCode(await readReply(reader), 250);
    socket.write("QUIT\r\n");
  } finally {
    socket.destroy();
  }
}

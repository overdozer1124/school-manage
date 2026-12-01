/* eslint-disable no-undef -- standalone Node script; process/console/Buffer are Node globals (same pattern as deploy/ecosystem.config.cjs). */
// バックアップ失敗の通知メールを送る（Issue #134）
//
// backup-db.sh が失敗したときに呼ぶ。外部パッケージは使わず、Node の
// 標準ライブラリだけで SMTP を話す（本番の VPS には Node が常にあるため）。
// Issue #135（監視）の通知も、同じ SMTP_* の名前で送る想定。共通化の
// 余地は PR 本文に書いた。
//
// 環境変数:
//   BACKUP_NOTIFY_TO   宛先（カンマ区切りで複数可）
//   BACKUP_FAILURE_MESSAGE  失敗の内容（backup-db.sh が渡す）
//   BACKUP_FAILURE_WHEN     失敗した実行の日時（backup-db.sh が渡す）
//   SMTP_HOST / SMTP_PORT（既定 587）
//   SMTP_SECURE  tls（暗黙 TLS、465）/ starttls（既定、587）/ plain（平文）
//   SMTP_USER / SMTP_PASSWORD  認証（両方ある場合だけ AUTH を行う。
//     ただし plain のときは認証情報を平文で流さないため、設定があっても
//     AUTH は行わない。plain は認証なしの社内リレー専用）
//   SMTP_FROM    送信元（未設定なら SMTP_USER）
import net from "node:net";
import os from "node:os";
import tls from "node:tls";

const to = (process.env.BACKUP_NOTIFY_TO || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const host = process.env.SMTP_HOST || "";
const port = Number(process.env.SMTP_PORT || 587);
const secure = (process.env.SMTP_SECURE || "starttls").toLowerCase();
const user = process.env.SMTP_USER || "";
const password = process.env.SMTP_PASSWORD || "";
const from = process.env.SMTP_FROM || user;
const failureMessage = process.env.BACKUP_FAILURE_MESSAGE || "（内容不明）";
const failureWhen = process.env.BACKUP_FAILURE_WHEN || new Date().toISOString();
const hostname = os.hostname();

if (to.length === 0 || !host || !from) {
  console.error(
    "[notify] BACKUP_NOTIFY_TO / SMTP_HOST / SMTP_FROM（または SMTP_USER）が未設定のため送れません",
  );
  process.exit(1);
}

const subjectText = `[school-manage] バックアップ失敗（${hostname}）`;
const subject = `=?UTF-8?B?${Buffer.from(subjectText, "utf8").toString("base64")}?=`;
const body = [
  "school-manage の DB バックアップが失敗しました。",
  "",
  `ホスト: ${hostname}`,
  `実行: ${failureWhen}`,
  `内容: ${failureMessage}`,
  "",
  "VPS のログ（/var/log/school-manage-backup.log）を確認してください。",
  "手順は school-manage の docs/DEPLOY.md 9 章です。",
].join("\r\n");

const TIMEOUT_MS = 30_000;

function connect() {
  return new Promise((resolve, reject) => {
    const socket =
      secure === "tls"
        ? tls.connect({ host, port, servername: host })
        : net.connect({ host, port });
    socket.setTimeout(TIMEOUT_MS, () => {
      socket.destroy(new Error("SMTP の応答がタイムアウトしました"));
    });
    socket.once("error", reject);
    socket.once(secure === "tls" ? "secureConnect" : "connect", () => resolve(socket));
  });
}

// 応答（複数行対応）を1つ読む。行バッファ方式の小さなリーダー。
function makeReader(socket) {
  let buffer = "";
  const waiters = [];
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let idx;
    while ((idx = buffer.indexOf("\r\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const w = waiters[i];
        w.lines.push(line);
        if (/^\d{3} /.test(line)) {
          waiters.splice(i, 1);
          w.resolve(w.lines);
        }
      }
    }
  });
  socket.on("error", (err) => {
    while (waiters.length) waiters.shift().reject(err);
  });
  return () => new Promise((resolve, reject) => waiters.push({ lines: [], resolve, reject }));
}

function expect(lines, codes, what) {
  const code = Number(lines[lines.length - 1].slice(0, 3));
  if (!codes.includes(code)) {
    throw new Error(`${what} に失敗しました: ${lines.join(" / ")}`);
  }
  return lines;
}

async function main() {
  let socket = await connect();
  let read = makeReader(socket);
  const send = (line) => socket.write(`${line}\r\n`);

  expect(await read(), [220], "接続");
  send(`EHLO ${hostname}`);
  let ehlo = expect(await read(), [250], "EHLO");

  if (secure === "starttls") {
    if (!ehlo.some((l) => l.includes("STARTTLS"))) {
      throw new Error("SMTP サーバーが STARTTLS に対応していません");
    }
    send("STARTTLS");
    expect(await read(), [220], "STARTTLS");
    socket.removeAllListeners("data");
    socket = await new Promise((resolve, reject) => {
      const upgraded = tls.connect({ socket, servername: host }, () => resolve(upgraded));
      upgraded.once("error", reject);
    });
    read = makeReader(socket);
    send(`EHLO ${hostname}`);
    ehlo = expect(await read(), [250], "EHLO（TLS 後）");
  }

  // plain のときは AUTH しない（認証情報が平文で流れるため。社内リレー専用）
  if (secure !== "plain" && user && password) {
    if (ehlo.some((l) => l.includes("PLAIN"))) {
      const token = Buffer.from(`\0${user}\0${password}`, "utf8").toString("base64");
      send(`AUTH PLAIN ${token}`);
      expect(await read(), [235], "認証（PLAIN）");
    } else if (ehlo.some((l) => l.includes("LOGIN"))) {
      send("AUTH LOGIN");
      expect(await read(), [334], "認証（LOGIN 開始）");
      send(Buffer.from(user, "utf8").toString("base64"));
      expect(await read(), [334], "認証（ユーザー名）");
      send(Buffer.from(password, "utf8").toString("base64"));
      expect(await read(), [235], "認証（パスワード）");
    } else {
      throw new Error("SMTP サーバーが PLAIN / LOGIN 認証に対応していません");
    }
  }

  send(`MAIL FROM:<${from}>`);
  expect(await read(), [250], "MAIL FROM");
  for (const rcpt of to) {
    send(`RCPT TO:<${rcpt}>`);
    expect(await read(), [250, 251], "RCPT TO");
  }
  send("DATA");
  expect(await read(), [354], "DATA");
  const message = [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body.replace(/^\./gm, ".."),
    ".",
  ].join("\r\n");
  socket.write(`${message}\r\n`);
  expect(await read(), [250], "本文の送信");
  send("QUIT");
  await read().catch(() => []);
  socket.end();
  console.log(`[notify] 失敗通知を送りました: ${to.join(", ")}`);
}

main().catch((err) => {
  console.error(`[notify] 送信に失敗しました: ${err.message}`);
  process.exit(1);
});

import { SCHOOL_TYPE_LABELS } from "@school-manage/calendar-types";
import { SetupError } from "../db/setup.js";
import { createSetupRunnerFromEnv } from "../db/runtime.js";

/**
 * Shared runner for the operator setup commands (Issue #127). The
 * commands run on the server with PLATFORM_DATABASE_URL set; pending
 * migrations are applied first, so a truly empty database is a valid
 * starting point. Nothing secret is ever printed: the commands create
 * no password and no token, and an unexpected error's message is
 * redacted before it reaches the terminal in case it embeds the
 * connection string.
 */

function parseFlags(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!key?.startsWith("--") || value === undefined) {
      throw new SetupError("引数は --名前 値 の形で指定してください");
    }
    flags.set(key.slice(2), value);
  }
  return flags;
}

function required(flags: Map<string, string>, name: string): string {
  const value = flags.get(name);
  if (!value) throw new SetupError(`--${name} を指定してください`);
  return value;
}

function redact(message: string): string {
  let out = message;
  for (const url of [process.env.PLATFORM_DATABASE_URL, process.env.TIMETABLE_DATABASE_URL]) {
    if (url) out = out.split(url).join("(接続文字列)");
  }
  return out.replace(/postgres(ql)?:\/\/\S+/g, "(接続文字列)");
}

/**
 * A failed query's own message lists its parameters — emails, and in
 * the timetable migration password hashes too — so only the database's
 * reason underneath is shown.
 */
function safeMessage(err: Error): string {
  if (!err.message.startsWith("Failed query")) return redact(err.message);
  return err.cause instanceof Error
    ? `データベースの処理に失敗しました（${redact(err.cause.message)}）`
    : "データベースの処理に失敗しました";
}

type SetupKind = "school" | "platform-admin" | "school-type" | "school-masters" | "register-school";

async function main(kind: SetupKind): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));
  const runner = createSetupRunnerFromEnv();
  try {
    if (kind === "school") {
      const adminName = flags.get("admin-name");
      const plan = flags.get("plan");
      const result = await runner.setupSchool({
        slug: required(flags, "slug"),
        schoolName: required(flags, "name"),
        adminEmail: required(flags, "admin-email"),
        schoolType: required(flags, "school-type"),
        ...(adminName !== undefined ? { adminName } : {}),
        ...(plan !== undefined ? { plan } : {}),
      });
      console.log("学校を作成しました。");
      console.log(`  school_id: ${result.schoolId}`);
      console.log(`  slug: ${result.slug}`);
      console.log(`  名前: ${result.schoolName}`);
      console.log(`  校種: ${SCHOOL_TYPE_LABELS[result.schoolType]}`);
      console.log(`  管理者: ${result.adminEmail}（person_id: ${result.adminPersonId}）`);
      console.log(`  行事予定の契約: schedule / plan=${result.plan} / active`);
      console.log(`  時間割の契約: timetable / plan=${result.plan} / active`);
      console.log("  管理者の役割: schedule=Admin / timetable=Admin");
      console.log(
        "ログイン: 管理者は、登録したメールアドレスの Google アカウントで Google ログインしてください。このコマンドはパスワードを発行しません。",
      );
    } else if (kind === "school-type") {
      const result = await runner.setupSchoolType({
        slug: required(flags, "slug"),
        schoolType: required(flags, "school-type"),
      });
      console.log("学校の校種を設定しました。");
      console.log(`  school_id: ${result.schoolId}`);
      console.log(`  slug: ${result.slug}`);
      console.log(`  校種: ${SCHOOL_TYPE_LABELS[result.schoolType]}`);
    } else if (kind === "school-masters") {
      const result = await runner.setupSchoolMasters({
        slug: required(flags, "slug"),
      });
      console.log("学校の共通マスタを用意しました。");
      console.log(`  school_id: ${result.schoolId}`);
      console.log(`  slug: ${result.slug}`);
      console.log(
        `  school_type: ${result.schoolType}（${SCHOOL_TYPE_LABELS[result.schoolType]}）`,
      );
      console.log(`  学年: ${result.gradesCreated} 件を追加`);
      console.log(`  日課: ${result.dayPatternsCreated} 件を追加`);
      console.log(`  休暇の分類: ${result.subdivisionsCreated} 件を追加`);
      console.log(
        "行事予定の標準構成は、この出力の school_id と school_type を、行事予定の setup:standard に渡して入れてください。",
      );
    } else if (kind === "register-school") {
      const adminEmail = flags.get("admin-email");
      const adminName = flags.get("admin-name");
      const result = await runner.setupRegisterSchool({
        slug: required(flags, "slug"),
        schoolName: required(flags, "name"),
        schoolType: required(flags, "school-type"),
        ...(adminEmail !== undefined ? { adminEmail } : {}),
        ...(adminName !== undefined ? { adminName } : {}),
      });
      console.log(
        result.created.length > 0 ? "学校を台帳に登録しました。" : "登録済み（変更なし）",
      );
      console.log(`  school_id: ${result.schoolId}`);
      console.log(`  slug: ${result.slug}`);
      for (const item of result.created) console.log(`  作成: ${item}`);
      for (const note of result.notes) console.log(`  注意: ${note}`);
    } else {
      const name = flags.get("name");
      const result = await runner.setupPlatformAdmin({
        email: required(flags, "email"),
        ...(name !== undefined ? { name } : {}),
      });
      console.log("運営者を追加しました。");
      console.log(`  メール: ${result.email}（person_id: ${result.personId}）`);
    }
  } finally {
    await runner.close();
  }
}

export function runSetupCli(kind: SetupKind): void {
  runCli(() => main(kind));
}

export function runCli(command: () => Promise<void>): void {
  command().catch((err: unknown) => {
    if (err instanceof SetupError) {
      console.error(`エラー: ${err.message}`);
    } else if (err instanceof Error) {
      console.error(`エラー: ${safeMessage(err)}`);
    } else {
      console.error("エラー: 不明なエラーが発生しました");
    }
    process.exitCode = 1;
  });
}

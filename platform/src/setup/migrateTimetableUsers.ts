import { chmod, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createSetupRunnerFromEnv } from "../db/runtime.js";
import {
  SetupError,
  type MigrateTimetableUsersResult,
  type TimetableMigrationConflictKind,
} from "../db/setup.js";

/**
 * The command behind setup:migrate-timetable-users (Issue #412): its
 * arguments, the summary on the terminal, and the map file. The
 * summary holds counts only; the people's emails go to the map file
 * and nowhere else.
 */

const CONFLICT_LABELS: Record<TimetableMigrationConflictKind, string> = {
  "google-id-mismatch": "Google ID が行どうしで食い違う（人を外した）",
  "name-mismatch": "名前が行どうしで食い違う、または空（人を外した）",
  "password-mismatch":
    "パスワードが学校ごとに違い、Google ID が無い（人を外した。再設定の案内が要る）",
  "person-not-unique": "Google ID などが別の人と重なる（人を外した）",
  "role-mismatch": "登録済みの時間割の役割と食い違う（その学校分を外した）",
  "membership-inactive": "既存の所属が停止中・未承認・期間外（その学校分を外した）",
  "duplicate-rows": "同じ学校に役割の違う行が複数ある（その学校分を外した）",
  "unknown-school": "対応表に無い学校の行（その行を外した）",
  "unknown-role": "未知の役割の行（その行を外した）",
};

export function parseMigrateArgs(argv: string[]): { apply: boolean; mapOut?: string } {
  let apply = false;
  let dryRun = false;
  let mapOut: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--map-out") {
      i += 1;
      mapOut = argv[i];
      if (!mapOut || mapOut.startsWith("--")) {
        throw new SetupError("--map-out には出力先のパスを指定してください");
      }
    } else {
      throw new SetupError("指定できる引数は --dry-run / --apply / --map-out <パス> だけです");
    }
  }
  if (apply && dryRun) {
    throw new SetupError("--dry-run と --apply は同時に指定できません");
  }
  return { apply, ...(mapOut !== undefined ? { mapOut } : {}) };
}

/**
 * Checks the map's destination before anything runs, so an --apply
 * never succeeds only to have nowhere to put its map. The file holds
 * email addresses, so a path inside this (public) repository is
 * refused. The repository root is three levels up in both the src/
 * and the bundled dist/ layout.
 */
async function checkMapPath(path: string): Promise<string> {
  const target = resolve(path);
  let directory: string;
  try {
    directory = await realpath(dirname(target));
  } catch {
    throw new SetupError("--map-out の出力先のフォルダーがありません");
  }
  let real = join(directory, basename(target));
  const existing = await stat(real).catch(() => undefined);
  if (existing) {
    if (!existing.isFile()) throw new SetupError("--map-out にはファイルのパスを指定してください");
    real = await realpath(real);
  }
  const root = await realpath(fileURLToPath(new URL("../../../", import.meta.url)));
  const inside = relative(root, real);
  if (inside.split(sep)[0] !== ".." && !isAbsolute(inside)) {
    throw new SetupError(
      "対応表にはメールアドレスが含まれるため、リポジトリの中には書けません。--map-out にはリポジトリの外の絶対パスを指定してください",
    );
  }
  return real;
}

function cell(value: string | null): string {
  return (value ?? "").replace(/\s+/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function table(header: string[], rows: (string | null)[][]): string[] {
  return [
    `| ${header.join(" | ")} |`,
    `|${header.map(() => "---").join("|")}|`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ];
}

export function renderMap(result: MigrateTimetableUsersResult): string {
  const lines = [
    "# 時間割の利用者の対応表（メール → personId）",
    "",
    `- 種別: ${result.applied ? "本実行" : "ドライラン（書き込みなし。personId が空欄の人は未作成）"}`,
    "- メールアドレスを含むため、リポジトリに入れないこと。",
  ];
  for (const slug of [...new Set(result.mappings.map((m) => m.schoolSlug))].sort()) {
    lines.push(
      "",
      `## ${slug}`,
      "",
      ...table(
        ["メール", "personId", "時間割の役割", "時間割側の teacher_id", "状態"],
        result.mappings
          .filter((m) => m.schoolSlug === slug)
          .map((m) => [
            m.email,
            m.personId,
            m.role,
            m.teacherId,
            m.changed ? (result.applied ? "追加" : "追加予定") : "変更なし",
          ]),
      ),
    );
  }
  if (result.conflicts.length > 0) {
    lines.push(
      "",
      "## 競合で外したもの（個別に判断する）",
      "",
      ...table(
        ["メール", "学校", "理由"],
        result.conflicts.map((c) => [c.email, c.schoolSlug, CONFLICT_LABELS[c.kind]]),
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function renderSummary(result: MigrateTimetableUsersResult): string {
  const { people, skippedRows, created, passwords } = result;
  const verb = result.applied ? "作成した" : "作成する";
  const both = passwords.both;
  const only = passwords.timetableOnly;
  const lines = [
    result.applied
      ? "時間割の利用者を移行しました（本実行）。"
      : "時間割の利用者の移行の事前確認です（ドライラン。何も書き込んでいません）。",
    `  時間割側の利用者行: ${result.sourceRows} 件`,
    "分類（メールアドレスごとの人数）",
    `  (A) 両側にいる人: ${people.both} 人`,
    `  (B) 時間割側だけの人: ${people.timetableOnly} 人`,
    `  (C) 対象外（実在の形式でないメール）: ${people.localAccount} 人`,
    `  (D) 対応表に無い学校の行だけの人: ${people.unknownSchoolOnly} 人`,
    `  分類の前に除いた行: system 学校 ${skippedRows.system} 件 / 未承認 ${skippedRows.unapproved} 件`,
    `${verb}もの`,
    `  人: ${created.persons} 件`,
    `  所属: ${created.memberships} 件`,
    `  時間割の役割: ${created.roles} 件`,
    `  変更なし（所属と役割が登録済み）: ${result.unchanged} 件`,
    "パスワードの内訳",
    `  (A) platform にパスワードあり: ${both.withPlatformPassword} 人 / なし: ${both.withoutPlatformPassword} 人（うち時間割側にはある: ${both.withoutPlatformButTimetable} 人）`,
    `  (A) 複数校のパスワードが一致: ${both.hashesEqual} 人 / 不一致: ${both.hashesDiffer} 人（うち platform になし: ${both.hashesDifferWithoutPlatform} 人）`,
    `  (B) パスワードを移す: 1校分 ${only.single} 人 / 複数校で一致 ${only.hashesEqual} 人`,
    `  (B) 複数校で不一致: Google ログインへ寄せる ${only.differToGoogle} 人 / 外す ${only.differExcluded} 人`,
    `  (B) パスワードなし: ${only.noPassword} 人`,
    "  ※ (B) は、パスワード以外の競合で外した人を含みません。",
    `競合: ${result.conflicts.length} 件`,
  ];
  for (const [kind, label] of Object.entries(CONFLICT_LABELS)) {
    const count = result.conflicts.filter((c) => c.kind === kind).length;
    if (count > 0) lines.push(`  ${label}: ${count} 件`);
  }
  for (const school of result.unknownSchools) {
    lines.push(`  対応表に無い学校: ${school.slug}（${school.rows} 件）`);
  }
  return lines.join("\n");
}

export async function migrateTimetableUsersCommand(argv: string[]): Promise<void> {
  const { apply, mapOut } = parseMigrateArgs(argv);
  const mapPath = mapOut === undefined ? undefined : await checkMapPath(mapOut);
  const runner = createSetupRunnerFromEnv();
  try {
    const result = await runner.migrateTimetableUsers({ apply });
    console.log(renderSummary(result));
    if (mapPath !== undefined) {
      // Readable by the operator only; chmod covers an existing file.
      await writeFile(mapPath, renderMap(result), { mode: 0o600 });
      await chmod(mapPath, 0o600);
      console.log(`対応表を書き出しました: ${mapPath}`);
    }
    if (!apply) console.log("本実行するには --apply を付けてください。");
  } finally {
    await runner.close();
  }
}

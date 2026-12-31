import postgres from "postgres";

/**
 * The timetable product's users table, read for the migration of
 * Issue #412 (setup:migrate-timetable-users). This is the only place
 * the platform ever connects to the timetable database, and it can
 * only read: the session defaults to read-only transactions and the
 * query itself runs in one, so the database refuses any write.
 */

/** One users row: one person at one school (the timetable has no
 *  person of its own; the same email may have a row per school). */
export interface TimetableUserRow {
  /** The timetable's school id, which is the school's slug. */
  schoolId: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  passwordHash: string | null;
  googleId: string | null;
  /** The timetable's own teacher id — not a platform staff id. */
  teacherId: string | null;
  approved: boolean;
}

export async function readTimetableUsers(connectionString: string): Promise<TimetableUserRow[]> {
  const client = postgres(connectionString, {
    max: 1,
    connection: { default_transaction_read_only: true },
  });
  try {
    const rows = await client.begin(
      "read only",
      (tx) => tx<TimetableUserRow[]>`
        select
          school_id as "schoolId",
          user_id as "userId",
          name,
          email,
          role,
          password_hash as "passwordHash",
          google_id as "googleId",
          teacher_id as "teacherId",
          membership_approved_at is not null as "approved"
        from users
        order by school_id, user_id
      `,
    );
    return [...rows];
  } finally {
    await client.end();
  }
}

import { useState, type FormEvent } from "react";
import { ApiError, type LoginApi } from "./api";

/**
 * The password-setting form (Issue #128's flow, Issue #140's
 * change requirement), shared by the two moments the login flow
 * asks for a password:
 * - the invited person's first setup, after their first (Google)
 *   sign-in — skippable, because the sign-in itself already proved
 *   who they are and the password only adds a second way in;
 * - the change an administrator-set password demands (Issue #140)
 *   — not skippable: until the person changes it, nothing else in
 *   the flow is offered.
 * Which moment it is arrives as props (heading, description,
 * whether onSkip exists); the form itself only knows how to set a
 * password through the API口.
 *
 * A third moment is the re-set from the signed-in screen (Issue
 * #143): a person who already has a password changes it as its
 * owner, which asks for the current password — except in a Google
 * session while the password is scoped, where Google is the proof
 * and the current password may be unknown to the person. The
 * caller, which knows the session and the scope from /me, says
 * which shape applies through withCurrentPassword.
 */
export interface PasswordFormProps {
  api: LoginApi;
  heading: string;
  description: string;
  submitLabel: string;
  onDone: () => void;
  /** Present only when the step may be skipped (the first setup). */
  onSkip?: () => void;
  /**
   * Ask for the current password and send it with the new one.
   * Only the signed-in screen's re-set passes this, and only when
   * the server will require it (Issue #143).
   */
  withCurrentPassword?: boolean;
}

export function PasswordForm({
  api,
  heading,
  description,
  submitLabel,
  onDone,
  onSkip,
  withCurrentPassword = false,
}: PasswordFormProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (password.length < 8) {
      setError("パスワードは8文字以上で入力してください");
      return;
    }
    if (password !== confirmation) {
      setError("確認用のパスワードが一致しません");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (withCurrentPassword) {
        await api.setPassword(password, currentPassword);
      } else {
        await api.setPassword(password);
      }
      onDone();
    } catch (cause) {
      setError(
        cause instanceof ApiError || cause instanceof Error
          ? cause.message
          : "パスワードを設定できませんでした",
      );
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h1>{heading}</h1>
      <p>{description}</p>
      <form onSubmit={handleSubmit}>
        {withCurrentPassword ? (
          <label>
            今のパスワード
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              required
            />
          </label>
        ) : null}
        <label>
          新しいパスワード
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        <label>
          新しいパスワード（確認）
          <input
            type="password"
            autoComplete="new-password"
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            required
          />
        </label>
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button type="submit" disabled={busy}>
          {submitLabel}
        </button>
        {onSkip ? (
          <button type="button" className="secondary" onClick={onSkip} disabled={busy}>
            後で設定する
          </button>
        ) : null}
      </form>
    </section>
  );
}

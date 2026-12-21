import { useState, type FormEvent } from "react";
import { ApiError, type LoginApi } from "./api";

/** Required password change or voluntary reset of an existing password. */
export interface PasswordFormProps {
  api: LoginApi;
  heading: string;
  description: string;
  submitLabel: string;
  onDone: () => void;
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
      </form>
    </section>
  );
}

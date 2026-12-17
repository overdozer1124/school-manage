import { useEffect, useRef, useState } from "react";
import { UnauthorizedError, type ScheduleApi } from "../api";
import type { AttachmentData } from "../types";

/**
 * The attachments of one entry, on its detail screen (Issue
 * #253). Files hang on events and absences — never on daily
 * values (論点1) — and live in the platform's database, so this
 * section talks to the platform through the API口's attachment
 * calls; an adapter without them (a test fake) shows no section
 * at all.
 *
 * Who sees what follows the decisions: the list and the open
 * links are for everyone the detail screen itself is open to
 * (the platform refuses the list to a reader who may not see
 * the entry, 論点4); attaching and removing are offered only
 * to editors and admins (論点5 — the server refuses anyone
 * else all the same). PDF and images open in a new tab; the
 * office kinds download, which the server's content
 * disposition decides (論点6).
 *
 * An attach or a detach goes through the undoable API口, so it
 * gathers into the modal session's one history entry and the
 * undo brings the file back (論点2).
 */

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx,.ppt,.pptx";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function opensInline(contentType: string): boolean {
  return contentType === "application/pdf" || contentType.startsWith("image/");
}

export function AttachmentsSection({
  api,
  subjectKind,
  subjectId,
  canWrite,
  onError,
  onNotice,
  onChanged,
}: {
  api: ScheduleApi;
  subjectKind: "event" | "absence";
  subjectId: string;
  canWrite: boolean;
  /** The modal's shared failure handling (401 / 403 / message). */
  onError: (cause: unknown) => void;
  onNotice: (text: string) => void;
  /** An attach or detach landed: the app re-reads the range,
   *  so the tables' clip marks follow. */
  onChanged: () => void;
}) {
  const [items, setItems] = useState<AttachmentData[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const listAttachments = api.listAttachments;
  useEffect(() => {
    if (!listAttachments) return;
    let cancelled = false;
    listAttachments({ subjectKind, subjectId })
      .then((rows) => {
        if (!cancelled) setItems(rows);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof UnauthorizedError) {
          onError(cause);
          return;
        }
        setFailed(true);
      });
    return () => {
      cancelled = true;
    };
    // The section opens on one record; the read happens once.
  }, []);

  if (!listAttachments || !api.uploadAttachment || !api.attachmentContentUrl) return null;
  const uploadAttachment = api.uploadAttachment;
  const removeAttachment = api.removeAttachment;
  const contentUrl = api.attachmentContentUrl;

  const refresh = async (): Promise<void> => {
    try {
      setItems(await listAttachments({ subjectKind, subjectId }));
    } catch {
      // The list stays as it stands; the next open re-reads.
    }
  };

  const addFiles = async (files: FileList | null): Promise<void> => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        await uploadAttachment({ subjectKind, subjectId, file });
      }
      onNotice("");
      await refresh();
      onChanged();
    } catch (cause) {
      await refresh();
      onError(cause);
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const remove = async (item: AttachmentData): Promise<void> => {
    if (!removeAttachment) return;
    setBusy(true);
    try {
      await removeAttachment({ id: item.id });
      await refresh();
      onChanged();
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="detail-attachments">
      <span className="detail-label">添付ファイル</span>
      {failed ? (
        <p className="detail-static dim">添付ファイルを読み込めませんでした</p>
      ) : items === null ? (
        <p className="detail-static dim">読み込み中…</p>
      ) : (
        <>
          {items.length === 0 ? (
            <p className="detail-static dim">添付ファイルはありません</p>
          ) : (
            <ul className="attachment-list">
              {items.map((item) => (
                <li key={item.id} className="attachment-row">
                  <a
                    className="attachment-name"
                    href={contentUrl(item.id)}
                    {...(opensInline(item.contentType)
                      ? { target: "_blank", rel: "noreferrer" }
                      : {})}
                  >
                    {item.fileName}
                  </a>
                  <span className="attachment-size dim">{formatSize(item.sizeBytes)}</span>
                  {canWrite && removeAttachment && (
                    <button
                      type="button"
                      className="btn btn-quiet attachment-remove"
                      disabled={busy}
                      onClick={() => void remove(item)}
                    >
                      外す
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canWrite && (
            <div className="attachment-add">
              <label className="btn attachment-add-button">
                ファイルを追加
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={ACCEPT}
                  multiple
                  hidden
                  onChange={(e) => void addFiles(e.target.files)}
                />
              </label>
              <span className="dim attachment-note">
                PDF・画像（JPEG・PNG）・Word・Excel・PowerPoint、1つ10MBまで、5つまで
              </span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  MAX_LINKS_PER_ENTRY,
  MAX_LINK_NAME_LENGTH,
  linkLabelOf,
  linkUrlOf,
} from "@school-manage/calendar-types";
import { UnauthorizedError, type ScheduleApi } from "../api";
import { isCommitEnter } from "../cells";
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
 *
 * Links (Issue #360) stand in the same section, under the files:
 * the same list call brings them, the same rules say who sees,
 * adds and removes them, and a press opens one in a new tab.
 */

const ACCEPT = ".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx,.ppt,.pptx";

/** The decided limits (Issue #253 論点3), judged here before a
 *  file is sent at all (review 必須3): past the proxy, an
 *  oversized file comes back as a bare 413 with no reason the
 *  reader can act on, so the size, the kind and the count are
 *  checked on this side first and answered in the decided
 *  words. The platform judges the bytes themselves all the
 *  same — this is the reason reaching the reader, not the
 *  guard. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES_PER_ENTRY = 5;
const ALLOWED_EXTENSIONS = new Set(ACCEPT.split(",").map((ext) => ext.slice(1)));

function refusalFor(files: File[], standing: number): string | null {
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) return "ファイルは1つ10MBまでです";
    const ext = file.name.slice(file.name.lastIndexOf(".") + 1).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return "添付できるのは PDF・画像（JPEG・PNG）・Word・Excel・PowerPoint のファイルだけです";
    }
  }
  if (standing + files.length > MAX_FILES_PER_ENTRY) {
    return `添付は1件に${MAX_FILES_PER_ENTRY}つまでです`;
  }
  return null;
}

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
  const [linkUrl, setLinkUrl] = useState("");
  const [linkName, setLinkName] = useState("");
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
  const addAttachmentLink = api.addAttachmentLink;
  const files = (items ?? []).filter((item) => item.kind !== "link");
  const links = (items ?? []).filter((item) => item.kind === "link");

  const refresh = async (): Promise<void> => {
    try {
      setItems(await listAttachments({ subjectKind, subjectId }));
    } catch {
      // The list stays as it stands; the next open re-reads.
    }
  };

  const addFiles = async (picked: FileList | null): Promise<void> => {
    if (!picked || picked.length === 0) return;
    const chosen = Array.from(picked);
    const refusal = refusalFor(chosen, files.length);
    if (refusal !== null) {
      onNotice(refusal);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setBusy(true);
    try {
      for (const file of chosen) {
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

  const addLink = async (): Promise<void> => {
    if (!addAttachmentLink || busy) return;
    const url = linkUrlOf(linkUrl);
    if (url === null) {
      onNotice("リンクは http:// か https:// で始まる URL を入れてください");
      return;
    }
    if (links.length >= MAX_LINKS_PER_ENTRY) {
      onNotice(`リンクは1件に${MAX_LINKS_PER_ENTRY}個までです`);
      return;
    }
    setBusy(true);
    try {
      await addAttachmentLink({ subjectKind, subjectId, url, name: linkName.trim() });
      setLinkUrl("");
      setLinkName("");
      onNotice("");
      await refresh();
      onChanged();
    } catch (cause) {
      onError(cause);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: AttachmentData): Promise<void> => {
    if (!removeAttachment) return;
    setBusy(true);
    try {
      await removeAttachment({ id: item.id, kind: item.kind ?? "file" });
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
          {files.length === 0 ? (
            <p className="detail-static dim">添付ファイルはありません</p>
          ) : (
            <ul className="attachment-list">
              {files.map((item) => (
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
              {/* A real button (review 必須5): a label around a
                  hidden input takes no keyboard focus, so the
                  keyboarder could never reach the add at all.
                  The button drives the input's own click, and
                  stands disabled while a change is in flight, as
                  the remove buttons do (直した方がよい点5). */}
              <button
                type="button"
                className="btn attachment-add-button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
              >
                ファイルを追加
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept={ACCEPT}
                multiple
                hidden
                onChange={(e) => void addFiles(e.target.files)}
              />
              <span className="dim attachment-note">
                PDF・画像（JPEG・PNG）・Word・Excel・PowerPoint、1つ10MBまで、5つまで
              </span>
            </div>
          )}
          {(links.length > 0 || (canWrite && addAttachmentLink)) && (
            <div className="detail-links">
              <span className="detail-label">リンク</span>
              {links.length === 0 ? (
                <p className="detail-static dim">リンクはありません</p>
              ) : (
                <ul className="attachment-list">
                  {links.map((item) => (
                    <li key={item.id} className="attachment-row">
                      <a
                        className="attachment-name"
                        href={item.url ?? undefined}
                        title={item.url ?? undefined}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {linkLabelOf(item.fileName, item.url ?? "")}
                      </a>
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
              {canWrite && addAttachmentLink && (
                <div
                  className="link-add"
                  onKeyDown={(e) => {
                    if (!(e.target instanceof HTMLInputElement) || !isCommitEnter(e)) return;
                    e.preventDefault();
                    void addLink();
                  }}
                >
                  <input
                    type="text"
                    inputMode="url"
                    aria-label="リンクの URL"
                    placeholder="https://…"
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                  />
                  <input
                    type="text"
                    aria-label="リンクの表示名（任意）"
                    placeholder="表示名（任意）"
                    maxLength={MAX_LINK_NAME_LENGTH}
                    value={linkName}
                    onChange={(e) => setLinkName(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn attachment-add-button"
                    disabled={busy || linkUrl.trim() === ""}
                    onClick={() => void addLink()}
                  >
                    リンクを追加
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

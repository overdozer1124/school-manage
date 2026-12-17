/**
 * Attachment file-type verification (Issue #253, decision 論点3).
 *
 * Only PDF, JPEG / PNG images and Word / Excel / PowerPoint files
 * may be attached, and the type is judged from the file's bytes,
 * not from its name alone: the extension and the detected content
 * must agree. Office Open XML files (docx / xlsx / pptx) are zip
 * containers, so their kind is told apart by the main part's path,
 * which appears verbatim in the zip's local file headers; the
 * legacy Office formats (doc / xls / ppt) share one OLE2 container
 * signature, so for those the extension is the only distinction —
 * the container itself is still verified.
 */

export interface AttachmentType {
  /** The content type the file is stored and served under. */
  contentType: string;
  /** PDF and images open in a new tab; the rest download (論点6). */
  disposition: "inline" | "attachment";
}

const PDF: AttachmentType = { contentType: "application/pdf", disposition: "inline" };
const JPEG: AttachmentType = { contentType: "image/jpeg", disposition: "inline" };
const PNG: AttachmentType = { contentType: "image/png", disposition: "inline" };
const DOCX: AttachmentType = {
  contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  disposition: "attachment",
};
const XLSX: AttachmentType = {
  contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  disposition: "attachment",
};
const PPTX: AttachmentType = {
  contentType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  disposition: "attachment",
};
const DOC: AttachmentType = { contentType: "application/msword", disposition: "attachment" };
const XLS: AttachmentType = {
  contentType: "application/vnd.ms-excel",
  disposition: "attachment",
};
const PPT: AttachmentType = {
  contentType: "application/vnd.ms-powerpoint",
  disposition: "attachment",
};

function hasPrefix(data: Uint8Array, bytes: readonly number[]): boolean {
  if (data.length < bytes.length) return false;
  return bytes.every((b, i) => data[i] === b);
}

function containsAscii(data: Uint8Array, text: string): boolean {
  const needle = Buffer.from(text, "latin1");
  return Buffer.from(data).indexOf(needle) !== -1;
}

const ZIP_PREFIX = [0x50, 0x4b, 0x03, 0x04] as const;
const OLE2_PREFIX = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;

/**
 * The verified type of an upload, or null when the file is not one
 * of the allowed kinds — or when its extension disagrees with its
 * bytes (a renamed file is refused, never silently re-typed).
 */
export function detectAttachmentType(fileName: string, data: Uint8Array): AttachmentType | null {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = fileName.slice(dot + 1).toLowerCase();

  if (hasPrefix(data, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return ext === "pdf" ? PDF : null;
  }
  if (hasPrefix(data, [0xff, 0xd8, 0xff])) {
    return ext === "jpg" || ext === "jpeg" ? JPEG : null;
  }
  if (hasPrefix(data, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return ext === "png" ? PNG : null;
  }
  if (hasPrefix(data, ZIP_PREFIX)) {
    // An OOXML package names its parts in the zip headers; the
    // main part's path tells Word / Excel / PowerPoint apart. A
    // plain zip (or an OOXML package too fragmented to read) has
    // none of them and is refused.
    if (containsAscii(data, "word/document.xml")) return ext === "docx" ? DOCX : null;
    if (containsAscii(data, "xl/workbook.xml")) return ext === "xlsx" ? XLSX : null;
    if (containsAscii(data, "ppt/presentation.xml")) return ext === "pptx" ? PPTX : null;
    return null;
  }
  if (hasPrefix(data, OLE2_PREFIX)) {
    if (ext === "doc") return DOC;
    if (ext === "xls") return XLS;
    if (ext === "ppt") return PPT;
    return null;
  }
  return null;
}

/** Whether a stored content type is served inline (PDF / images). */
export function isInlineContentType(contentType: string): boolean {
  return contentType === PDF.contentType || contentType.startsWith("image/");
}

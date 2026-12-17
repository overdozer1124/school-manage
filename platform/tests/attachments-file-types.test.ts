import { describe, expect, it } from "vitest";
import { detectAttachmentType, isInlineContentType } from "../src/attachments/fileTypes.js";

// Attachment file-type verification (Issue #253 論点3): the type
// is judged from the bytes, and the extension must agree with
// them. These fixtures are the smallest byte strings carrying
// each format's signature — the detector reads signatures and,
// for the zip-based office formats, the main part's path in the
// headers, never a full document.

const PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const OLE_BYTES = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]);

function ooxml(mainPart: string): Buffer {
  // A zip's local file headers carry the part names verbatim;
  // the detector looks for the main part among them.
  return Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
    Buffer.from("[Content_Types].xml", "latin1"),
    Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]),
    Buffer.from(mainPart, "latin1"),
  ]);
}

describe("detectAttachmentType", () => {
  it("accepts PDF, JPEG and PNG by signature, served inline", () => {
    expect(detectAttachmentType("お知らせ.pdf", PDF_BYTES)).toEqual({
      contentType: "application/pdf",
      disposition: "inline",
    });
    expect(detectAttachmentType("写真.jpg", JPEG_BYTES)?.contentType).toBe("image/jpeg");
    expect(detectAttachmentType("写真.jpeg", JPEG_BYTES)?.contentType).toBe("image/jpeg");
    expect(detectAttachmentType("図.png", PNG_BYTES)).toEqual({
      contentType: "image/png",
      disposition: "inline",
    });
  });

  it("tells the office formats apart by their main part, served as downloads", () => {
    expect(detectAttachmentType("文書.docx", ooxml("word/document.xml"))?.disposition).toBe(
      "attachment",
    );
    expect(
      detectAttachmentType("表.xlsx", ooxml("xl/workbook.xml"))?.contentType,
    ).toContain("spreadsheetml");
    expect(
      detectAttachmentType("発表.pptx", ooxml("ppt/presentation.xml"))?.contentType,
    ).toContain("presentationml");
    expect(detectAttachmentType("文書.doc", OLE_BYTES)?.contentType).toBe("application/msword");
    expect(detectAttachmentType("表.xls", OLE_BYTES)?.contentType).toBe("application/vnd.ms-excel");
    expect(detectAttachmentType("発表.ppt", OLE_BYTES)?.contentType).toBe(
      "application/vnd.ms-powerpoint",
    );
  });

  it("refuses a file whose extension disagrees with its bytes", () => {
    expect(detectAttachmentType("偽物.png", PDF_BYTES)).toBeNull();
    expect(detectAttachmentType("偽物.pdf", PNG_BYTES)).toBeNull();
    expect(detectAttachmentType("偽物.xlsx", ooxml("word/document.xml"))).toBeNull();
    expect(detectAttachmentType("偽物.docx", OLE_BYTES)).toBeNull();
  });

  it("refuses kinds outside the decided set", () => {
    // An executable, a plain zip and an extensionless file.
    expect(detectAttachmentType("setup.exe", Buffer.from([0x4d, 0x5a, 0x90, 0x00]))).toBeNull();
    expect(detectAttachmentType("まとめ.zip", ooxml("readme.txt"))).toBeNull();
    expect(detectAttachmentType("ファイル", PDF_BYTES)).toBeNull();
    expect(detectAttachmentType("文書.txt", Buffer.from("ただの文章"))).toBeNull();
    expect(detectAttachmentType("空.pdf", Buffer.alloc(0))).toBeNull();
  });

  it("marks only PDF and images inline", () => {
    expect(isInlineContentType("application/pdf")).toBe(true);
    expect(isInlineContentType("image/png")).toBe(true);
    expect(isInlineContentType("application/msword")).toBe(false);
  });
});

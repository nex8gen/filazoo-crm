import assert from "node:assert/strict";
import test from "node:test";
import { parseReplyFiles, refersToPreviousReply, replyFileHeading, replyFileName, requestedReplyFormats } from "../lib/ai/reply-files.ts";
import { replyCsv } from "../lib/ai/reply-csv.ts";

test("recognizes direct requests for one or two file formats, including conversions", () => {
  assert.deepEqual(requestedReplyFormats("can you create a pdf file for those task details"), ["pdf"]);
  assert.deepEqual(requestedReplyFormats("Generate this report as a PDF and a CSV."), ["pdf", "csv"]);
  assert.deepEqual(requestedReplyFormats("Can I get a PDF of this?"), ["pdf"]);
  assert.deepEqual(requestedReplyFormats("Use the attached PDF to create a CSV report."), ["csv"]);
  assert.deepEqual(requestedReplyFormats("Convert the attached CSV to PDF."), ["pdf"]);
  assert.deepEqual(requestedReplyFormats("Make me a printable PDF for our onboarding checklist."), ["pdf"]);
  assert.deepEqual(requestedReplyFormats("请将以上内容转换为CSV"), ["csv"]);
});

test("attachment analysis, format advice and dedicated CRM downloads keep their existing paths", () => {
  for (const prompt of ["Summarize this PDF", "Read this PDF and write a summary.", "Use the attached PDF to make a summary.", "Send the attached PDF to my manager", "What is in this CSV file?", "How do I make a PDF?", "Create a draft invoice and attach its PDF", "Download the saved invoice PDF", "Generate the catalog PDF", "Export all companies as CSV"]) {
    assert.deepEqual(requestedReplyFormats(prompt), [], prompt);
  }
});

test("only direct references without a scope change reformat the previous reply", () => {
  assert.equal(refersToPreviousReply("can you create a pdf file for those task details"), true);
  assert.equal(refersToPreviousReply("CSV please"), true);
  assert.equal(refersToPreviousReply("Give me a PDF of only the open tasks above"), false);
  assert.equal(refersToPreviousReply("Generate a PDF of this week's new tasks"), false);
  assert.equal(refersToPreviousReply("Create a PDF of this week's completed tasks"), false);
  assert.equal(refersToPreviousReply("Create a CSV for this company"), false);
  assert.equal(refersToPreviousReply("Make a PDF of this order"), false);
});

test("validates file manifests and uses bounded, header-safe filenames", () => {
  const manifest = { title: "Shift report", requestId: "1d794fe7-54d9-442a-9736-e3d54d2ccf90", formats: ["pdf", "csv"] };
  assert.deepEqual(parseReplyFiles(manifest), manifest);
  assert.equal(parseReplyFiles({ ...manifest, href: "https://example.com/report.pdf" }), undefined);
  assert.equal(parseReplyFiles({ ...manifest, formats: ["pdf", "pdf"] }), undefined);
  assert.equal(replyFileHeading("# Shift report\n\nOne task remains."), "Shift report");
  assert.equal(replyFileHeading("Which supplier should I use?"), undefined);
  assert.equal(replyFileName("../Shift résumé\r\nReport", "pdf"), "shift-resume-report.pdf");
});

test("turns an authored Markdown table into an escaped, spreadsheet-safe CSV", () => {
  const csv = replyCsv("# Report\n\n| Task | Cost |\n| --- | ---: |\n| 发货 \\| 复核 | -12.45 |\n| =HYPERLINK(\"https://example.com\") | |\n");
  assert.equal(csv, "\uFEFF\"Task\",\"Cost\"\r\n\"发货 | 复核\",\"-12.45\"\r\n\"'=HYPERLINK(\"\"https://example.com\"\")\",\"\"");
});

test("a malformed table preserves all reply text in the CSV fallback", () => {
  const csv = replyCsv("| Task | Status |\n| --- | --- |\n| First | Open |\n| Second | Needs | review |\n| Third | Done |");
  assert.match(csv, /Third/);
  assert.match(csv, /Second/);
});

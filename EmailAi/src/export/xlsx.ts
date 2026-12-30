import { strToU8, zipSync } from "fflate";
import type { ApplicationRow, NeedsReviewRow } from "../types.ts";
import { APPLICATIONS_HEADERS, NEEDS_REVIEW_HEADERS } from "../sheets/googleSheets.ts";

function stripInvalidXmlControlChars(value: string): string {
	let out = "";
	for (let i = 0; i < value.length; i++) {
		const code = value.charCodeAt(i);
		if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
			out += value[i];
		}
	}
	return out;
}

function sanitizeXmlText(value: string): string {
	// Strip XML 1.0 illegal control characters while preserving tab, LF, CR.
	return stripInvalidXmlControlChars(value)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function columnLetters(colIndexZeroBased: number): string {
	let n = colIndexZeroBased + 1;
	let out = "";
	while (n > 0) {
		const rem = (n - 1) % 26;
		out = String.fromCharCode(65 + rem) + out;
		n = Math.floor((n - 1) / 26);
	}
	return out;
}

interface HyperlinkDef {
	cellRef: string;
	rId: string;
	url: string;
}

function buildWorksheetXml(
	headers: readonly string[],
	rows: string[][],
	colWidths: number[],
	linkColumnIndex: number,
	isPrimarySheet: boolean,
): { sheetXml: string; relsXml: string | null } {
	const colsXml = colWidths
		.map(
			(width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`,
		)
		.join("");

	const hyperlinks: HyperlinkDef[] = [];

	const renderRow = (cells: string[], rowNum: number, isHeader: boolean): string => {
		const cellsXml = cells
			.map((rawVal, colIdx) => {
				const cellRef = `${columnLetters(colIdx)}${rowNum}`;
				const val = rawVal ?? "";
				const isLink = !isHeader && colIdx === linkColumnIndex && /^https?:\/\//i.test(val);
				let styleIdx = isHeader ? 1 : 0;
				if (isLink) {
					styleIdx = 2;
					hyperlinks.push({
						cellRef,
						rId: `rId${hyperlinks.length + 1}`,
						url: val,
					});
				}
				const needsPreserve = /^\s|\s$/.test(val) || val.includes("\n");
				const spaceAttr = needsPreserve ? ` xml:space="preserve"` : "";
				return `<c r="${cellRef}" t="inlineStr" s="${styleIdx}"><is><t${spaceAttr}>${sanitizeXmlText(val)}</t></is></c>`;
			})
			.join("");
		const heightAttr = isHeader ? ` ht="24" customHeight="1"` : "";
		return `<row r="${rowNum}"${heightAttr}>${cellsXml}</row>`;
	};

	const allRowsXml = [
		renderRow([...headers], 1, true),
		...rows.map((row, i) => renderRow(row, i + 2, false)),
	].join("");

	const hyperlinksXml =
		hyperlinks.length > 0
			? `<hyperlinks>${hyperlinks
					.map((h) => `<hyperlink ref="${h.cellRef}" r:id="${h.rId}"/>`)
					.join("")}</hyperlinks>`
			: "";

	const lastCol = columnLetters(headers.length - 1);
	const lastRow = Math.max(1, rows.length + 1);

	const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews>
    <sheetView${isPrimarySheet ? ' tabSelected="1"' : ""} workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsXml}</cols>
  <sheetData>${allRowsXml}</sheetData>
  <autoFilter ref="A1:${lastCol}${lastRow}"/>
  ${hyperlinksXml}
</worksheet>`;

	const relsXml =
		hyperlinks.length > 0
			? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${hyperlinks
		.map(
			(h) =>
				`<Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${sanitizeXmlText(h.url)}" TargetMode="External"/>`,
		)
		.join("\n  ")}
</Relationships>`
			: null;

	return { sheetXml, relsXml };
}

export function buildJobTrackerXlsx(
	applications: ApplicationRow[],
	needsReview: NeedsReviewRow[],
): Uint8Array {
	const appRows = applications.map((app) => [
		app.id,
		app.company,
		app.role,
		app.status,
		app.applied_date,
		app.last_updated,
		app.source_ats ?? "",
		app.location ?? "",
		app.contact ?? "",
		app.ai_summary ?? "",
		app.user_notes ?? "",
		app.gmail_link ?? "",
	]);

	const reviewRows = needsReview.map((item) => [
		item.id,
		item.email_date.slice(0, 10),
		item.direction,
		item.sender,
		item.subject,
		item.reason,
		item.suggested_company ?? "",
		item.suggested_role ?? "",
		item.suggested_status ?? "",
		item.gmail_link,
	]);

	const sheet1 = buildWorksheetXml(
		APPLICATIONS_HEADERS,
		appRows,
		[16, 22, 30, 15, 14, 14, 16, 18, 24, 42, 30, 40],
		11,
		true,
	);
	const sheet2 = buildWorksheetXml(
		NEEDS_REVIEW_HEADERS,
		reviewRows,
		[16, 14, 11, 26, 36, 36, 22, 26, 16, 40],
		9,
		false,
	);

	const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`;

	const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

	const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Applications" sheetId="1" r:id="rId1"/>
    <sheet name="Needs Review" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

	const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

	const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
    <font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="3">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">
      <alignment vertical="top" wrapText="1"/>
    </xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1">
      <alignment vertical="center"/>
    </xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">
      <alignment vertical="top"/>
    </xf>
  </cellXfs>
</styleSheet>`;

	const archiveEntries: Record<string, Uint8Array> = {
		"[Content_Types].xml": strToU8(contentTypesXml),
		"_rels/.rels": strToU8(rootRelsXml),
		"xl/workbook.xml": strToU8(workbookXml),
		"xl/_rels/workbook.xml.rels": strToU8(workbookRelsXml),
		"xl/styles.xml": strToU8(stylesXml),
		"xl/worksheets/sheet1.xml": strToU8(sheet1.sheetXml),
		"xl/worksheets/sheet2.xml": strToU8(sheet2.sheetXml),
	};

	if (sheet1.relsXml) {
		archiveEntries["xl/worksheets/_rels/sheet1.xml.rels"] = strToU8(sheet1.relsXml);
	}
	if (sheet2.relsXml) {
		archiveEntries["xl/worksheets/_rels/sheet2.xml.rels"] = strToU8(sheet2.relsXml);
	}

	return zipSync(archiveEntries, { level: 6 });
}

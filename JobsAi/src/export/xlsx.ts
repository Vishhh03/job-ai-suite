import { strToU8, zipSync } from "fflate";
import type { JobRow } from "../types.ts";

const JOB_EXPORT_HEADERS = [
	"Company",
	"Role",
	"Status",
	"Category",
	"Experience",
	"Stretch (<=3y)",
	"Location",
	"Region",
	"Work Mode",
	"Tech Stack",
	"Salary",
	"Summary",
	"Evidence",
	"Source",
	"Posted Date",
	"Apply Link",
] as const;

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

export function buildJobsExportXlsx(jobs: JobRow[]): Uint8Array {
	const colWidths = [20, 32, 12, 20, 18, 14, 24, 12, 12, 28, 18, 44, 34, 22, 14, 42];
	const linkColIdx = 15;
	const hyperlinks: Array<{ cellRef: string; rId: string; url: string }> = [];

	const rows = jobs.map((job) => {
		let stack = "";
		try {
			const arr = JSON.parse(job.tech_stack_json) as string[];
			stack = Array.isArray(arr) ? arr.join(", ") : "";
		} catch {
			stack = "";
		}
		return [
			job.company,
			job.title,
			job.status === "applied" ? "Applied" : "Active",
			job.role_category,
			job.experience_label,
			job.is_stretch === 1 ? "Stretch (1-3y)" : "Core (<3y)",
			job.location,
			job.region_tag,
			job.work_mode,
			stack,
			job.salary_text ?? "",
			job.ai_summary,
			job.evidence_quote ?? "",
			job.source_name,
			(job.posted_at ?? job.first_seen_at).slice(0, 10),
			job.apply_url || job.job_url,
		];
	});

	const renderRow = (cells: string[], rowNum: number, isHeader: boolean): string => {
		const cellsXml = cells
			.map((rawVal, colIdx) => {
				const cellRef = `${columnLetters(colIdx)}${rowNum}`;
				const val = rawVal ?? "";
				const isLink = !isHeader && colIdx === linkColIdx && /^https?:\/\//i.test(val);
				let styleIdx = isHeader ? 1 : 0;
				if (isLink) {
					styleIdx = 2;
					hyperlinks.push({ cellRef, rId: `rId${hyperlinks.length + 1}`, url: val });
				}
				const needsPreserve = /^\s|\s$/.test(val) || val.includes("\n");
				const spaceAttr = needsPreserve ? ` xml:space="preserve"` : "";
				return `<c r="${cellRef}" t="inlineStr" s="${styleIdx}"><is><t${spaceAttr}>${sanitizeXmlText(val)}</t></is></c>`;
			})
			.join("");
		return `<row r="${rowNum}"${isHeader ? ' ht="24" customHeight="1"' : ""}>${cellsXml}</row>`;
	};

	const colsXml = colWidths
		.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
		.join("");
	const allRowsXml = [
		renderRow([...JOB_EXPORT_HEADERS], 1, true),
		...rows.map((r, i) => renderRow(r, i + 2, false)),
	].join("");

	const hyperlinksXml =
		hyperlinks.length > 0
			? `<hyperlinks>${hyperlinks.map((h) => `<hyperlink ref="${h.cellRef}" r:id="${h.rId}"/>`).join("")}</hyperlinks>`
			: "";

	const lastCol = columnLetters(JOB_EXPORT_HEADERS.length - 1);
	const lastRow = Math.max(1, rows.length + 1);
	const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetViews><sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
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
  ${hyperlinks.map((h) => `<Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${sanitizeXmlText(h.url)}" TargetMode="External"/>`).join("\n  ")}
</Relationships>`
			: null;

	const archiveEntries: Record<string, Uint8Array> = {
		"[Content_Types].xml": strToU8(
			`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`,
		),
		"_rels/.rels": strToU8(
			`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
		),
		"xl/workbook.xml": strToU8(
			`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Matched Jobs" sheetId="1" r:id="rId1"/></sheets>
</workbook>`,
		),
		"xl/_rels/workbook.xml.rels": strToU8(
			`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
		),
		"xl/styles.xml": strToU8(
			`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts>
  <fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs>
</styleSheet>`,
		),
		"xl/worksheets/sheet1.xml": strToU8(sheetXml),
	};

	if (relsXml) {
		archiveEntries["xl/worksheets/_rels/sheet1.xml.rels"] = strToU8(relsXml);
	}

	return zipSync(archiveEntries, { level: 6 });
}

import * as XLSX from "xlsx-js-style";
import { SRE_SCHOOL_DIRECTORY } from "./sreSchoolDirectory";

// Planilha da escola: mesmas abas do espaço da escola (inventário detalhado,
// resumo consolidado e pendências), com a identidade visual das exportações do admin.

export type SchoolWorkspaceExportItem = {
  schoolName?: string;
  propertyNumber: string;
  description: string;
  technicalDetails?: string | null;
  expenseCode: string;
  conservationState?: string | null;
  quantity: number;
  unitValue?: number | string | null;
  totalValue: number | string;
  currentSituation?: string | null;
};

export type SchoolWorkspaceExportIssue = {
  schoolName?: string;
  issueType: string;
  resolutionStatus: string;
  description: string;
  propertyNumber?: string | null;
  quantity?: number | null;
  conservationState?: string | null;
  totalValue?: number | string | null;
  currentSituation?: string | null;
  pendingDescription: string;
  sei?: string | null;
};

type SchoolExportIdentity = {
  name: string;
  schoolCode?: string | null;
  city?: string | null;
  address?: string | null;
  email?: string | null;
  siadCode?: string | null;
};

export type SchoolWorkspaceExportInput = {
  year: number;
  school: SchoolExportIdentity;
  schoolsForExport?: SchoolExportIdentity[];
  items: SchoolWorkspaceExportItem[];
  consolidated: Array<{ expenseCode: string; element: string; quantity: number; totalValue: number }>;
  issues: SchoolWorkspaceExportIssue[];
  categoryNames: Record<string, string>;
  issueLabels: Record<string, string>;
  // Exportação de várias escolas: acrescenta a coluna "Escola" nas abas de itens e pendências.
  includeSchoolColumn?: boolean;
};

export const INVENTORY_SHEET_HEADERS = ["Patrimônio", "Descrição", "Detalhes técnicos", "Código de despesa", "Elemento de despesa", "Conservação", "Quantidade", "Valor unitário (R$)", "Valor total (R$)", "Situação atual"];
export const PENDING_SHEET_HEADERS = [...INVENTORY_SHEET_HEADERS, "Tipo de ocorrência", "SEI", "Pendência detalhada"];
export const SUMMARY_SHEET_HEADERS = ["Código de despesa", "Elemento / item de despesa", "Quantidade", "Valor total (R$)"];

const thinBorder = {
  top: { style: "thin", color: { rgb: "D8E3DB" } },
  bottom: { style: "thin", color: { rgb: "D8E3DB" } },
  left: { style: "thin", color: { rgb: "D8E3DB" } },
  right: { style: "thin", color: { rgb: "D8E3DB" } },
};
const titleStyle = { fill: { patternType: "solid", fgColor: { rgb: "0B5D4B" } }, font: { bold: true, color: { rgb: "FFFFFF" }, sz: 16 }, alignment: { horizontal: "left", vertical: "center" } };
const subtitleStyle = { fill: { patternType: "solid", fgColor: { rgb: "EAF3EE" } }, font: { bold: true, color: { rgb: "173B30" } }, alignment: { horizontal: "left", vertical: "center" }, border: thinBorder };
const schoolInfoStyle = { ...subtitleStyle, font: { ...subtitleStyle.font, bold: false, sz: 10 }, alignment: { ...subtitleStyle.alignment, wrapText: true } };
const headerMain = { fill: { patternType: "solid", fgColor: { rgb: "0B5D4B" } }, font: { bold: true, color: { rgb: "FFFFFF" } }, alignment: { horizontal: "center", vertical: "center", wrapText: true }, border: thinBorder };
const headerDetail = { ...headerMain, fill: { patternType: "solid", fgColor: { rgb: "2F6F5E" } } };
const headerAction = { ...headerMain, fill: { patternType: "solid", fgColor: { rgb: "7A5A00" } } };
const bodyStyle = { alignment: { vertical: "top", wrapText: true }, border: thinBorder };
const bodyAltStyle = { ...bodyStyle, fill: { patternType: "solid", fgColor: { rgb: "F5F9F6" } } };
const totalStyle = { fill: { patternType: "solid", fgColor: { rgb: "E8F2EB" } }, font: { color: { rgb: "173B30" }, bold: true }, alignment: { horizontal: "right", vertical: "center" }, border: thinBorder };

type Align = "left" | "center" | "right";
type ColumnSpec = { width: number; align?: Align; money?: boolean; header?: "main" | "detail" | "action" };

// O Excel recusa o arquivo inteiro por uma célula inválida: remove caracteres de controle
// (proibidos em XML), limita o texto a 32.767 caracteres e troca números inválidos por 0.
const EXCEL_CELL_LIMIT = 32767;
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
export function sanitizeCell(value: unknown): unknown {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") return value.replace(INVALID_XML_CHARS, "").slice(0, EXCEL_CELL_LIMIT);
  return value ?? "";
}

function setStyle(sheet: XLSX.WorkSheet, address: string, style: any) {
  const cell = sheet[address] ?? { t: "z", v: "" };
  cell.s = style;
  sheet[address] = cell;
}

// Monta uma aba com título, subtítulo, linhas de identificação das escolas e tabela.
function buildTableSheet({ title, subtitle, schoolInfoRows, headers, columns, rows, totalRow }: { title: string; subtitle: string; schoolInfoRows: string[]; headers: string[]; columns: ColumnSpec[]; rows: unknown[][]; totalRow?: unknown[] }) {
  const lastCol = headers.length - 1;
  const headerRowIndex = 2 + schoolInfoRows.length;
  const dataStartRowIndex = headerRowIndex + 1;
  const dataEndRow = dataStartRowIndex + rows.length;
  const sheet = XLSX.utils.aoa_to_sheet([[title], [subtitle], ...schoolInfoRows.map(line => [line]), headers, ...rows, ...(totalRow ? [totalRow] : [])].map(row => row.map(sanitizeCell)));
  const lastRow = dataEndRow + (totalRow ? 1 : 0);
  sheet["!ref"] = `A1:${XLSX.utils.encode_col(lastCol)}${lastRow}`;
  sheet["!cols"] = columns.map(column => ({ wch: column.width }));
  sheet["!rows"] = [{ hpt: 30 }, { hpt: 24 }, ...schoolInfoRows.map(() => ({ hpt: 30 })), { hpt: 36 }, ...rows.map(() => ({ hpt: 30 })), ...(totalRow ? [{ hpt: 24 }] : [])];
  sheet["!merges"] = [
    XLSX.utils.decode_range(`A1:${XLSX.utils.encode_col(lastCol)}1`),
    XLSX.utils.decode_range(`A2:${XLSX.utils.encode_col(lastCol)}2`),
    ...schoolInfoRows.map((_, index) => XLSX.utils.decode_range(`A${index + 3}:${XLSX.utils.encode_col(lastCol)}${index + 3}`)),
  ];
  const headerRowNumber = headerRowIndex + 1;
  sheet["!autofilter"] = { ref: `A${headerRowNumber}:${XLSX.utils.encode_col(lastCol)}${Math.max(dataEndRow, headerRowNumber)}` };
  sheet["!tabColor"] = "0B5D4B";

  for (let col = 0; col <= lastCol; col += 1) {
    setStyle(sheet, XLSX.utils.encode_cell({ r: 0, c: col }), titleStyle);
    setStyle(sheet, XLSX.utils.encode_cell({ r: 1, c: col }), subtitleStyle);
    for (let rowIdx = 0; rowIdx < schoolInfoRows.length; rowIdx += 1) {
      setStyle(sheet, XLSX.utils.encode_cell({ r: rowIdx + 2, c: col }), schoolInfoStyle);
    }
    setStyle(sheet, XLSX.utils.encode_cell({ r: headerRowIndex, c: col }), columns[col].header === "detail" ? headerDetail : columns[col].header === "action" ? headerAction : headerMain);
  }
  for (let rowIdx = 0; rowIdx < rows.length; rowIdx += 1) {
    const base = rowIdx % 2 === 0 ? bodyAltStyle : bodyStyle;
    columns.forEach((column, col) => {
      const address = XLSX.utils.encode_cell({ r: dataStartRowIndex + rowIdx, c: col });
      setStyle(sheet, address, { ...base, alignment: { ...base.alignment, horizontal: column.align ?? "left" } });
      if (column.money) sheet[address].z = "R$ #,##0.00";
    });
  }
  if (totalRow) {
    columns.forEach((column, col) => {
      const address = XLSX.utils.encode_cell({ r: dataEndRow, c: col });
      setStyle(sheet, address, totalStyle);
      if (column.money) sheet[address].z = "R$ #,##0.00";
    });
  }
  return sheet;
}

const INVENTORY_COLUMNS: ColumnSpec[] = [
  { width: 18, align: "center" }, { width: 40 }, { width: 36 }, { width: 14, align: "center", header: "detail" }, { width: 32, header: "detail" },
  { width: 16, align: "center", header: "detail" }, { width: 12, align: "right", header: "detail" }, { width: 18, align: "right", money: true, header: "detail" },
  { width: 18, align: "right", money: true, header: "detail" }, { width: 24, align: "center" },
];

function inventoryRow(item: SchoolWorkspaceExportItem, categoryNames: Record<string, string>) {
  return [
    item.propertyNumber, item.description, item.technicalDetails ?? "", item.expenseCode, categoryNames[item.expenseCode] || "",
    item.conservationState ?? "", Number(item.quantity || 0), item.unitValue == null || item.unitValue === "" ? "" : Number(item.unitValue),
    Number(item.totalValue || 0), item.currentSituation ?? "",
  ];
}

// A pendência é gravada junto com o item e copia o patrimônio e a descrição dele;
// usa esses campos para recuperar o item completo do inventário.
function findIssueItem(issue: SchoolWorkspaceExportIssue, items: SchoolWorkspaceExportItem[]) {
  const sameProperty = items.filter(item => item.propertyNumber === (issue.propertyNumber ?? "") && item.schoolName === issue.schoolName);
  return sameProperty.find(item => item.description === issue.description) ?? (sameProperty.length === 1 ? sameProperty[0] : undefined);
}

const SCHOOL_COLUMN: ColumnSpec = { width: 36, header: "action" };

const DECREE_LABEL = "Decreto 49.312 de 14 de novembro 2026";

function schoolDirectoryKey(schoolCode?: string | null) {
  return String(schoolCode ?? "").trim().replace(/\.0$/, "").replace(/^0+(?=\d)/, "");
}

function schoolContactLine(school: SchoolExportIdentity) {
  const directory = SRE_SCHOOL_DIRECTORY[schoolDirectoryKey(school.schoolCode)];
  return [
    `Endereço: ${school.address || directory?.address || "Não informado"}`,
    `E-mail: ${directory?.email || school.email || "Não informado"}`,
    `Código SIAD: ${directory?.siadCode || school.siadCode || "Não informado"}`,
  ].join(" · ");
}

function schoolIdentificationLine(school: SchoolExportIdentity) {
  return [school.name, school.schoolCode ? `INEP ${school.schoolCode}` : null, school.city, DECREE_LABEL].filter(Boolean).join(" · ");
}

export function buildSchoolWorkspaceWorkbook({ year, school, schoolsForExport, items, consolidated, issues, categoryNames, issueLabels, includeSchoolColumn }: SchoolWorkspaceExportInput) {
  const withSchool = (headers: string[], columns: ColumnSpec[], rows: unknown[][], names: Array<string | undefined>) =>
    includeSchoolColumn
      ? { headers: ["Escola", ...headers], columns: [SCHOOL_COLUMN, ...columns], rows: rows.map((row, index) => [names[index] ?? "", ...row]) }
      : { headers, columns, rows };

  const schoolLine = includeSchoolColumn
    ? [school.name, school.city, `Ano ${year}`].filter(Boolean).join(" · ")
    : [school.name, DECREE_LABEL, school.schoolCode ? `INEP ${school.schoolCode}` : null, school.city, `Ano ${year}`].filter(Boolean).join(" · ");
  const schoolInfoRows = includeSchoolColumn && schoolsForExport?.length
    ? schoolsForExport.flatMap(entry => [schoolIdentificationLine(entry), schoolContactLine(entry)])
    : [schoolContactLine(school)];

  const inventoryTotal = items.reduce((sum, item) => sum + Number(item.totalValue || 0), 0);
  const inventoryQuantity = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const inventoryTable = withSchool(INVENTORY_SHEET_HEADERS, INVENTORY_COLUMNS, items.map(item => inventoryRow(item, categoryNames)), items.map(item => item.schoolName));
  const inventorySheet = buildTableSheet({
    title: "INVENTÁRIO DETALHADO",
    subtitle: `${schoolLine} · Itens: ${items.length}`,
    schoolInfoRows,
    ...inventoryTable,
    totalRow: [...(includeSchoolColumn ? [""] : []), "TOTAL REGISTRADO", "", "", "", "", "", inventoryQuantity, "", inventoryTotal, ""],
  });

  const summaryTotal = consolidated.reduce((sum, row) => sum + Number(row.totalValue || 0), 0);
  const summaryQuantity = consolidated.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const summarySheet = buildTableSheet({
    title: "RESUMO CONSOLIDADO",
    subtitle: `${schoolLine} · Quantidade e valores por código de despesa`,
    schoolInfoRows,
    headers: SUMMARY_SHEET_HEADERS,
    columns: [{ width: 20, align: "center" }, { width: 44 }, { width: 14, align: "right", header: "detail" }, { width: 20, align: "right", money: true, header: "detail" }],
    rows: consolidated.map(row => [row.expenseCode, row.element || "Não classificado", Number(row.quantity || 0), Number(row.totalValue || 0)]),
    totalRow: ["TOTAL GLOBAL", "", summaryQuantity, summaryTotal],
  });

  const pendingTable = withSchool(
    PENDING_SHEET_HEADERS,
    [...INVENTORY_COLUMNS, { width: 22, align: "center", header: "action" }, { width: 22, align: "center", header: "action" }, { width: 50, header: "action" }],
    issues.map(issue => {
      const item = findIssueItem(issue, items);
      const itemColumns = item ? inventoryRow(item, categoryNames) : [
        issue.propertyNumber ?? "", issue.description, "", "", "", issue.conservationState ?? "", Number(issue.quantity || 0), "",
        Number(issue.totalValue || 0), issue.currentSituation ?? "",
      ];
      return [...itemColumns, issueLabels[issue.issueType] || "Outra situação", issue.sei ?? "", issue.pendingDescription];
    }),
    issues.map(issue => issue.schoolName),
  );
  const pendingSheet = buildTableSheet({
    title: "PENDÊNCIAS E OCORRÊNCIAS",
    subtitle: `${schoolLine} · Total de ocorrências: ${issues.length}`,
    schoolInfoRows,
    ...pendingTable,
  });

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, inventorySheet, "Inventário Detalhado");
  XLSX.utils.book_append_sheet(workbook, summarySheet, "Resumo Consolidado");
  XLSX.utils.book_append_sheet(workbook, pendingSheet, "Pendências e Ocorrências");
  return workbook;
}

export function exportSchoolWorkspaceExcel(input: SchoolWorkspaceExportInput) {
  const slug = input.school.name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  XLSX.writeFile(buildSchoolWorkspaceWorkbook(input), `inventario-${slug || "escola"}-${input.year}.xlsx`, { compression: true });
}

type SchoolRecord = {
  school: SchoolExportIdentity;
  items: SchoolWorkspaceExportItem[];
  issues: SchoolWorkspaceExportIssue[];
};

// Planilha geral: mesmo modelo da planilha da escola, somando os dados das escolas informadas.
// Com uma única escola, o resultado é idêntico ao da planilha individual.
export function buildSchoolsWorkspaceInput({ year, records, categoryNames, issueLabels }: { year: number; records: SchoolRecord[]; categoryNames: Record<string, string>; issueLabels: Record<string, string> }): SchoolWorkspaceExportInput {
  const single = records.length === 1;
  const items = records.flatMap(record => record.items.map(item => ({ ...item, schoolName: record.school.name })));
  const issues = records.flatMap(record => record.issues.map(issue => ({ ...issue, schoolName: record.school.name })));
  const grouped = new Map<string, { expenseCode: string; element: string; quantity: number; totalValue: number }>();
  for (const item of items) {
    const row = grouped.get(item.expenseCode) ?? { expenseCode: item.expenseCode, element: categoryNames[item.expenseCode] || "", quantity: 0, totalValue: 0 };
    row.quantity += Number(item.quantity || 0);
    row.totalValue += Number(item.totalValue || 0);
    grouped.set(item.expenseCode, row);
  }
  return {
    year,
    school: single ? records[0].school : { name: "Todas as escolas", city: `${records.length} escolas` },
    schoolsForExport: single ? undefined : records.map(record => record.school),
    items,
    issues,
    consolidated: Array.from(grouped.values()).sort((a, b) => a.expenseCode.localeCompare(b.expenseCode, undefined, { numeric: true })),
    categoryNames,
    issueLabels,
    includeSchoolColumn: !single,
  };
}

import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import {
  budgetVsActualExportSheet,
  profitabilityExportSheet,
  type ExportSheet,
} from "@transport/shared";
import { requireLogisticsPermission } from "@/lib/logistics/context";
import { getBudgetVsActual, listTripProfitability } from "@/lib/logistics/finance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const YEAR_RE = /^\d{4}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXPENSE_TYPE_RE = /^[a-z0-9_]{1,50}$/i;

type ReportKind = "rentabilidad" | "presupuesto";

function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

function buildWorkbook(sheet: ExportSheet): ExcelJS.Workbook {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();
  const worksheet = workbook.addWorksheet(sheet.name.slice(0, 31));
  worksheet.addRow(sheet.columns);
  worksheet.getRow(1).font = { bold: true };
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  for (const row of sheet.rows) {
    worksheet.addRow(row);
  }
  worksheet.columns.forEach((column, index) => {
    const header = sheet.columns[index] ?? "";
    let width = header.length;
    for (const row of sheet.rows) {
      const cell = row[index];
      const len = cell == null ? 0 : String(cell).length;
      if (len > width) width = len;
    }
    column.width = Math.min(Math.max(width + 2, 10), 50);
  });
  return workbook;
}

export async function GET(request: NextRequest) {
  try {
    await requireLogisticsPermission("finance");
  } catch {
    return NextResponse.json({ error: "Acceso restringido" }, { status: 403 });
  }

  const params = request.nextUrl.searchParams;

  const kindParam = params.get("tipo") ?? "rentabilidad";
  if (kindParam !== "rentabilidad" && kindParam !== "presupuesto") {
    return badRequest("Tipo de reporte inválido");
  }
  const kind: ReportKind = kindParam;

  const month = params.get("mes");
  if (month && !MONTH_RE.test(month)) return badRequest("Mes inválido");

  const year = params.get("anio");
  if (year && !YEAR_RE.test(year)) return badRequest("Año inválido");

  const clientId = params.get("cliente");
  if (clientId && !UUID_RE.test(clientId)) return badRequest("Cliente inválido");

  const expenseType = params.get("gasto");
  if (expenseType && !EXPENSE_TYPE_RE.test(expenseType)) {
    return badRequest("Tipo de gasto inválido");
  }

  const filters = {
    month: month ?? undefined,
    year: year ? Number(year) : undefined,
    clientId: clientId ?? undefined,
    expenseType: expenseType ?? undefined,
  };

  let sheet: ExportSheet;
  try {
    if (kind === "presupuesto") {
      const rows = await getBudgetVsActual(filters);
      sheet = budgetVsActualExportSheet(rows);
    } else {
      const rows = await listTripProfitability(filters);
      sheet = profitabilityExportSheet(rows);
    }
  } catch {
    return NextResponse.json({ error: "No se pudo generar el reporte" }, { status: 500 });
  }

  const workbook = buildWorkbook(sheet);
  const buffer = await workbook.xlsx.writeBuffer();
  const suffix = month ?? year ?? "todo";
  const filename = `logistica-${kind}-${suffix}.xlsx`;

  return new Response(buffer as ArrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": XLSX_MIME,
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
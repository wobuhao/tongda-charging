import { Decimal } from 'decimal.js';
import { BUSINESS_TIMEZONE_OFFSET_MS } from '@tdcharge/shared';
import { HttpError } from '../auth/rbac.js';
import { toCsv } from '../../lib/csv.js';
import { buildXlsx, type XlsxCellValue } from '../../lib/xlsx-lite.js';

const MONTH_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface MonthlyReportQuery {
  /** 起始月份（含），格式 YYYY-MM */
  startMonth: string;
  /** 结束月份（含），格式 YYYY-MM */
  endMonth: string;
}

export interface ReportQueryWindow {
  startMs: number;
  endMs: number;
}

/** 按员工聚合的月度财务对账行 */
export interface MonthlyReportRow {
  empNo: string;
  empName: string;
  deptName: string;
  chargeCount: number;
  pvKwh: string;
  gridKwh: string;
  prepayTotalFen: number;
  actualTotalFen: number;
  refundTotalFen: number;
  /** 已完成表底核验的订单数 */
  meterCheckedOrders: number;
  /** 表底核验异常（如断网补报缺失）订单数 */
  meterAbnormalOrders: number;
}

export interface ReportRepository {
  listMonthlyRows(window: ReportQueryWindow): Promise<MonthlyReportRow[]>;
}

export const REPORT_HEADER = [
  '员工姓名',
  '工号',
  '部门',
  '充电次数',
  '光伏电量(kWh)',
  '市电电量(kWh)',
  '预付总额(元)',
  '实扣电费(元)',
  '原路退差总额(元)',
  '表底核验摘要',
] as const;

/** 分 → 元（两位小数，Decimal 运算避免浮点误差） */
export function fenToYuan(fen: number): string {
  return new Decimal(fen).div(100).toFixed(2);
}

function parseMonth(month: string): { year: number; monthIndex: number } {
  const matched = MONTH_RE.exec(month);
  if (!matched) throw new HttpError(400, `月份格式必须为 YYYY-MM: ${month}`);
  return { year: Number(matched[1]), monthIndex: Number(matched[2]) - 1 };
}

function monthStartMs(month: string, tzOffsetMs: number): number {
  const { year, monthIndex } = parseMonth(month);
  return Date.UTC(year, monthIndex, 1) - tzOffsetMs;
}

/** 解析并校验起止月份，转换为业务时区下的闭开区间毫秒窗口 */
export function resolveQueryWindow(
  query: MonthlyReportQuery,
  tzOffsetMs: number = BUSINESS_TIMEZONE_OFFSET_MS
): ReportQueryWindow {
  const startMs = monthStartMs(query.startMonth, tzOffsetMs);
  const { year, monthIndex } = parseMonth(query.endMonth);
  const endMs = Date.UTC(year, monthIndex + 1, 1) - tzOffsetMs;
  if (endMs <= startMs) {
    throw new HttpError(400, `结束月份不得早于起始月份: ${query.startMonth} ~ ${query.endMonth}`);
  }
  return { startMs, endMs };
}

function meterSummary(row: MonthlyReportRow): string {
  return `${row.meterCheckedOrders} 单已核验 / ${row.meterAbnormalOrders} 单异常`;
}

/** 渲染报表矩阵（表头 + 明细 + 合计行），供 CSV / XLSX 共用，保证两种格式内容完全一致 */
export function renderReportRows(rows: MonthlyReportRow[]): XlsxCellValue[][] {
  const totals = {
    chargeCount: 0,
    pvKwh: new Decimal(0),
    gridKwh: new Decimal(0),
    prepayFen: 0,
    actualFen: 0,
    refundFen: 0,
    checked: 0,
    abnormal: 0,
  };

  const body: XlsxCellValue[][] = rows.map((row) => {
    totals.chargeCount += row.chargeCount;
    totals.pvKwh = totals.pvKwh.plus(new Decimal(row.pvKwh));
    totals.gridKwh = totals.gridKwh.plus(new Decimal(row.gridKwh));
    totals.prepayFen += row.prepayTotalFen;
    totals.actualFen += row.actualTotalFen;
    totals.refundFen += row.refundTotalFen;
    totals.checked += row.meterCheckedOrders;
    totals.abnormal += row.meterAbnormalOrders;

    return [
      row.empName,
      row.empNo,
      row.deptName,
      row.chargeCount,
      row.pvKwh,
      row.gridKwh,
      fenToYuan(row.prepayTotalFen),
      fenToYuan(row.actualTotalFen),
      fenToYuan(row.refundTotalFen),
      meterSummary(row),
    ];
  });

  const totalRow: XlsxCellValue[] = [
    '合计',
    '',
    '',
    totals.chargeCount,
    totals.pvKwh.toFixed(3),
    totals.gridKwh.toFixed(3),
    fenToYuan(totals.prepayFen),
    fenToYuan(totals.actualFen),
    fenToYuan(totals.refundFen),
    `${totals.checked} 单已核验 / ${totals.abnormal} 单异常`,
  ];

  return [[...REPORT_HEADER], ...body, totalRow];
}

/**
 * 月度财务对账报表导出服务：
 * 按起止月份聚合员工充电次数、光伏/市电电量、预付/实扣/原路退差金额与断路器表底核验摘要，
 * 并发输出标准 CSV（含 UTF-8 BOM）与 .xlsx。
 */
export class MonthlyReportExportService {
  constructor(private readonly repo: ReportRepository) {}

  buildRows(query: MonthlyReportQuery): Promise<MonthlyReportRow[]> {
    return this.repo.listMonthlyRows(resolveQueryWindow(query));
  }

  async exportCsv(query: MonthlyReportQuery): Promise<string> {
    const rows = await this.buildRows(query);
    return toCsv(renderReportRows(rows));
  }

  async exportXlsx(query: MonthlyReportQuery): Promise<Uint8Array> {
    const rows = await this.buildRows(query);
    return buildXlsx({ name: '财务对账报表', rows: renderReportRows(rows) });
  }
}

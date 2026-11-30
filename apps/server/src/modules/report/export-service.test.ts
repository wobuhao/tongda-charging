import { describe, expect, it } from 'vitest';
import { BUSINESS_TIMEZONE_OFFSET_MS } from '@tdcharge/shared';
import { HttpError } from '../auth/rbac.js';
import { parseCsv } from '../../lib/csv.js';
import { readXlsxFirstSheet } from '../../lib/xlsx-lite.js';
import {
  MonthlyReportExportService,
  REPORT_HEADER,
  fenToYuan,
  renderReportRows,
  resolveQueryWindow,
  type MonthlyReportRow,
  type ReportQueryWindow,
  type ReportRepository,
} from './export-service.js';

const SAMPLE_ROWS: MonthlyReportRow[] = [
  {
    empNo: 'E001',
    empName: '张三',
    deptName: '生产部',
    chargeCount: 3,
    pvKwh: '12.500',
    gridKwh: '7.250',
    prepayTotalFen: 9000,
    actualTotalFen: 6200,
    refundTotalFen: 2800,
    meterCheckedOrders: 3,
    meterAbnormalOrders: 0,
  },
  {
    empNo: 'E002',
    empName: '李四',
    deptName: '财务部',
    chargeCount: 1,
    pvKwh: '4.000',
    gridKwh: '0.000',
    prepayTotalFen: 3000,
    actualTotalFen: 2100,
    refundTotalFen: 900,
    meterCheckedOrders: 0,
    meterAbnormalOrders: 1,
  },
];

class FakeReportRepository implements ReportRepository {
  lastWindow: ReportQueryWindow | null = null;

  constructor(private readonly rows: MonthlyReportRow[] = SAMPLE_ROWS) {}

  async listMonthlyRows(window: ReportQueryWindow): Promise<MonthlyReportRow[]> {
    this.lastWindow = window;
    return this.rows;
  }
}

describe('resolveQueryWindow', () => {
  it('按业务时区 UTC+8 换算起止月份的闭开区间', () => {
    const window = resolveQueryWindow({ startMonth: '2026-03', endMonth: '2026-03' });
    expect(window.startMs).toBe(Date.UTC(2026, 2, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
    expect(window.endMs).toBe(Date.UTC(2026, 3, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
  });

  it('跨年区间能正确跨月推进结束时间', () => {
    const window = resolveQueryWindow({ startMonth: '2025-12', endMonth: '2026-01' });
    expect(window.startMs).toBe(Date.UTC(2025, 11, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
    expect(window.endMs).toBe(Date.UTC(2026, 1, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
  });

  it('非法月份格式抛出 400', () => {
    expect(() => resolveQueryWindow({ startMonth: '2026-13', endMonth: '2026-13' })).toThrow(HttpError);
    expect(() => resolveQueryWindow({ startMonth: '202603', endMonth: '2026-03' })).toThrow(/YYYY-MM/);
  });

  it('逆序月份区间抛出 400', () => {
    try {
      resolveQueryWindow({ startMonth: '2026-05', endMonth: '2026-03' });
      throw new Error('应当抛出异常');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      expect((error as HttpError).statusCode).toBe(400);
    }
  });
});

describe('fenToYuan', () => {
  it('分为单位精确换算为两位小数元', () => {
    expect(fenToYuan(8300)).toBe('83.00');
    expect(fenToYuan(0)).toBe('0.00');
    expect(fenToYuan(3700)).toBe('37.00');
  });
});

describe('renderReportRows', () => {
  it('渲染表头、明细与合计行且合计口径正确', () => {
    const matrix = renderReportRows(SAMPLE_ROWS);
    expect(matrix[0]).toEqual([...REPORT_HEADER]);
    expect(matrix).toHaveLength(SAMPLE_ROWS.length + 2);

    const detail = matrix[1]!;
    expect(detail[0]).toBe('张三');
    expect(detail[1]).toBe('E001');
    expect(detail[6]).toBe('90.00');
    expect(detail[7]).toBe('62.00');
    expect(detail[8]).toBe('28.00');
    expect(detail[9]).toBe('3 单已核验 / 0 单异常');

    const total = matrix[matrix.length - 1]!;
    expect(total[0]).toBe('合计');
    expect(total[3]).toBe(4);
    expect(total[4]).toBe('16.500');
    expect(total[5]).toBe('7.250');
    expect(total[6]).toBe('120.00');
    expect(total[7]).toBe('83.00');
    expect(total[8]).toBe('37.00');
    expect(total[9]).toBe('3 单已核验 / 1 单异常');
  });

  it('空数据只输出表头与全零合计行', () => {
    const matrix = renderReportRows([]);
    expect(matrix).toHaveLength(2);
    expect(matrix[1]![3]).toBe(0);
    expect(matrix[1]![6]).toBe('0.00');
  });
});

describe('MonthlyReportExportService', () => {
  it('查询窗口按起止月份下推给仓储层', async () => {
    const repo = new FakeReportRepository();
    const service = new MonthlyReportExportService(repo);
    await service.buildRows({ startMonth: '2026-03', endMonth: '2026-04' });
    expect(repo.lastWindow).not.toBeNull();
    expect(repo.lastWindow!.startMs).toBe(Date.UTC(2026, 2, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
    expect(repo.lastWindow!.endMs).toBe(Date.UTC(2026, 4, 1) - BUSINESS_TIMEZONE_OFFSET_MS);
  });

  it('导出的 CSV 含 UTF-8 BOM、中文表头与元为单位的金额', async () => {
    const service = new MonthlyReportExportService(new FakeReportRepository());
    const csv = await service.exportCsv({ startMonth: '2026-03', endMonth: '2026-03' });

    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('员工姓名');
    expect(csv).toContain('原路退差总额(元)');

    const matrix = parseCsv(csv);
    expect(matrix).toHaveLength(SAMPLE_ROWS.length + 2);
    expect(matrix[0]).toEqual([...REPORT_HEADER]);
    expect(matrix[1]![6]).toBe('90.00');
    expect(matrix[matrix.length - 1]![0]).toBe('合计');
  });

  it('导出的 XLSX 可被零依赖解码器回读且内容与 CSV 一致', async () => {
    const service = new MonthlyReportExportService(new FakeReportRepository());
    const bytes = await service.exportXlsx({ startMonth: '2026-03', endMonth: '2026-03' });
    expect(bytes.length).toBeGreaterThan(0);

    const matrix = readXlsxFirstSheet(bytes);
    expect(matrix[0]).toEqual([...REPORT_HEADER]);
    expect(matrix).toHaveLength(SAMPLE_ROWS.length + 2);
    expect(matrix[1]![0]).toBe('张三');
    expect(matrix[1]![7]).toBe('62.00');
    expect(matrix[2]![9]).toBe('0 单已核验 / 1 单异常');
    expect(matrix[matrix.length - 1]![1]).toBe('');
    expect(matrix[matrix.length - 1]![6]).toBe('120.00');
  });

  it('无数据时导出报表仅含表头与合计行', async () => {
    const service = new MonthlyReportExportService(new FakeReportRepository([]));
    const matrix = parseCsv(await service.exportCsv({ startMonth: '2026-03', endMonth: '2026-03' }));
    expect(matrix).toHaveLength(2);
    expect(matrix[1]![0]).toBe('合计');
  });
});

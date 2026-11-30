import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertPermission, type PermissionChecker, type PrincipalResolver } from '../auth/rbac.js';
import { parseWith } from '../http.js';
import type { MonthlyReportExportService } from './export-service.js';

const MonthRangeQuerySchema = z.object({
  startMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '月份格式必须为 YYYY-MM'),
  endMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, '月份格式必须为 YYYY-MM'),
});

export interface ReportRouteDeps {
  resolvePrincipal: PrincipalResolver;
  checkPermission?: PermissionChecker;
  service: MonthlyReportExportService;
}

/** 月度财务对账报表：JSON 查询 + CSV / XLSX 下载 */
export function registerReportRoutes(app: FastifyInstance, deps: ReportRouteDeps): void {
  app.get('/api/v1/admin/report/monthly', async (request) => {
    await assertPermission(deps.resolvePrincipal(request), 'report:view', deps.checkPermission);
    const query = parseWith(MonthRangeQuerySchema, request.query);
    const items = await deps.service.buildRows(query);
    return { items, total: items.length };
  });

  app.get('/api/v1/admin/report/monthly.csv', async (request, reply) => {
    await assertPermission(deps.resolvePrincipal(request), 'report:view', deps.checkPermission);
    const query = parseWith(MonthRangeQuerySchema, request.query);
    const csv = await deps.service.exportCsv(query);
    return reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="monthly-report_${query.startMonth}_${query.endMonth}.csv"`)
      .send(csv);
  });

  app.get('/api/v1/admin/report/monthly.xlsx', async (request, reply) => {
    await assertPermission(deps.resolvePrincipal(request), 'report:view', deps.checkPermission);
    const query = parseWith(MonthRangeQuerySchema, request.query);
    const bytes = await deps.service.exportXlsx(query);
    return reply
      .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('content-disposition', `attachment; filename="monthly-report_${query.startMonth}_${query.endMonth}.xlsx"`)
      .send(Buffer.from(bytes));
  });
}

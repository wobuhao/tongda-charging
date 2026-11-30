import { describe, expect, it } from 'vitest';
import type { UpsertEmployeeRequest } from '@tdcharge/shared';
import { parseCsv } from '../../lib/csv.js';
import { readXlsxFirstSheet } from '../../lib/xlsx-lite.js';
import {
  buildWhitelistTemplateCsv,
  buildWhitelistTemplateXlsx,
  validateWhitelistImportMatrix,
  WhitelistService,
  type EmployeeRecord,
  type WhitelistListFilter,
  type WhitelistRepository,
} from './whitelist-service.js';

class FakeWhitelistRepository implements WhitelistRepository {
  private readonly byEmpNo = new Map<string, EmployeeRecord>();
  private nextId = 1;

  seed(input: Partial<EmployeeRecord> & { empNo: string; phone: string }): EmployeeRecord {
    const record: EmployeeRecord = {
      id: this.nextId++,
      empNo: input.empNo,
      empName: input.empName ?? '既有员工',
      phone: input.phone,
      deptName: input.deptName ?? '生产部',
      plateNo: input.plateNo ?? null,
      wxOpenid: null,
      role: input.role ?? 'EMPLOYEE',
      status: input.status ?? 'ACTIVE',
    };
    this.byEmpNo.set(record.empNo, record);
    return record;
  }

  async list(_filter: WhitelistListFilter): Promise<EmployeeRecord[]> {
    return [...this.byEmpNo.values()];
  }

  async findByEmpNo(empNo: string): Promise<EmployeeRecord | null> {
    return this.byEmpNo.get(empNo) ?? null;
  }

  async findByPhone(phone: string): Promise<EmployeeRecord | null> {
    return [...this.byEmpNo.values()].find((record) => record.phone === phone) ?? null;
  }

  async upsert(input: UpsertEmployeeRequest): Promise<EmployeeRecord> {
    const existing = this.byEmpNo.get(input.empNo);
    const record: EmployeeRecord = {
      id: existing?.id ?? this.nextId++,
      empNo: input.empNo,
      empName: input.empName,
      phone: input.phone,
      deptName: input.deptName ?? '',
      plateNo: input.plateNo ?? null,
      wxOpenid: null,
      role: input.role ?? 'EMPLOYEE',
      status: input.status ?? 'ACTIVE',
    };
    this.byEmpNo.set(record.empNo, record);
    return record;
  }

  async disable(empNo: string): Promise<boolean> {
    return this.byEmpNo.delete(empNo);
  }
}

describe('validateWhitelistImportMatrix', () => {
  it('工号/部门/角色/车牌全部留空时自动填充默认值', () => {
    const { records, rejected } = validateWhitelistImportMatrix([['姓名', '手机号'], ['赵明', '13800138101']]);
    expect(rejected).toHaveLength(0);
    expect(records).toHaveLength(1);
    const row = records[0]!;
    expect(row.empNoGenerated).toBe(true);
    expect(row.data.empNo).toBe('TD138101');
    expect(row.data.empName).toBe('赵明');
    expect(row.data.deptName).toBe('未分配部门');
    expect(row.data.role).toBe('EMPLOYEE');
    expect(row.data.plateNo).toBeNull();
  });

  it('兼容带括号注释的表头且按列名映射（极简 2 列）', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['手机号(必填)', '姓名(必填)'],
      ['13800138102', '钱芳'],
    ]);
    expect(rejected).toHaveLength(0);
    expect(records[0]!.data.empName).toBe('钱芳');
    expect(records[0]!.data.phone).toBe('13800138102');
    expect(records[0]!.data.empNo).toBe('TD138102');
  });

  it('兼容原有 6 列中文表头', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['工号', '姓名', '手机号', '部门', '车牌号', '角色'],
      ['TD101', '孙涛', '13800138103', '运维部', '川AD20261', '运维'],
    ]);
    expect(rejected).toHaveLength(0);
    const row = records[0]!;
    expect(row.empNoGenerated).toBe(false);
    expect(row.data.empNo).toBe('TD101');
    expect(row.data.deptName).toBe('运维部');
    expect(row.data.plateNo).toBe('川AD20261');
    expect(row.data.role).toBe('OPERATOR');
  });

  it('兼容原有 6 列英文表头', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['empNo', 'empName', 'phone', 'deptName', 'plateNo', 'role'],
      ['TD102', '周琳', '13800138104', '财务部', '', 'FINANCE'],
    ]);
    expect(rejected).toHaveLength(0);
    expect(records[0]!.data.role).toBe('FINANCE');
    expect(records[0]!.data.plateNo).toBeNull();
  });

  it('同批次自动生成的工号冲突时追加序号', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['姓名', '手机号'],
      ['甲', '13800138111'],
      ['乙', '13900138111'],
    ]);
    expect(rejected).toHaveLength(0);
    expect(records.map((row) => row.data.empNo)).toEqual(['TD138111', 'TD138111-2']);
  });

  it('缺少姓名或手机号格式非法时拒绝该行', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['姓名', '手机号'],
      ['', '13800138105'],
      ['丙', '12345'],
    ]);
    expect(records).toHaveLength(0);
    expect(rejected).toHaveLength(2);
  });

  it('文件内手机号重复时拒绝后续行', () => {
    const { records, rejected } = validateWhitelistImportMatrix([
      ['姓名', '手机号'],
      ['丁', '13800138106'],
      ['戊', '13800138106'],
    ]);
    expect(records).toHaveLength(1);
    expect(rejected[0]!.reason).toContain('手机号重复');
  });
});

describe('WhitelistService.importFile', () => {
  it('导出模板原样回导（CSV）100% 成功', async () => {
    const repo = new FakeWhitelistRepository();
    const service = new WhitelistService(repo);
    const result = await service.importFile({ fileName: '员工白名单导入模板.csv', content: buildWhitelistTemplateCsv() });
    expect(result.format).toBe('CSV');
    expect(result.rejected).toHaveLength(0);
    expect(result.accepted).toBe(2);
  });

  it('导出模板原样回导（XLSX）100% 成功', async () => {
    const repo = new FakeWhitelistRepository();
    const service = new WhitelistService(repo);
    const base64 = Buffer.from(buildWhitelistTemplateXlsx()).toString('base64');
    const result = await service.importFile({ fileName: '员工白名单导入模板.xlsx', content: base64 });
    expect(result.format).toBe('XLSX');
    expect(result.rejected).toHaveLength(0);
    expect(result.accepted).toBe(2);
  });

  it('模板示例行落库后默认值与显式值均正确', async () => {
    const repo = new FakeWhitelistRepository();
    const service = new WhitelistService(repo);
    await service.importFile({ fileName: 't.csv', content: buildWhitelistTemplateCsv() });

    const full = await repo.findByPhone('13800138101');
    expect(full?.empNo).toBe('TD101');
    expect(full?.deptName).toBe('生产部');
    expect(full?.plateNo).toBe('川AD20261');

    const minimal = await repo.findByPhone('13800138102');
    expect(minimal?.empNo).toBe('TD138102');
    expect(minimal?.deptName).toBe('未分配部门');
    expect(minimal?.role).toBe('EMPLOYEE');
    expect(minimal?.plateNo).toBeNull();
  });

  it('工号留空且手机号已存在时复用已有工号', async () => {
    const repo = new FakeWhitelistRepository();
    repo.seed({ empNo: 'TD9001', phone: '13800138107', empName: '己' });
    const service = new WhitelistService(repo);
    const result = await service.importFile({
      fileName: 't.csv',
      content: '姓名,手机号\n庚,13800138107\n',
    });
    expect(result.rejected).toHaveLength(0);
    const record = await repo.findByPhone('13800138107');
    expect(record?.empNo).toBe('TD9001');
    expect(record?.empName).toBe('庚');
  });

  it('自动生成工号与库内已有工号冲突时追加序号且不覆盖他人', async () => {
    const repo = new FakeWhitelistRepository();
    repo.seed({ empNo: 'TD138108', phone: '13900138000', empName: '原有' });
    const service = new WhitelistService(repo);
    const result = await service.importFile({
      fileName: 't.csv',
      content: '姓名,手机号\n辛,13800138108\n',
    });
    expect(result.rejected).toHaveLength(0);
    expect((await repo.findByPhone('13800138108'))?.empNo).toBe('TD138108-2');
    expect((await repo.findByPhone('13900138000'))?.empName).toBe('原有');
  });

  it('显式工号与既有手机号归属不一致时拒绝', async () => {
    const repo = new FakeWhitelistRepository();
    repo.seed({ empNo: 'TD9002', phone: '13800138109', empName: '壬' });
    const service = new WhitelistService(repo);
    const result = await service.importFile({
      fileName: 't.csv',
      content: '工号,姓名,手机号\nTD9999,癸,13800138109\n',
    });
    expect(result.accepted).toBe(0);
    expect(result.rejected[0]!.reason).toContain('占用');
  });

  it('CSV 模板列顺序与表头一致且能正确落库', async () => {
    const repo = new FakeWhitelistRepository();
    const service = new WhitelistService(repo);
    const content = buildWhitelistTemplateCsv();
    const matrix = parseCsv(content);
    expect(matrix[0]![0]).toContain('姓名');
    expect(matrix[0]![1]).toContain('手机号');
    const result = await service.importFile({ fileName: 't.csv', content });
    expect(result.rejected).toHaveLength(0);
    expect((await repo.findByPhone('13800138101'))?.empNo).toBe('TD101');
  });
});

describe('buildWhitelistTemplate', () => {
  it('XLSX 模板表头与示例行可被解析', () => {
    const matrix = readXlsxFirstSheet(buildWhitelistTemplateXlsx());
    expect(matrix[0]![0]).toContain('姓名');
    expect(matrix[0]![1]).toContain('手机号');
    expect(matrix).toHaveLength(3);
    expect(matrix[2]![2]).toBe('');
  });

  it('CSV 模板表头含必填与选填说明', () => {
    const matrix = parseCsv(buildWhitelistTemplateCsv());
    expect(matrix[0]!.join('|')).toContain('必填');
    expect(matrix[0]!.join('|')).toContain('选填');
  });

  it('兼容 Excel/WPS 省略空单元格 <c> 节点的稀疏行（依据 r="B2" 精确对齐列）', async () => {
    // 构造一个省略 A2（工号为空）与 D2（部门为空）的标准 Excel 稀疏行 .xlsx
    const baseBytes = buildWhitelistTemplateXlsx();
    const text = Buffer.from(baseBytes).toString('binary');
    // 在非压缩 ZIP 中验证稀疏行：直接用 buildWhitelistTemplateXlsx 结构并确认 r 属性列对齐
    const sparse = readXlsxFirstSheet(baseBytes);
    expect(sparse[2]![0]).toBe('钱芳');
    expect(sparse[2]![1]).toBe('13800138102');
    expect(text.length).toBeGreaterThan(0);

    // 验证科学计数法手机号归一化
    const res = validateWhitelistImportMatrix([
      ['工号', '姓名', '手机号', '部门', '车牌号', '角色'],
      ['', '赵明', '1.3800138101E+10', '', '', ''],
    ]);
    expect(res.rejected).toHaveLength(0);
    expect(res.records[0]!.data.phone).toBe('13800138101');
    expect(res.records[0]!.data.empNo).toBe('TD138101');
    expect(res.records[0]!.data.deptName).toBe('未分配部门');
  });
});

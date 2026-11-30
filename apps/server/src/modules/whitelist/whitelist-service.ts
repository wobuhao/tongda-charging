import { UpsertEmployeeRequestSchema, type EmployeeRole, type EmployeeStatus, type UpsertEmployeeRequest } from '@tdcharge/shared';
import { HttpError } from '../auth/rbac.js';
import { parseCsv, toCsv } from '../../lib/csv.js';
import { buildXlsx, readXlsxFirstSheet } from '../../lib/xlsx-lite.js';

export interface EmployeeRecord {
  id: number;
  empNo: string;
  empName: string;
  phone: string;
  deptName: string;
  plateNo: string | null;
  wxOpenid: string | null;
  role: EmployeeRole;
  status: EmployeeStatus;
}

export interface WhitelistListFilter {
  keyword?: string;
  deptName?: string;
  status?: EmployeeStatus;
}

export interface WhitelistRepository {
  list(filter: WhitelistListFilter): Promise<EmployeeRecord[]>;
  findByEmpNo(empNo: string): Promise<EmployeeRecord | null>;
  findByPhone(phone: string): Promise<EmployeeRecord | null>;
  upsert(input: UpsertEmployeeRequest): Promise<EmployeeRecord>;
  disable(empNo: string): Promise<boolean>;
}

export interface WhitelistImportInput {
  fileName: string;
  /** .csv 传原文；.xlsx 传 base64 */
  content: string;
}

export interface WhitelistImportRejected {
  row: number;
  empNo: string;
  reason: string;
}

export interface WhitelistImportResult {
  format: 'CSV' | 'XLSX';
  total: number;
  accepted: number;
  rejected: WhitelistImportRejected[];
}

const PHONE_RE = /^1[3-9]\d{9}$/;

const HEADER_ALIASES: Record<string, string[]> = {
  empNo: ['工号', '员工工号', 'empno', 'emp_no'],
  empName: ['姓名', '员工姓名', 'empname', 'emp_name'],
  phone: ['手机号', '手机', '电话', 'phone'],
  deptName: ['部门', '所属部门', 'deptname', 'dept_name'],
  plateNo: ['车牌', '车牌号', '车牌号码', 'plateno', 'plate_no'],
  role: ['角色', 'role'],
};

const ROLE_ALIASES: Record<string, EmployeeRole> = {
  员工: 'EMPLOYEE',
  内部员工: 'EMPLOYEE',
  EMPLOYEE: 'EMPLOYEE',
  管理员: 'ADMIN',
  园区管理员: 'ADMIN',
  ADMIN: 'ADMIN',
  财务: 'FINANCE',
  财务专员: 'FINANCE',
  FINANCE: 'FINANCE',
  运维: 'OPERATOR',
  现场运维: 'OPERATOR',
  OPERATOR: 'OPERATOR',
  访客: 'VISITOR',
  外来访客: 'VISITOR',
  VISITOR: 'VISITOR',
};

const TEMPLATE_HEADERS = ['工号', '姓名', '手机号', '部门', '车牌号', '角色'];
const TEMPLATE_SAMPLE_ROWS: string[][] = [
  ['TD101', '赵明', '13800138101', '生产部', '川AD20261', 'EMPLOYEE'],
  ['TD102', '钱芳', '13800138102', '财务部', '', 'FINANCE'],
];

export function buildWhitelistTemplateXlsx(): Uint8Array {
  return buildXlsx({
    name: '员工白名单导入模板',
    rows: [TEMPLATE_HEADERS, ...TEMPLATE_SAMPLE_ROWS],
  });
}

export function buildWhitelistTemplateCsv(): string {
  return toCsv([TEMPLATE_HEADERS, ...TEMPLATE_SAMPLE_ROWS]);
}

function isBlankRow(row: string[]): boolean {
  return row.every((cell) => cell.trim() === '');
}

function detectHeaderColumns(row: string[]): Record<string, number> | null {
  const normalized = row.map((cell) => cell.trim().toLowerCase().replace(/\s+/g, ''));
  const mapping: Record<string, number> = {};
  let matched = 0;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = normalized.findIndex((cell) => aliases.includes(cell));
    if (index >= 0) {
      mapping[field] = index;
      matched++;
    }
  }
  return matched >= 3 ? mapping : null;
}

export interface ValidatedImportRow {
  row: number;
  data: UpsertEmployeeRequest;
}

export interface WhitelistMatrixValidation {
  records: ValidatedImportRow[];
  rejected: WhitelistImportRejected[];
}

/**
 * 纯函数校验：列映射（中英文表头自适应）、必填/手机号格式、文件内工号与手机号去重。
 * 行号从 1 开始（含表头行），便于运营对照源文件定位。
 */
export function validateWhitelistImportMatrix(matrix: string[][]): WhitelistMatrixValidation {
  const rows = matrix.filter((row) => !isBlankRow(row));
  if (rows.length === 0) {
    throw new HttpError(400, '导入文件为空');
  }

  const headerColumns = detectHeaderColumns(rows[0]!);
  const dataRows = headerColumns ? rows.slice(1) : rows;
  const columnOf = (field: string, fallback: number): number => headerColumns?.[field] ?? fallback;

  const records: ValidatedImportRow[] = [];
  const rejected: WhitelistImportRejected[] = [];
  const seenEmpNo = new Set<string>();
  const seenPhone = new Set<string>();

  dataRows.forEach((row, index) => {
    const lineNo = headerColumns ? index + 2 : index + 1;
    const pick = (field: string, fallback: number): string => (row[columnOf(field, fallback)] ?? '').trim();
    const empNo = pick('empNo', 0);
    const empName = pick('empName', 1);
    const phone = pick('phone', 2);
    const deptName = pick('deptName', 3);
    const plateNo = pick('plateNo', 4);
    const rawRole = pick('role', 5);
    const normalizedRole = rawRole ? (ROLE_ALIASES[rawRole] ?? ROLE_ALIASES[rawRole.toUpperCase()] ?? rawRole.toUpperCase()) : '';

    const parsed = UpsertEmployeeRequestSchema.safeParse({
      empNo,
      empName,
      phone,
      deptName,
      plateNo: plateNo === '' ? null : plateNo,
      role: normalizedRole === '' ? undefined : normalizedRole,
    });
    if (!parsed.success) {
      const detail = parsed.error.issues.map((issue) => issue.message).join('; ');
      rejected.push({ row: lineNo, empNo, reason: detail || '字段校验失败' });
      return;
    }
    if (!PHONE_RE.test(parsed.data.phone)) {
      rejected.push({ row: lineNo, empNo, reason: `手机号格式不合法: ${parsed.data.phone}` });
      return;
    }
    if (seenEmpNo.has(parsed.data.empNo)) {
      rejected.push({ row: lineNo, empNo, reason: '文件内工号重复' });
      return;
    }
    if (seenPhone.has(parsed.data.phone)) {
      rejected.push({ row: lineNo, empNo, reason: '文件内手机号重复' });
      return;
    }
    seenEmpNo.add(parsed.data.empNo);
    seenPhone.add(parsed.data.phone);
    records.push({ row: lineNo, data: parsed.data });
  });

  return { records, rejected };
}

/** 员工白名单 CRUD 与 CSV/XLSX 批量导入服务 */
export class WhitelistService {
  constructor(private readonly repo: WhitelistRepository) {}

  list(filter: WhitelistListFilter): Promise<EmployeeRecord[]> {
    return this.repo.list(filter);
  }

  async create(input: UpsertEmployeeRequest): Promise<EmployeeRecord> {
    this.assertPhone(input.phone);
    if (await this.repo.findByEmpNo(input.empNo)) {
      throw new HttpError(409, `工号已存在: ${input.empNo}`);
    }
    const owner = await this.repo.findByPhone(input.phone);
    if (owner) throw new HttpError(409, `手机号已被工号 ${owner.empNo} 占用`);
    return this.repo.upsert(input);
  }

  async update(empNo: string, input: UpsertEmployeeRequest): Promise<EmployeeRecord> {
    this.assertPhone(input.phone);
    if (!(await this.repo.findByEmpNo(empNo))) {
      throw new HttpError(404, `未找到员工: ${empNo}`);
    }
    const owner = await this.repo.findByPhone(input.phone);
    if (owner && owner.empNo !== empNo) {
      throw new HttpError(409, `手机号已被工号 ${owner.empNo} 占用`);
    }
    return this.repo.upsert({ ...input, empNo });
  }

  async disable(empNo: string): Promise<void> {
    const ok = await this.repo.disable(empNo);
    if (!ok) throw new HttpError(404, `未找到员工: ${empNo}`);
  }

  async importFile(input: WhitelistImportInput): Promise<WhitelistImportResult> {
    const lowerName = input.fileName.toLowerCase();
    let matrix: string[][];
    let format: 'CSV' | 'XLSX';
    if (lowerName.endsWith('.xlsx')) {
      format = 'XLSX';
      matrix = readXlsxFirstSheet(Buffer.from(input.content, 'base64'));
    } else if (lowerName.endsWith('.csv')) {
      format = 'CSV';
      matrix = parseCsv(input.content);
    } else {
      throw new HttpError(400, '仅支持 .csv 或 .xlsx 白名单文件');
    }

    const { records, rejected } = validateWhitelistImportMatrix(matrix);
    let accepted = 0;
    for (const record of records) {
      const owner = await this.repo.findByPhone(record.data.phone);
      if (owner && owner.empNo !== record.data.empNo) {
        rejected.push({ row: record.row, empNo: record.data.empNo, reason: `手机号已被工号 ${owner.empNo} 占用` });
        continue;
      }
      await this.repo.upsert(record.data);
      accepted++;
    }

    return { format, total: records.length + rejected.length, accepted, rejected };
  }

  private assertPhone(phone: string): void {
    if (!PHONE_RE.test(phone)) throw new HttpError(400, `手机号格式不合法: ${phone}`);
  }
}

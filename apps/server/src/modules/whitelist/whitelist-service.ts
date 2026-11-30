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
  remove?(empNo: string): Promise<EmployeeRecord | null>;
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

const DEFAULT_DEPT_NAME = '未分配部门';
const DEFAULT_ROLE: EmployeeRole = 'EMPLOYEE';

const TEMPLATE_HEADERS = [
  '姓名(必填)',
  '手机号(必填)',
  '工号(选填,留空自动生成)',
  '部门(选填,默认未分配部门)',
  '车牌号(选填)',
  '角色(选填,默认员工)',
];
/** 示例行：第 1 条完整填写；第 2 条仅填姓名与手机号，演示工号/部门/车牌/角色留空自动填充 */
const TEMPLATE_SAMPLE_ROWS: string[][] = [
  ['赵明', '13800138101', 'TD101', '生产部', '川AD20261', 'EMPLOYEE'],
  ['钱芳', '13800138102', '', '', '', ''],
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

/** 归一化表头单元格：去空白、小写、剥离「(必填)/(选填...)」等括号注释 */
function normalizeHeaderCell(cell: string): string {
  return cell
    .trim()
    .toLowerCase()
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/\s+/g, '');
}

function detectHeaderColumns(row: string[]): Record<string, number> | null {
  const normalized = row.map(normalizeHeaderCell);
  const mapping: Record<string, number> = {};
  let matched = 0;
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = normalized.findIndex((cell) => aliases.includes(cell));
    if (index >= 0) {
      mapping[field] = index;
      matched++;
    }
  }
  // 命中姓名 + 手机号（或任意 >= 2 个字段）即判定为表头行，兼容极简 2 列表
  if (matched >= 2 && mapping.empName !== undefined && mapping.phone !== undefined) return mapping;
  return matched >= 3 ? mapping : null;
}

export interface ValidatedImportRow {
  row: number;
  data: UpsertEmployeeRequest;
  /** 工号由系统自动生成（源文件留空），落库时可优先复用同手机号已有工号 */
  empNoGenerated: boolean;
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
  // 有表头时按列名取值，缺列返回 -1（取空）；无表头时按传统列序回退
  const columnOf = (field: string, fallback: number): number =>
    headerColumns ? (headerColumns[field] ?? -1) : fallback;

  const records: ValidatedImportRow[] = [];
  const rejected: WhitelistImportRejected[] = [];
  const seenEmpNo = new Set<string>();
  const seenPhone = new Set<string>();

  dataRows.forEach((row, index) => {
    const lineNo = headerColumns ? index + 2 : index + 1;
    const pick = (field: string, fallback: number): string => (row[columnOf(field, fallback)] ?? '').trim();
    const empName = pick('empName', 1);
    const rawPhone = pick('phone', 2);
    const phone = /^\d+(\.\d+)?[eE][+-]?\d+$/.test(rawPhone)
      ? String(Math.round(Number(rawPhone)))
      : rawPhone.replace(/\.0+$/, '');
    const deptName = pick('deptName', 3) || DEFAULT_DEPT_NAME;
    const plateNo = pick('plateNo', 4);
    const rawRole = pick('role', 5);
    const normalizedRole = rawRole ? (ROLE_ALIASES[rawRole] ?? ROLE_ALIASES[rawRole.toUpperCase()] ?? rawRole.toUpperCase()) : DEFAULT_ROLE;

    // 工号留空：按手机号后 6 位生成确定性默认工号；同批次冲突时追加序号
    const rawEmpNo = pick('empNo', 0);
    let empNo = rawEmpNo;
    const empNoGenerated = rawEmpNo === '';
    if (empNoGenerated) {
      const base = `TD${phone.slice(-6)}`;
      empNo = base;
      let seq = 1;
      while (seenEmpNo.has(empNo)) {
        seq += 1;
        empNo = `${base}-${seq}`;
      }
    } else if (seenEmpNo.has(empNo)) {
      rejected.push({ row: lineNo, empNo, reason: '文件内工号重复' });
      return;
    }

    // 先做清晰中文必填与手机号校验，避免弹出英文 Zod 报错
    if (!empName) {
      rejected.push({ row: lineNo, empNo: empNo || '-', reason: '姓名不能为空' });
      return;
    }
    if (!PHONE_RE.test(phone)) {
      rejected.push({ row: lineNo, empNo: empNo || empName, reason: `手机号格式不合法（需 11 位大陆手机号）: ${phone || '空'}` });
      return;
    }

    const parsed = UpsertEmployeeRequestSchema.safeParse({
      empNo,
      empName,
      phone,
      deptName,
      plateNo: plateNo === '' ? null : plateNo,
      role: normalizedRole,
    });
    if (!parsed.success) {
      const detail = parsed.error.issues.map((issue) => issue.message).join('; ');
      rejected.push({ row: lineNo, empNo, reason: detail || '字段校验失败' });
      return;
    }
    if (seenPhone.has(parsed.data.phone)) {
      rejected.push({ row: lineNo, empNo, reason: '文件内手机号重复' });
      return;
    }
    seenEmpNo.add(parsed.data.empNo);
    seenPhone.add(parsed.data.phone);
    records.push({ row: lineNo, data: parsed.data, empNoGenerated });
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

  async remove(empNo: string): Promise<EmployeeRecord> {
    if (!this.repo.remove) {
      throw new HttpError(501, '当前存储引擎不支持物理删除员工');
    }
    const deleted = await this.repo.remove(empNo);
    if (!deleted) throw new HttpError(404, `未找到员工: ${empNo}`);
    return deleted;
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
      let empNo = record.data.empNo;
      const owner = await this.repo.findByPhone(record.data.phone);
      if (owner) {
        // 同手机号已存在：工号留空场景复用其已有工号；显式工号不一致则视为占用冲突
        if (owner.empNo !== empNo && !record.empNoGenerated) {
          rejected.push({ row: record.row, empNo, reason: `手机号已被工号 ${owner.empNo} 占用` });
          continue;
        }
        empNo = owner.empNo;
      } else if (record.empNoGenerated) {
        // 自动生成工号需避开库内已有工号，冲突时追加序号
        let seq = 1;
        while (await this.repo.findByEmpNo(empNo)) {
          seq += 1;
          empNo = `${record.data.empNo}-${seq}`;
        }
      }
      await this.repo.upsert({ ...record.data, empNo });
      accepted++;
    }

    return { format, total: records.length + rejected.length, accepted, rejected };
  }

  private assertPhone(phone: string): void {
    if (!PHONE_RE.test(phone)) throw new HttpError(400, `手机号格式不合法: ${phone}`);
  }
}

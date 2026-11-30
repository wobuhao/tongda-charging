import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DrizzleMysqlTongdaStore } from './drizzle-store.js';

describe('Drizzle MySQL 8.0 persistence artifacts', () => {
  it('0001_init.sql defines all 9 core tables and idempotency unique keys', () => {
    const sqlPath = fileURLToPath(new URL('../../drizzle/0001_init.sql', import.meta.url));
    const sql = readFileSync(sqlPath, 'utf8');

    const expectedTables = [
      'chargers',
      'mqtt_endpoints',
      'employees',
      'tariff_configs',
      'charging_orders',
      'meter_minute_snapshots',
      'device_command_logs',
      'reconciliation_batches',
      'system_audit_logs',
    ];
    for (const table of expectedTables) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    }
    expect(sql).toContain('UNIQUE KEY `uk_endpoint_slave`');
    expect(sql).toContain('UNIQUE KEY `uk_wx_out_refund_no`');
    expect(sql).toContain('UNIQUE KEY `uk_settle_idempotency_key`');
    expect(sql).toContain('UNIQUE KEY `uk_order_ts_source`');
  });

  it('DrizzleMysqlTongdaStore exports the full TongdaRuntimeStore surface', () => {
    expect(typeof DrizzleMysqlTongdaStore).toBe('function');
    const proto = DrizzleMysqlTongdaStore.prototype;
    expect(typeof proto.seedIfEmpty).toBe('function');
    expect(typeof proto.listChargers).toBe('function');
    expect(typeof proto.saveNewVersion).toBe('function');
    expect(typeof proto.listMonthlyRows).toBe('function');
    expect(typeof proto.appendSnapshot).toBe('function');
  });
});

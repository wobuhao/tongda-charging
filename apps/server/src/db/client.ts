import mysql from 'mysql2/promise';
import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from './schema.js';

export type TongdaMysqlDb = MySql2Database<typeof schema>;

export interface MysqlDbHandle {
  pool: mysql.Pool;
  db: TongdaMysqlDb;
  close(): Promise<void>;
}

/** 创建适配 2C2G 单机的 MySQL 8.0 连接池与 Drizzle 实例（严禁 decimalNumbers 转浮点） */
export function createMysqlDb(databaseUrl: string): MysqlDbHandle {
  const pool = mysql.createPool({
    uri: databaseUrl,
    connectionLimit: 10,
    waitForConnections: true,
    queueLimit: 50,
    timezone: '+08:00',
    decimalNumbers: false,
    charset: 'utf8mb4',
  });
  const db = drizzle(pool, { schema, mode: 'default' });
  return {
    pool,
    db,
    async close() {
      await pool.end();
    },
  };
}

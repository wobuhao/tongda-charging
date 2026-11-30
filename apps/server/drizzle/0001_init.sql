-- 通达集团光伏充电桩智能改造项目 MySQL 8.0 初始化建表脚本
-- 严格对齐 apps/server/src/db/schema.ts（9 张核心表 + 唯一约束 + 覆盖索引）

CREATE TABLE IF NOT EXISTS `chargers` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `charger_code` VARCHAR(32) NOT NULL,
  `charger_name` VARCHAR(64) NOT NULL,
  `qr_token` VARCHAR(64) NOT NULL,
  `driver_type` VARCHAR(24) NOT NULL,
  `endpoint_sn` VARCHAR(64) NOT NULL,
  `modbus_slave_id` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `breaker_sn` VARCHAR(64) NOT NULL,
  `op_status` VARCHAR(16) NOT NULL DEFAULT 'IDLE',
  `relay_state` VARCHAR(12) NOT NULL DEFAULT 'OPEN',
  `last_total_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `last_power_w` DECIMAL(10,1) NOT NULL DEFAULT 0.0,
  `last_voltage_v` DECIMAL(6,1) NOT NULL DEFAULT 0.0,
  `last_current_a` DECIMAL(6,2) NOT NULL DEFAULT 0.00,
  `current_order_no` VARCHAR(40) NULL,
  `last_seen_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_charger_code` (`charger_code`),
  UNIQUE KEY `uk_qr_token` (`qr_token`),
  UNIQUE KEY `uk_breaker_sn` (`breaker_sn`),
  UNIQUE KEY `uk_endpoint_slave` (`endpoint_sn`, `modbus_slave_id`),
  KEY `idx_op_status_seen` (`op_status`, `last_seen_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `mqtt_endpoints` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `endpoint_sn` VARCHAR(64) NOT NULL,
  `endpoint_mode` VARCHAR(8) NOT NULL,
  `password_hash` VARCHAR(128) NOT NULL,
  `salt` VARCHAR(32) NOT NULL,
  `sim_iccid` VARCHAR(32) NULL,
  `signal_rsrp_dbm` SMALLINT NULL,
  `is_enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `last_connected_at` DATETIME(3) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_endpoint_sn` (`endpoint_sn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `employees` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `emp_no` VARCHAR(32) NOT NULL,
  `emp_name` VARCHAR(32) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `dept_name` VARCHAR(64) NOT NULL DEFAULT '',
  `plate_no` VARCHAR(16) NULL,
  `wx_openid` VARCHAR(64) NULL,
  `role` VARCHAR(16) NOT NULL DEFAULT 'EMPLOYEE',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `bound_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_emp_no` (`emp_no`),
  UNIQUE KEY `uk_phone` (`phone`),
  UNIQUE KEY `uk_wx_openid` (`wx_openid`),
  KEY `idx_dept_status` (`dept_name`, `status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `tariff_configs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `version_no` INT UNSIGNED NOT NULL,
  `default_prepay_fen` INT UNSIGNED NOT NULL DEFAULT 3000,
  `time_slots_json` JSON NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_by` BIGINT UNSIGNED NOT NULL,
  `effective_from` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_version_no` (`version_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `charging_orders` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_no` VARCHAR(40) NOT NULL,
  `employee_id` BIGINT UNSIGNED NOT NULL,
  `charger_id` BIGINT UNSIGNED NOT NULL,
  `tariff_version_no` INT UNSIGNED NOT NULL,
  `tariff_snapshot_json` JSON NOT NULL,
  `status` VARCHAR(28) NOT NULL,
  `wx_out_trade_no` VARCHAR(40) NOT NULL,
  `wx_transaction_id` VARCHAR(64) NULL,
  `wx_out_refund_no` VARCHAR(44) NULL,
  `wx_refund_id` VARCHAR(64) NULL,
  `prepay_amount_fen` INT UNSIGNED NOT NULL,
  `start_kwh` DECIMAL(12,3) NULL,
  `end_kwh` DECIMAL(12,3) NULL,
  `total_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `pv_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `grid_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `actual_amount_fen` INT UNSIGNED NOT NULL DEFAULT 0,
  `refund_amount_fen` INT UNSIGNED NOT NULL DEFAULT 0,
  `slice_detail_json` JSON NULL,
  `load_detected` TINYINT(1) NOT NULL DEFAULT 0,
  `low_power_since` DATETIME(3) NULL,
  `stop_reason` VARCHAR(32) NULL,
  `settle_idempotency_key` VARCHAR(80) NULL,
  `paid_at` DATETIME(3) NULL,
  `charging_started_at` DATETIME(3) NULL,
  `ended_at` DATETIME(3) NULL,
  `settled_at` DATETIME(3) NULL,
  `version` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_no` (`order_no`),
  UNIQUE KEY `uk_wx_out_trade_no` (`wx_out_trade_no`),
  UNIQUE KEY `uk_wx_transaction_id` (`wx_transaction_id`),
  UNIQUE KEY `uk_wx_out_refund_no` (`wx_out_refund_no`),
  UNIQUE KEY `uk_settle_idempotency_key` (`settle_idempotency_key`),
  KEY `idx_status_guardian` (`status`, `charging_started_at`, `low_power_since`),
  KEY `idx_emp_created` (`employee_id`, `created_at`),
  KEY `idx_settled_month` (`settled_at`, `status`, `employee_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `meter_minute_snapshots` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `charger_id` BIGINT UNSIGNED NOT NULL,
  `snapshot_ts` DATETIME(3) NOT NULL,
  `total_kwh` DECIMAL(12,3) NOT NULL,
  `power_w` DECIMAL(10,1) NOT NULL,
  `voltage_v` DECIMAL(6,1) NOT NULL,
  `current_a` DECIMAL(6,2) NOT NULL,
  `slot_code` VARCHAR(16) NOT NULL,
  `unit_price_fen` INT UNSIGNED NOT NULL,
  `source_type` VARCHAR(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_ts_source` (`order_id`, `snapshot_ts`, `source_type`),
  KEY `idx_charger_ts` (`charger_id`, `snapshot_ts`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `device_command_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `cmd_id` VARCHAR(40) NOT NULL,
  `charger_id` BIGINT UNSIGNED NOT NULL,
  `order_no` VARCHAR(40) NULL,
  `cmd_action` VARCHAR(16) NOT NULL,
  `trigger_by` VARCHAR(32) NOT NULL,
  `raw_tx_payload` TEXT NOT NULL,
  `raw_rx_ack` TEXT NULL,
  `ack_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  `latency_ms` INT UNSIGNED NULL,
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_cmd_id` (`cmd_id`),
  KEY `idx_charger_created` (`charger_id`, `created_at`),
  KEY `idx_order_no` (`order_no`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `reconciliation_batches` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `batch_no` VARCHAR(32) NOT NULL,
  `period_type` VARCHAR(16) NOT NULL,
  `period_start` DATE NOT NULL,
  `period_end` DATE NOT NULL,
  `order_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `sum_order_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `sum_meter_delta_kwh` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `kwh_diff` DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  `sum_prepay_fen` BIGINT NOT NULL DEFAULT 0,
  `sum_actual_fen` BIGINT NOT NULL DEFAULT 0,
  `sum_refund_fen` BIGINT NOT NULL DEFAULT 0,
  `wx_bill_net_fen` BIGINT NULL,
  `check_result` VARCHAR(16) NOT NULL DEFAULT 'MATCHED',
  `remark` VARCHAR(255) NULL,
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_batch_no` (`batch_no`),
  UNIQUE KEY `uk_period` (`period_type`, `period_start`, `period_end`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `system_audit_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `operator_id` BIGINT UNSIGNED NOT NULL,
  `action_type` VARCHAR(32) NOT NULL,
  `target_id` VARCHAR(64) NOT NULL,
  `before_json` JSON NULL,
  `after_json` JSON NULL,
  `client_ip` VARCHAR(45) NULL,
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_action_created` (`action_type`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `admin_role_permissions` (
  `role_code` VARCHAR(24) NOT NULL,
  `role_name` VARCHAR(32) NOT NULL,
  `description` VARCHAR(120) NOT NULL DEFAULT '',
  `is_system` TINYINT(1) NOT NULL DEFAULT 1,
  `permissions_json` JSON NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`role_code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `admin_accounts` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(32) NOT NULL,
  `display_name` VARCHAR(32) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` VARCHAR(24) NOT NULL DEFAULT 'ADMIN',
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `is_builtin` TINYINT(1) NOT NULL DEFAULT 0,
  `last_login_at` DATETIME(3) NULL,
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_admin_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `visitor_policies` (
  `id` TINYINT UNSIGNED NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `require_pass_code` TINYINT(1) NOT NULL DEFAULT 0,
  `pricing_mode` VARCHAR(16) NOT NULL DEFAULT 'SURCHARGE',
  `surcharge_fen` INT UNSIGNED NOT NULL DEFAULT 40,
  `flat_price_fen` INT UNSIGNED NOT NULL DEFAULT 120,
  `prepay_amount_fen` INT UNSIGNED NOT NULL DEFAULT 5000,
  `max_daily_hours` TINYINT UNSIGNED NOT NULL DEFAULT 6,
  `allowed_chargers_json` JSON NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `visitor_passes` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `pass_code` VARCHAR(16) NOT NULL,
  `visitor_name` VARCHAR(32) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `company_name` VARCHAR(64) NOT NULL DEFAULT '',
  `plate_no` VARCHAR(16) NULL,
  `allowed_charger_code` VARCHAR(32) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `expires_at` DATETIME(3) NOT NULL,
  `issued_by` VARCHAR(32) NOT NULL,
  `remark` VARCHAR(120) NOT NULL DEFAULT '',
  `created_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_visitor_pass_code` (`pass_code`),
  KEY `idx_visitor_status_exp` (`status`, `expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `departments` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `dept_code` VARCHAR(32) NOT NULL,
  `dept_name` VARCHAR(64) NOT NULL,
  `leader_name` VARCHAR(32) NOT NULL DEFAULT '',
  `phone` VARCHAR(20) NULL,
  `sort_order` INT UNSIGNED NOT NULL DEFAULT 10,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  `remark` VARCHAR(120) NOT NULL DEFAULT '',
  `created_at` DATETIME(3) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dept_code` (`dept_code`),
  UNIQUE KEY `uk_dept_name` (`dept_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

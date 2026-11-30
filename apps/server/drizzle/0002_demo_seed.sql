-- 通达集团光伏充电桩智能改造项目 · 本地演示/初始管理员种子数据（幂等可重复执行）
-- 需在执行 0001_init.sql 建表后运行

SET NAMES utf8mb4;

-- 1. 预置 3 台装机桩 + 1 台冷备断路器（02 号桩置为 6.61 kW 演示充电态）
INSERT IGNORE INTO `chargers` (
  `charger_code`, `charger_name`, `qr_token`, `driver_type`, `endpoint_sn`,
  `modbus_slave_id`, `breaker_sn`, `op_status`, `relay_state`,
  `last_total_kwh`, `last_power_w`, `last_voltage_v`, `last_current_a`,
  `current_order_no`, `last_seen_at`, `created_at`, `updated_at`
) VALUES
  ('TD-AC01', '车棚东侧 01 号桩', 'qr_td_ac01', 'USR_MODBUS_MQTT', 'USR-GW-TD01', 1, 'BRK-TD-001', 'IDLE', 'OPEN', 100.000, 0.0, 220.0, 0.00, NULL, NOW(3), NOW(3), NOW(3)),
  ('TD-AC02', '车棚中部 02 号桩', 'qr_td_ac02', 'USR_MODBUS_MQTT', 'USR-GW-TD01', 2, 'BRK-TD-002', 'CHARGING', 'CLOSED', 204.250, 6610.0, 221.3, 29.87, 'TD20261130DEMO02', NOW(3), NOW(3), NOW(3)),
  ('TD-AC03', '车棚西侧 03 号桩', 'qr_td_ac03', 'USR_MODBUS_MQTT', 'USR-GW-TD01', 3, 'BRK-TD-003', 'IDLE', 'OPEN', 300.000, 0.0, 220.0, 0.00, NULL, NOW(3), NOW(3), NOW(3)),
  ('TD-SPARE04', '现场冷备断路器 04', 'qr_td_spare04', 'USR_MODBUS_MQTT', 'USR-GW-TD01', 4, 'BRK-TD-004', 'SPARE', 'OPEN', 0.000, 0.0, 220.0, 0.00, NULL, NOW(3), NOW(3), NOW(3));

-- 2. 预置第 1 版默认光伏分时电价（10:00–16:00 ¥0.50/度，16:00–10:00 ¥0.90/度）
INSERT IGNORE INTO `tariff_configs` (
  `version_no`, `default_prepay_fen`, `time_slots_json`, `is_active`, `updated_by`, `effective_from`
) VALUES (
  1,
  3000,
  JSON_ARRAY(
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'start', '10:00', 'end', '16:00', 'priceFen', 50),
    JSON_OBJECT('code', 'GRID', 'label', '市电常规时段', 'start', '16:00', 'end', '10:00', 'priceFen', 90)
  ),
  1,
  1,
  NOW(3)
);

-- 3. 预置管理员、财务及 3 名演示员工白名单（用于后台登录与月结报表）
INSERT IGNORE INTO `employees` (
  `emp_no`, `emp_name`, `phone`, `dept_name`, `plate_no`, `wx_openid`, `role`, `status`, `bound_at`, `created_at`, `updated_at`
) VALUES
  ('TD999', '李主管', '13800000999', '行政部', NULL, NULL, 'ADMIN', 'ACTIVE', NULL, NOW(3), NOW(3)),
  ('TD888', '王财务', '13800000888', '财务部', NULL, NULL, 'FINANCE', 'ACTIVE', NULL, NOW(3), NOW(3)),
  ('TD001', '张工', '13800000001', '生产部', '川AD12345', NULL, 'EMPLOYEE', 'ACTIVE', NULL, NOW(3), NOW(3)),
  ('TD002', '陈工', '13800000002', '研发部', '川AF66880', NULL, 'EMPLOYEE', 'ACTIVE', NULL, NOW(3), NOW(3)),
  ('TD003', '刘工', '13800000003', '物流部', '川AD88912', NULL, 'EMPLOYEE', 'ACTIVE', NULL, NOW(3), NOW(3));

-- 4. 预置 2 笔 2026-11 已结算订单（含光伏/市电分段统计与退差）
INSERT IGNORE INTO `charging_orders` (
  `order_no`, `employee_id`, `charger_id`, `tariff_version_no`, `tariff_snapshot_json`,
  `status`, `wx_out_trade_no`, `wx_transaction_id`, `wx_out_refund_no`, `wx_refund_id`,
  `prepay_amount_fen`, `start_kwh`, `end_kwh`, `total_kwh`, `pv_kwh`, `grid_kwh`,
  `actual_amount_fen`, `refund_amount_fen`, `slice_detail_json`,
  `load_detected`, `low_power_since`, `stop_reason`, `settle_idempotency_key`,
  `paid_at`, `charging_started_at`, `ended_at`, `settled_at`, `version`, `created_at`, `updated_at`
)
SELECT
  'TD20261129093001',
  e.`id`,
  c.`id`,
  1,
  JSON_ARRAY(
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'start', '10:00', 'end', '16:00', 'priceFen', 50),
    JSON_OBJECT('code', 'GRID', 'label', '市电常规时段', 'start', '16:00', 'end', '10:00', 'priceFen', 90)
  ),
  'COMPLETED',
  'TD20261129093001',
  'WX_DEMO_001',
  'RF_TD20261129093001',
  'WX_RF_DEMO_001',
  3000,
  88.000,
  100.000,
  12.000,
  9.000,
  3.000,
  720,
  2280,
  JSON_ARRAY(
    JSON_OBJECT('code', 'GRID', 'label', '市电常规时段', 'kwh', '3.000', 'priceFen', 90, 'feeFen', 270),
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'kwh', '9.000', 'priceFen', 50, 'feeFen', 450)
  ),
  1,
  NULL,
  'USER_CLICK',
  'TD20261129093001:100.000',
  '2026-11-29 09:30:00.000',
  '2026-11-29 09:30:03.000',
  '2026-11-29 11:30:00.000',
  '2026-11-29 11:30:02.000',
  1,
  NOW(3),
  NOW(3)
FROM `employees` e
JOIN `chargers` c ON c.`charger_code` = 'TD-AC01'
WHERE e.`emp_no` = 'TD001';

INSERT IGNORE INTO `charging_orders` (
  `order_no`, `employee_id`, `charger_id`, `tariff_version_no`, `tariff_snapshot_json`,
  `status`, `wx_out_trade_no`, `wx_transaction_id`, `wx_out_refund_no`, `wx_refund_id`,
  `prepay_amount_fen`, `start_kwh`, `end_kwh`, `total_kwh`, `pv_kwh`, `grid_kwh`,
  `actual_amount_fen`, `refund_amount_fen`, `slice_detail_json`,
  `load_detected`, `low_power_since`, `stop_reason`, `settle_idempotency_key`,
  `paid_at`, `charging_started_at`, `ended_at`, `settled_at`, `version`, `created_at`, `updated_at`
)
SELECT
  'TD20261129130002',
  e.`id`,
  c.`id`,
  1,
  JSON_ARRAY(
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'start', '10:00', 'end', '16:00', 'priceFen', 50),
    JSON_OBJECT('code', 'GRID', 'label', '市电常规时段', 'start', '16:00', 'end', '10:00', 'priceFen', 90)
  ),
  'COMPLETED',
  'TD20261129130002',
  'WX_DEMO_002',
  'RF_TD20261129130002',
  'WX_RF_DEMO_002',
  3000,
  286.500,
  300.000,
  13.500,
  13.500,
  0.000,
  675,
  2325,
  JSON_ARRAY(
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'kwh', '13.500', 'priceFen', 50, 'feeFen', 675)
  ),
  1,
  NULL,
  'LOW_POWER_15M',
  'TD20261129130002:300.000',
  '2026-11-29 13:00:00.000',
  '2026-11-29 13:00:02.000',
  '2026-11-29 15:00:00.000',
  '2026-11-29 15:00:02.000',
  1,
  NOW(3),
  NOW(3)
FROM `employees` e
JOIN `chargers` c ON c.`charger_code` = 'TD-AC03'
WHERE e.`emp_no` = 'TD002';

-- 5. 预置 1 笔断网挂起异常单（供后台「异常单核销」体验）
INSERT IGNORE INTO `charging_orders` (
  `order_no`, `employee_id`, `charger_id`, `tariff_version_no`, `tariff_snapshot_json`,
  `status`, `wx_out_trade_no`, `wx_transaction_id`, `wx_out_refund_no`, `wx_refund_id`,
  `prepay_amount_fen`, `start_kwh`, `end_kwh`, `total_kwh`, `pv_kwh`, `grid_kwh`,
  `actual_amount_fen`, `refund_amount_fen`, `slice_detail_json`,
  `load_detected`, `low_power_since`, `stop_reason`, `settle_idempotency_key`,
  `paid_at`, `charging_started_at`, `ended_at`, `settled_at`, `version`, `created_at`, `updated_at`
)
SELECT
  'TD20261130ABNORM01',
  e.`id`,
  c.`id`,
  1,
  JSON_ARRAY(
    JSON_OBJECT('code', 'PV', 'label', '光伏绿电优惠', 'start', '10:00', 'end', '16:00', 'priceFen', 50),
    JSON_OBJECT('code', 'GRID', 'label', '市电常规时段', 'start', '16:00', 'end', '10:00', 'priceFen', 90)
  ),
  'SETTLE_PENDING_SYNC',
  'TD20261130ABNORM01',
  'WX_DEMO_ABN',
  NULL,
  NULL,
  3000,
  96.500,
  NULL,
  0.000,
  0.000,
  0.000,
  0,
  0,
  NULL,
  1,
  NULL,
  'USER_CLICK',
  NULL,
  '2026-11-30 11:00:00.000',
  '2026-11-30 11:00:02.000',
  '2026-11-30 12:00:00.000',
  NULL,
  0,
  NOW(3),
  NOW(3)
FROM `employees` e
JOIN `chargers` c ON c.`charger_code` = 'TD-AC01'
WHERE e.`emp_no` = 'TD999';

$ErrorActionPreference = 'Stop'
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = $utf8NoBom
[Console]::InputEncoding = $utf8NoBom
[Console]::OutputEncoding = $utf8NoBom

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$InitSql = Join-Path $RepoRoot 'apps\server\drizzle\0001_init.sql'
$SeedSql = Join-Path $RepoRoot 'apps\server\drizzle\0002_demo_seed.sql'
$EnvFile = Join-Path $RepoRoot '.env'

function Find-MysqlExe {
    $cmd = Get-Command mysql.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        'E:\MySQL\Server-8.4.13\bin\mysql.exe',
        'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe',
        'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe'
    )
    foreach ($p in $candidates) {
        if (Test-Path $p) { return $p }
    }
    throw '未找到 mysql.exe，请先将 MySQL bin 目录加入 PATH 或在 HeidiSQL 中手动导入 0001_init.sql 与 0002_demo_seed.sql。'
}

function ConvertFrom-SecureStringPlain([SecureString]$sec) {
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

$mysqlExe = Find-MysqlExe
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " 通达充电桩计费系统 · 本机 MySQL 一键建库并切换持久化模式" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "使用 MySQL 客户端: $mysqlExe"
Write-Host ''

$rootSec = Read-Host '请输入本机 MySQL root 密码（输入时隐藏，不会外传）' -AsSecureString
$rootPwd = ConvertFrom-SecureStringPlain $rootSec

$appPwdInput = Read-Host '请为本地 tdcharge 账号设置密码（直接回车默认 tdcharge_local_2026）'
$appPwd = if ([string]::IsNullOrWhiteSpace($appPwdInput)) { 'tdcharge_local_2026' } else { $appPwdInput.Trim() }
$escapedSqlPwd = $appPwd.Replace('\', '\\').Replace("'", "''")

$bootstrapSql = @"
CREATE DATABASE IF NOT EXISTS ``tdcharge``
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;
CREATE USER IF NOT EXISTS 'tdcharge'@'127.0.0.1' IDENTIFIED BY '$escapedSqlPwd';
ALTER USER 'tdcharge'@'127.0.0.1' IDENTIFIED BY '$escapedSqlPwd';
CREATE USER IF NOT EXISTS 'tdcharge'@'localhost' IDENTIFIED BY '$escapedSqlPwd';
ALTER USER 'tdcharge'@'localhost' IDENTIFIED BY '$escapedSqlPwd';
GRANT ALL PRIVILEGES ON ``tdcharge``.* TO 'tdcharge'@'127.0.0.1';
GRANT ALL PRIVILEGES ON ``tdcharge``.* TO 'tdcharge'@'localhost';
FLUSH PRIVILEGES;
"@

$prevMysqlPwd = $env:MYSQL_PWD
try {
    $env:MYSQL_PWD = $rootPwd

    Write-Host '[1/5] 正在创建数据库 tdcharge 与账号 tdcharge...' -ForegroundColor Yellow
    $bootstrapSql | & $mysqlExe -h 127.0.0.1 -P 3306 -u root --default-character-set=utf8mb4
    if ($LASTEXITCODE -ne 0) { throw '连接本机 MySQL 失败，请确认 root 密码是否正确且 MySQL84 服务已启动。' }

    Write-Host '[2/5] 正在导入 9 张核心表结构 (0001_init.sql)...' -ForegroundColor Yellow
    Get-Content -Raw -Encoding UTF8 $InitSql | & $mysqlExe -h 127.0.0.1 -P 3306 -u root --default-character-set=utf8mb4 tdcharge
    if ($LASTEXITCODE -ne 0) { throw '导入 0001_init.sql 失败。' }

    Write-Host '[3/5] 正在导入演示桩台账、电价、员工白名单与订单种子数据 (0002_demo_seed.sql)...' -ForegroundColor Yellow
    Get-Content -Raw -Encoding UTF8 $SeedSql | & $mysqlExe -h 127.0.0.1 -P 3306 -u root --default-character-set=utf8mb4 tdcharge
    if ($LASTEXITCODE -ne 0) { throw '导入 0002_demo_seed.sql 失败。' }

    Write-Host '当前 tdcharge 库表列表:' -ForegroundColor Green
    & $mysqlExe -h 127.0.0.1 -P 3306 -u root -D tdcharge -e "SHOW TABLES;"
} finally {
    $env:MYSQL_PWD = $prevMysqlPwd
}

Write-Host '[4/5] 正在生成本地 .env（已被 .gitignore 忽略，不会提交 Git）...' -ForegroundColor Yellow
$encodedPwd = [Uri]::EscapeDataString($appPwd)
$envContent = @"
# 通达充电桩计费系统 · 本地 MySQL 持久化运行配置（切回内存模式只需改 STORE_DRIVER=memory）
NODE_ENV=development
PORT=3000
STORE_DRIVER=mysql
JWT_SECRET=tongda-local-dev-jwt-secret-please-change-in-prod
ADMIN_WEB_PASSWORD=tdcharge-admin

DATABASE_URL=mysql://tdcharge:$encodedPwd@127.0.0.1:3306/tdcharge

MQTT_ENABLED=false
MQTT_BROKER_URL=mqtt://127.0.0.1:1883
MQTT_USERNAME=svc_tdcharge_core
MQTT_PASSWORD=change_me

WECHAT_PAY_MODE=mock
"@
[System.IO.File]::WriteAllText($EnvFile, $envContent, (New-Object System.Text.UTF8Encoding($false)))

Write-Host '[5/5] 正在重启本机后台服务并切至 MySQL 持久化模式...' -ForegroundColor Yellow
schtasks /End /TN "TongdaDemoServer" 2>&1 | Out-Null
Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue
}
$serverAction = New-ScheduledTaskAction `
    -Execute 'conhost.exe' `
    -Argument '--headless "C:\nvm4w\nodejs\node.exe" --env-file-if-exists=..\..\.env dist\index.js' `
    -WorkingDirectory (Join-Path $RepoRoot 'apps\server')
Set-ScheduledTask -TaskName 'TongdaDemoServer' -Action $serverAction | Out-Null
schtasks /Run /TN "TongdaDemoServer" | Out-Null
Start-Sleep -Seconds 3

$health = Invoke-WebRequest -Uri 'http://127.0.0.1:3000/api/health' -UseBasicParsing -TimeoutSec 5
Write-Host ''
Write-Host "完成！后端健康检查: $($health.StatusCode) $($health.Content)" -ForegroundColor Green
Write-Host '现在请刷新 HeidiSQL 即可看到 tdcharge 库（9 张表 + 演示数据），浏览器刷新 http://10.4.1.163:5174/ 即可体验 MySQL 持久化！' -ForegroundColor Green

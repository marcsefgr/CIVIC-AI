<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../src/config.php';

$backupRoot = '';
foreach ($argv as $arg) if (str_starts_with($arg, '--backup-dir=')) $backupRoot = substr($arg, 13);
if ($backupRoot === '') {
    fwrite(STDERR, "Usage: php tools/remove_synthetic_reports.php --backup-dir=ABSOLUTE_PATH_OUTSIDE_PROJECT\n"); exit(2);
}
$db = db();
if ($db->query('SELECT DATABASE()')->fetchColumn() !== 'civicai_app') {
    fwrite(STDERR, "Refusing to modify a database other than civicai_app.\n"); exit(3);
}
$projectRoot = realpath(__DIR__ . '/..');
$publicRoot = realpath(__DIR__ . '/../public');
$backupRoot = rtrim($backupRoot, "\\/");
if (!$projectRoot || !$publicRoot || !is_dir($backupRoot)) {
    fwrite(STDERR, "Backup directory must already exist.\n"); exit(2);
}
$backupRootReal = realpath($backupRoot);
if (!$backupRootReal || str_starts_with(strtolower($backupRootReal), strtolower($projectRoot . DIRECTORY_SEPARATOR)) ||
    str_starts_with(strtolower($backupRootReal), strtolower($publicRoot . DIRECTORY_SEPARATOR))) {
    fwrite(STDERR, "Backup directory must be outside the project and public web root.\n"); exit(2);
}

$reports = $db->query("SELECT * FROM reports WHERE is_synthetic = 1 ORDER BY id")->fetchAll();
if (!$reports) { fwrite(STDOUT, "No synthetic reports found; no data changed.\n"); exit(0); }
foreach ($reports as $report) {
    if (!str_starts_with((string)$report['description'], '[SYNTHETIC DEMO DATA')) {
        fwrite(STDERR, "A marked report is missing the expected synthetic-data marker; refusing cleanup.\n"); exit(4);
    }
}
$reportIds = array_map('intval', array_column($reports, 'id'));
$in = implode(',', array_fill(0, count($reportIds), '?'));
$tables = ['reports' => "SELECT * FROM reports WHERE id IN ($in)",
    'report_photos' => "SELECT * FROM report_photos WHERE report_id IN ($in)",
    'comments' => "SELECT * FROM comments WHERE report_id IN ($in)",
    'status_history' => "SELECT * FROM status_history WHERE report_id IN ($in)",
    'report_audit' => "SELECT * FROM report_audit WHERE report_id IN ($in)"];
$snapshot = ['database' => 'civicai_app', 'created_at_utc' => gmdate('c'), 'reports' => $reports];
foreach (['report_photos', 'comments', 'status_history', 'report_audit'] as $table) {
    try { $q = $db->prepare($tables[$table]); $q->execute($reportIds); $snapshot[$table] = $q->fetchAll(); }
    catch (PDOException $e) { if ($table === 'report_audit' && str_contains($e->getMessage(), 'doesn\'t exist')) { $snapshot[$table] = []; continue; } throw $e; }
}
$q = $db->prepare("SELECT * FROM notifications WHERE report_id IN ($in)"); $q->execute($reportIds); $snapshot['notifications'] = $q->fetchAll();

$stamp = gmdate('Ymd_His');
$backupDir = $backupRootReal . DIRECTORY_SEPARATOR . "civicai_synthetic_reports_$stamp";
if (!mkdir($backupDir, 0700)) { fwrite(STDERR, "Could not create backup folder.\n"); exit(5); }
$backupFile = $backupDir . DIRECTORY_SEPARATOR . 'synthetic_report_records.json';
$encoded = json_encode($snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
if (file_put_contents($backupFile, $encoded, LOCK_EX) !== strlen($encoded)) { fwrite(STDERR, "Could not write report-record backup.\n"); exit(5); }

$photos = $snapshot['report_photos'];
$uploadDir = realpath(__DIR__ . '/../storage/uploads');
$photoFiles = [];
foreach ($photos as $photo) {
    $name = (string)$photo['file_name'];
    if (!preg_match('/\A[a-f0-9-]{36}\z/i', $name) || !$uploadDir) continue;
    $path = $uploadDir . DIRECTORY_SEPARATOR . $name;
    if (!is_file($path) || realpath(dirname($path)) !== $uploadDir) continue;
    $photoFiles[] = ['name' => $name, 'sha256' => hash_file('sha256', $path), 'path' => $path];
}
$photoBackupDir = $backupDir . DIRECTORY_SEPARATOR . 'photos';
if ($photoFiles && !mkdir($photoBackupDir, 0700)) { fwrite(STDERR, "Could not create photo backup folder.\n"); exit(5); }
foreach ($photoFiles as $photo) {
    if (!copy($photo['path'], $photoBackupDir . DIRECTORY_SEPARATOR . $photo['name'])) { fwrite(STDERR, "Could not back up a report photo.\n"); exit(5); }
}

$deleteNames = [];
foreach ($photos as $photo) {
    $q = $db->prepare('SELECT COUNT(*) FROM report_photos WHERE file_name = ?'); $q->execute([$photo['file_name']]);
    if ((int)$q->fetchColumn() === 1) $deleteNames[] = (string)$photo['file_name'];
}
$db->beginTransaction();
try {
    $db->prepare("DELETE FROM notifications WHERE report_id IN ($in)")->execute($reportIds);
    foreach (['comments', 'status_history', 'report_photos'] as $table)
        $db->prepare("DELETE FROM `$table` WHERE report_id IN ($in)")->execute($reportIds);
    try { $db->prepare("DELETE FROM report_audit WHERE report_id IN ($in)")->execute($reportIds); }
    catch (PDOException $e) { if (!str_contains($e->getMessage(), 'doesn\'t exist')) throw $e; }
    $db->prepare("DELETE FROM reports WHERE is_synthetic = 1 AND id IN ($in)")->execute($reportIds);
    $db->commit();
} catch (Throwable $e) {
    if ($db->inTransaction()) $db->rollBack();
    fwrite(STDERR, "Report cleanup rolled back: {$e->getMessage()}\nBackup retained at $backupDir\n"); exit(6);
}

$removedFiles = 0; $preservedFiles = 0;
foreach ($deleteNames as $name) {
    if (!preg_match('/\A[a-f0-9-]{36}\z/i', $name) || !$uploadDir) { $preservedFiles++; continue; }
    $path = $uploadDir . DIRECTORY_SEPARATOR . $name;
    if (is_file($path) && realpath(dirname($path)) === $uploadDir && unlink($path)) $removedFiles++;
}
$remaining = (int)$db->query('SELECT COUNT(*) FROM reports WHERE is_synthetic = 1')->fetchColumn();
fwrite(STDOUT, "Removed " . count($reportIds) . " marked synthetic reports and related records. Remaining synthetic reports: $remaining.\nBackup: $backupDir\nBacked up " . count($photos) . " photo rows; removed $removedFiles uniquely referenced files; preserved $preservedFiles unsafe/shared names.\n");

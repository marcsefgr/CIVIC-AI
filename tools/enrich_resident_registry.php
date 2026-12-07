<?php
declare(strict_types=1);

if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
require __DIR__ . '/../src/config.php';
require __DIR__ . '/../src/address_options.php';
require __DIR__ . '/../src/resident_access.php';

$backupRoot = '';
foreach ($argv as $arg) if (str_starts_with($arg, '--backup-dir=')) $backupRoot = substr($arg, 13);
if ($backupRoot === '') { fwrite(STDERR, "Usage: php tools/enrich_resident_registry.php --backup-dir=ABSOLUTE_PATH_OUTSIDE_PROJECT\n"); exit(2); }
$pdo = db();
if ($pdo->query('SELECT DATABASE()')->fetchColumn() !== 'civicai_app') { fwrite(STDERR, "Refusing to run outside civicai_app.\n"); exit(3); }
$project = realpath(__DIR__ . '/..'); $public = realpath(__DIR__ . '/../public'); $backupRoot = realpath($backupRoot);
if (!$project || !$public || !$backupRoot || str_starts_with(strtolower($backupRoot), strtolower($project . DIRECTORY_SEPARATOR)) ||
    str_starts_with(strtolower($backupRoot), strtolower($public . DIRECTORY_SEPARATOR))) {
    fwrite(STDERR, "Backup directory must exist outside the project and public web root.\n"); exit(2);
}
$rows = $pdo->query('SELECT rr.*, c.status AS code_status, c.code_hash, c.expires_at, c.used_at, c.revoked_at,
        c.code_ciphertext, c.code_nonce, c.code_tag
    FROM resident_registry rr JOIN resident_registration_codes c ON c.resident_id=rr.id
    WHERE rr.is_synthetic=1 ORDER BY rr.id')->fetchAll();
if (count($rows) !== 100) { fwrite(STDERR, "Expected exactly 100 synthetic residents; no changes made.\n"); exit(4); }
foreach ($rows as $row) if ($row['given_name'] !== '' || $row['last_name'] !== '') {
    fwrite(STDERR, "Resident profiles already appear enriched; refusing to reissue codes.\n"); exit(4);
}
$backupPath = $backupRoot . DIRECTORY_SEPARATOR . 'civicai_resident_profiles_before_enrichment_' . gmdate('Ymd_His') . '.json';
$json = json_encode(['database' => 'civicai_app', 'created_at_utc' => gmdate('c'), 'residents' => $rows], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
if (file_put_contents($backupPath, $json, LOCK_EX) !== strlen($json)) { fwrite(STDERR, "Could not write resident backup.\n"); exit(5); }

$female = ['Adriana','Amalia','Beatriz','Celina','Daniela','Elisa','Emilia','Estrella','Isabela','Janelle','Liana','Marisol','Natalia','Odette','Rosalina','Sofia','Teresa','Valentina','Veronica','Ysabel'];
$male = ['Adrian','Andres','Benedicto','Carlos','Dante','Emmanuel','Felipe','Gabriel','Hernando','Isidro','Joaquin','Leonardo','Mateo','Nicolas','Ramon','Sebastian','Teodoro','Tomas','Vicente','Wilfredo'];
$middles = ['Alina','Carmen','Delia','Esperanza','Felisa','Juliana','Lourdes','Mercedes','Pilar','Rosario','Salvador','Santiago','Victoria','Rafael'];
$surnames = ['Marquez','Villarin','Santillan','Velasco','Mendoza','Ferrer','Rosales','Manaloto','Abad','Sarmiento'];
$addresses = civicai_address_options();
$adminId = (int)$pdo->query("SELECT id FROM users WHERE role='admin' ORDER BY id LIMIT 1")->fetchColumn();
$update = $pdo->prepare('UPDATE resident_registry SET name=?, given_name=?, middle_name=?, last_name=?, date_of_birth=?, sex=?, civil_status=?, contact_number=?, contact_email=?, purok=?, permanent_address=? WHERE id=? AND is_synthetic=1');
$updateUser = $pdo->prepare('UPDATE users SET name=?, permanent_address=? WHERE id=? AND role=\'resident\'');
$audit = $pdo->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)');
$dayCount = 55 * 12 * 28;
$pdo->beginTransaction();
try {
    foreach ($rows as $i => $row) {
        $given = ($i % 2 === 0 ? $female : $male)[(intdiv($i, 2) * 7) % 20];
        $middle = $i % 4 === 0 ? null : $middles[($i * 5) % count($middles)];
        $last = $surnames[intdiv($i, 10)];
        $name = trim($given . ($middle ? ' ' . $middle : '') . ' ' . $last);
        $ordinal = ($i * 137) % $dayCount;
        $year = 1950 + intdiv($ordinal, 336);
        $month = intdiv($ordinal % 336, 28) + 1;
        $day = $ordinal % 28 + 1;
        $dob = sprintf('%04d-%02d-%02d', $year, $month, $day);
        preg_match('/P-(\d)/', (string)$row['permanent_address'], $match);
        $purokNumber = (int)($match[1] ?? (($i % 6) + 1));
        $purok = 'Purok ' . $purokNumber;
        $address = $addresses[$purokNumber - 1];
        $sex = $i % 2 === 0 ? 'Female' : 'Male';
        $civil = $i % 10 < 6 ? 'Single' : ($i % 10 < 9 ? 'Married' : ($i % 2 ? 'Separated' : 'Widowed'));
        $phone = sprintf('09XX-XXX-%04d', 1001 + $i);
        $email = sprintf('resident.%03d@example.invalid', $i + 1);
        $update->execute([$name, $given, $middle, $last, $dob, $sex, $civil, $phone, $email, $purok, $address, $row['id']]);
        if ($update->rowCount() !== 1) throw new RuntimeException('A resident profile changed during enrichment.');
        if ($row['account_user_id'] !== null) $updateUser->execute([$name, $address, $row['account_user_id']]);
        civicai_issue_registration_code($pdo, (int)$row['id'], $adminId, true);
        if ($row['account_user_id'] !== null)
            $pdo->prepare("UPDATE resident_registration_codes SET status='used', used_at=NOW() WHERE resident_id=?")->execute([$row['id']]);
        $audit->execute([$row['id'], $adminId, 'profile_enriched']);
        $audit->execute([$row['id'], $adminId, 'code_reissued']);
    }
    $pdo->commit();
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    fwrite(STDERR, "Resident enrichment rolled back. Backup retained at $backupPath\n{$e->getMessage()}\n"); exit(6);
}
$valid = $pdo->query("SELECT COUNT(*) FROM resident_registry rr JOIN resident_registration_codes c ON c.resident_id=rr.id
    WHERE rr.is_synthetic=1 AND rr.given_name<>'' AND rr.last_name<>'' AND rr.date_of_birth IS NOT NULL
    AND c.code_ciphertext IS NOT NULL AND c.code_nonce IS NOT NULL AND c.code_tag IS NOT NULL")->fetchColumn();
fwrite(STDOUT, "Enriched $valid resident profiles and encrypted fresh six-character registration codes. Backup: $backupPath\n");

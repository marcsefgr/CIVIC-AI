<?php
require __DIR__ . '/../../src/auth.php';
require __DIR__ . '/../../src/address_options.php';
require __DIR__ . '/../../src/resident_access.php';
$admin = require_admin();
header('Cache-Control: no-store, private');
$pdo = db();

function resident_profile(PDO $pdo, int $id): array
{
    $s = $pdo->prepare("SELECT rr.id, rr.name, rr.given_name, rr.middle_name, rr.last_name,
        rr.date_of_birth, rr.sex, rr.civil_status, rr.contact_number, rr.contact_email, rr.purok,
        rr.permanent_address AS address, u.email AS account_email,
        CASE WHEN u.id IS NULL THEN 'not_registered' ELSE 'registered' END AS account_status,
        CASE WHEN c.status='available' AND c.expires_at<=NOW() THEN 'expired' ELSE c.status END AS code_status,
        c.expires_at AS code_expires_at,
        CAST((SELECT COUNT(*) FROM reports r WHERE r.user_id=u.id) AS UNSIGNED) AS reports
        FROM resident_registry rr JOIN resident_registration_codes c ON c.resident_id=rr.id
        LEFT JOIN users u ON u.id=rr.account_user_id AND u.role='resident' WHERE rr.id=?");
    $s->execute([$id]);
    return $s->fetch() ?: [];
}

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $id = (int)($_GET['id'] ?? 0);
    if ($id < 1) out(['error' => 'Resident not found'], 404);
    $row = resident_profile($pdo, $id);
    out($row ?: ['error' => 'Resident not found'], $row ? 200 : 404);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(['error' => 'GET or POST only'], 405);
require_csrf();
$d = input();
$id = (int)($d['id'] ?? 0);
if ($id < 1) out(['error' => 'Resident not found'], 404);
try { $profile = civicai_profile_payload($d, civicai_address_options()); }
catch (InvalidArgumentException $e) { out(['error' => $e->getMessage()], 422); }
$pdo->beginTransaction();
try {
    $s = $pdo->prepare('SELECT account_user_id FROM resident_registry WHERE id=? FOR UPDATE');
    $s->execute([$id]); $existing = $s->fetch();
    if (!$existing) { $pdo->rollBack(); out(['error' => 'Resident not found'], 404); }
    $duplicate = $pdo->prepare('SELECT id FROM resident_registry WHERE id<>? AND name=? AND date_of_birth=? LIMIT 1 FOR UPDATE');
    $duplicate->execute([$id, $profile['name'], $profile['date_of_birth']]);
    if ($duplicate->fetch()) { $pdo->rollBack(); out(['error' => 'A resident with this name and birth date is already in the registry.'], 409); }
    $pdo->prepare('UPDATE resident_registry SET name=?, given_name=?, middle_name=?, last_name=?, date_of_birth=?,
        sex=?, civil_status=?, contact_number=?, contact_email=?, purok=?, permanent_address=? WHERE id=?')
        ->execute([$profile['name'], $profile['given_name'], $profile['middle_name'], $profile['last_name'],
            $profile['date_of_birth'], $profile['sex'], $profile['civil_status'], $profile['contact_number'],
            $profile['contact_email'], $profile['purok'], $profile['permanent_address'], $id]);
    if ($existing['account_user_id'] !== null)
        $pdo->prepare("UPDATE users SET name=?, permanent_address=? WHERE id=? AND role='resident'")
            ->execute([$profile['name'], $profile['permanent_address'], $existing['account_user_id']]);
    $pdo->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)')
        ->execute([$id, $admin['id'], 'profile_updated']);
    $pdo->commit();
    out(resident_profile($pdo, $id));
} catch (PDOException $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    if ($e->getCode() === '23000') out(['error' => 'A resident with these details or contact email is already in the registry.'], 409);
    throw $e;
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $e;
}

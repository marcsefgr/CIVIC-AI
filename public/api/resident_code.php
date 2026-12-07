<?php
require __DIR__ . '/../../src/auth.php';
require __DIR__ . '/../../src/resident_access.php';
$admin = require_admin();
header('Cache-Control: no-store, private');

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $residentId = (int)($_GET['resident_id'] ?? 0);
    if ($residentId < 1) out(['error' => 'Resident not found'], 404);
    $s = db()->prepare('SELECT rr.id AS resident_id, rr.account_user_id, c.status,
            CASE WHEN c.status = \'available\' AND c.expires_at <= NOW() THEN \'expired\' ELSE c.status END AS display_status,
            c.expires_at, c.code_ciphertext, c.code_nonce, c.code_tag
        FROM resident_registry rr JOIN resident_registration_codes c ON c.resident_id=rr.id WHERE rr.id=?');
    $s->execute([$residentId]);
    $row = $s->fetch();
    if (!$row) out(['error' => 'Resident not found'], 404);
    if ($row['account_user_id'] !== null || $row['display_status'] !== 'available')
        out(['status' => $row['display_status'], 'expires_at' => $row['expires_at'], 'code' => null]);
    try { $code = civicai_decrypt_registration_code($row); }
    catch (Throwable $e) { error_log('Resident registration code unavailable for resident ' . $residentId); out(['error' => 'Registration code cannot be displayed. Reissue it to create a replacement.'], 409); }
    db()->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)')
        ->execute([$residentId, $admin['id'], 'code_viewed']);
    out(['status' => $row['display_status'], 'expires_at' => $row['expires_at'], 'code' => $code]);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(['error' => 'GET or POST only'], 405);
require_csrf();
$d = input();
$residentId = (int)($d['resident_id'] ?? 0);
$action = (string)($d['action'] ?? '');
if ($residentId < 1 || !in_array($action, ['reissue', 'revoke'], true))
    out(['error' => 'Choose a resident and a valid code action'], 422);
$pdo = db();
$pdo->beginTransaction();
try {
    $s = $pdo->prepare('SELECT rr.id, rr.account_user_id FROM resident_registry rr WHERE rr.id=? FOR UPDATE');
    $s->execute([$residentId]); $resident = $s->fetch();
    if (!$resident) { $pdo->rollBack(); out(['error' => 'Resident not found'], 404); }
    if ($resident['account_user_id'] !== null) { $pdo->rollBack(); out(['error' => 'This resident already has an account'], 409); }

    if ($action === 'reissue') {
        $code = civicai_issue_registration_code($pdo, $residentId, (int)$admin['id'], true);
        $pdo->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)')
            ->execute([$residentId, $admin['id'], 'code_reissued']);
        $pdo->commit();
        out(['ok' => true, 'expires_in_days' => 7]);
    }

    $pdo->prepare("UPDATE resident_registration_codes SET status='revoked', revoked_at=NOW(), issued_by=?,
            code_ciphertext=NULL, code_nonce=NULL, code_tag=NULL WHERE resident_id=? AND status='available'")
        ->execute([$admin['id'], $residentId]);
    $pdo->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)')
        ->execute([$residentId, $admin['id'], 'code_revoked']);
    $pdo->commit();
    out(['ok' => true]);
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $e;
}

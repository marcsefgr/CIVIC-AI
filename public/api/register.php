<?php
require __DIR__ . '/../../src/auth.php';
require __DIR__ . '/../../src/resident_access.php';
$d = input();
$ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
throttle(hash('sha256', "register\0" . $ip), 10, 60, 'Too many sign-up attempts. Try again later.');
$name = trim($d['name'] ?? '');
$email = strtolower(trim($d['email'] ?? ''));
$pass = (string)($d['password'] ?? '');
$code = strtoupper(trim((string)($d['registration_code'] ?? '')));
if (mb_strlen($name) < 2 || mb_strlen($name) > 100 || !filter_var($email, FILTER_VALIDATE_EMAIL) ||
    strlen($pass) < 10 || !preg_match('/[a-z]/', $pass) || !preg_match('/[A-Z]/', $pass) ||
    !preg_match('/[0-9]/', $pass) || !preg_match('/[^A-Za-z0-9]/', $pass) ||
    ($d['adult_confirm'] ?? false) !== true)
    out(['error' => 'Enter your registration code and name, a valid email, a strong password, and confirm you are an adult.'], 422);
$registrationHelp = 'Your registration could not be completed. Please visit the barangay office and contact authorized staff for assistance.';
if (!preg_match('/^[A-HJ-NP-Z2-9]{6}$/', $code)) out(['error' => $registrationHelp], 422);

$pdo = db();
$pdo->beginTransaction();
try {
    $s = $pdo->prepare("SELECT rr.id, rr.name, rr.permanent_address, rr.account_user_id,
            c.id AS code_id, c.status, c.expires_at, (c.expires_at > NOW()) AS not_expired
        FROM resident_registration_codes c
        JOIN resident_registry rr ON rr.id = c.resident_id
        WHERE c.code_hash = ? FOR UPDATE");
    $s->execute([civicai_registration_code_hash($code)]);
    $resident = $s->fetch();
    $sameName = $resident && civicai_normalize_resident_name($name) ===
        civicai_normalize_resident_name($resident['name']);
    if (!$resident || $resident['status'] !== 'available' ||
        !(bool)$resident['not_expired'] || $resident['account_user_id'] !== null || !$sameName) {
        $pdo->rollBack();
        out(['error' => $registrationHelp], 422);
    }

    $pdo->prepare('INSERT INTO users (name, permanent_address, email, password_hash, role) VALUES (?, ?, ?, ?, \'resident\')')
        ->execute([$resident['name'], $resident['permanent_address'], $email, password_hash($pass, PASSWORD_DEFAULT)]);
    $userId = (int)$pdo->lastInsertId();
    $link = $pdo->prepare('UPDATE resident_registry SET account_user_id = ? WHERE id = ? AND account_user_id IS NULL');
    $link->execute([$userId, $resident['id']]);
    if ($link->rowCount() !== 1) throw new RuntimeException('Resident account was linked concurrently');
    $consume = $pdo->prepare("UPDATE resident_registration_codes SET status = 'used', used_at = NOW()
        WHERE id = ? AND status = 'available' AND expires_at > NOW()");
    $consume->execute([$resident['code_id']]);
    if ($consume->rowCount() !== 1) throw new RuntimeException('Registration code was consumed concurrently');
    $pdo->commit();
} catch (PDOException $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    if ($e->getCode() == 23000) out(['error' => $registrationHelp], 409);
    throw $e;
} catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $e;
}
out(['ok' => true], 201);

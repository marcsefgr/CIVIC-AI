<?php
require __DIR__ . '/../../src/auth.php';
require __DIR__ . '/../../src/address_options.php';
require __DIR__ . '/../../src/resident_access.php';
$admin = require_admin();
header('Cache-Control: no-store, private');

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    require_csrf();
    try { $profile = civicai_profile_payload(input(), civicai_address_options()); }
    catch (InvalidArgumentException $e) { out(['error' => $e->getMessage()], 422); }
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $duplicate = $pdo->prepare('SELECT id FROM resident_registry WHERE name = ? AND date_of_birth = ? LIMIT 1 FOR UPDATE');
        $duplicate->execute([$profile['name'], $profile['date_of_birth']]);
        if ($duplicate->fetch()) {
            $pdo->rollBack();
            out(['error' => 'A resident with this name and birth date is already in the registry.'], 409);
        }
        $pdo->prepare('INSERT INTO resident_registry
            (name, given_name, middle_name, last_name, date_of_birth, sex, civil_status, contact_number, contact_email, purok, permanent_address)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$profile['name'], $profile['given_name'], $profile['middle_name'], $profile['last_name'],
                $profile['date_of_birth'], $profile['sex'], $profile['civil_status'], $profile['contact_number'],
                $profile['contact_email'], $profile['purok'], $profile['permanent_address']]);
        $residentId = (int)$pdo->lastInsertId();
        civicai_issue_registration_code($pdo, $residentId, (int)$admin['id']);
        $pdo->prepare('INSERT INTO resident_registry_audit (resident_id, actor_user_id, action) VALUES (?, ?, ?)')
            ->execute([$residentId, $admin['id'], 'created']);
        $pdo->commit();
        out(['id' => $residentId], 201);
    } catch (PDOException $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        if ($e->getCode() === '23000') out(['error' => 'A resident with these details is already in the registry.'], 409);
        throw $e;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET') out(['error' => 'GET only'], 405);
$query = mb_substr(trim((string)($_GET['q'] ?? '')), 0, 100);
$address = trim((string)($_GET['address'] ?? ''));
$where = [];
$params = [];
if ($address !== '' && $address !== 'all') {
    if (!in_array($address, civicai_address_options(), true)) out([]);
    $where[] = 'rr.permanent_address = ?';
    $params[] = $address;
}
if ($query !== '') {
    $escaped = str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $query);
    $pattern = '%' . $escaped . '%';
    $where[] = "(rr.name LIKE ? ESCAPE '!' OR rr.given_name LIKE ? ESCAPE '!' OR rr.middle_name LIKE ? ESCAPE '!'
        OR rr.last_name LIKE ? ESCAPE '!' OR rr.permanent_address LIKE ? ESCAPE '!' OR rr.purok LIKE ? ESCAPE '!'
        OR rr.contact_email LIKE ? ESCAPE '!' OR rr.contact_number LIKE ? ESCAPE '!' OR u.email LIKE ? ESCAPE '!')";
    array_push($params, ...array_fill(0, 9, $pattern));
}
$filter = $where ? 'WHERE ' . implode(' AND ', $where) : '';
$s = db()->prepare("SELECT rr.id, rr.name, rr.given_name, rr.middle_name, rr.last_name, rr.date_of_birth,
    rr.sex, rr.civil_status, rr.contact_number, rr.contact_email, rr.purok,
    rr.permanent_address AS address, u.email AS account_email,
    CASE WHEN u.id IS NULL THEN 'not_registered' ELSE 'registered' END AS account_status,
    CASE WHEN c.status = 'available' AND c.expires_at <= NOW() THEN 'expired' ELSE c.status END AS code_status,
    c.expires_at AS code_expires_at,
    CAST(COUNT(DISTINCT r.id) AS UNSIGNED) AS reports
    FROM resident_registry rr
    JOIN resident_registration_codes c ON c.resident_id = rr.id
    LEFT JOIN users u ON u.id = rr.account_user_id AND u.role = 'resident'
    LEFT JOIN reports r ON r.user_id = u.id
    $filter
    GROUP BY rr.id, rr.name, rr.given_name, rr.middle_name, rr.last_name, rr.date_of_birth, rr.sex,
        rr.civil_status, rr.contact_number, rr.contact_email, rr.purok, rr.permanent_address, u.email, u.id, c.status, c.expires_at
    ORDER BY rr.last_name, rr.given_name, rr.id");
$s->execute($params);
out($s->fetchAll());

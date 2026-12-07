<?php
require __DIR__ . '/config.php';
ini_set('session.use_strict_mode', '1');
ini_set('session.use_only_cookies', '1');
session_set_cookie_params([
    'secure' => env('APP_ENV', 'local') === 'production',
    'httponly' => true,
    'samesite' => 'Lax',
    'path' => '/',
]);
session_start();
header('Content-Type: application/json');

function out($data, int $code = 200) {
    http_response_code($code);
    exit(json_encode($data));
}

function csrf_token(): string {
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
    return $_SESSION['csrf'];
}

// Every authenticated state-changing request must carry the session token.
function require_csrf(): void {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') return;
    $sent = (string)($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    if ($sent === '' || !hash_equals(csrf_token(), $sent))
        out(['error' => 'Invalid CSRF token'], 403);
}

// Reuse the login_attempts table for other abuse-prone endpoints.
function throttle(string $bucket, int $limit, int $minutes, string $message): void {
    $limit = max(1, $limit);
    $minutes = max(1, $minutes);
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $pdo->prepare('INSERT INTO login_attempts (bucket_key, window_started) VALUES (?, NOW()) ON DUPLICATE KEY UPDATE bucket_key = VALUES(bucket_key)')->execute([$bucket]);
        $s = $pdo->prepare("SELECT failed_attempts, CASE WHEN blocked_until > NOW() THEN 1 ELSE 0 END AS is_blocked,
            CASE WHEN window_started < DATE_SUB(NOW(), INTERVAL $minutes MINUTE) THEN 1 ELSE 0 END AS is_expired
            FROM login_attempts WHERE bucket_key = ? FOR UPDATE");
        $s->execute([$bucket]);
        $a = $s->fetch();
        if ((int)$a['is_blocked']) {
            $pdo->commit();
            out(['error' => $message], 429);
        }
        $count = (int)$a['is_expired'] ? 1 : (int)$a['failed_attempts'] + 1;
        $u = $pdo->prepare("UPDATE login_attempts SET window_started = IF(? = 1, NOW(), window_started),
            failed_attempts = ?, blocked_until = IF(? >= $limit, DATE_ADD(NOW(), INTERVAL $minutes MINUTE), NULL)
            WHERE bucket_key = ?");
        $u->execute([(int)$a['is_expired'], $count, $count, $bucket]);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        throw $e;
    }
}

// POST + JSON only: blocks plain cross-site form posts
function input(): array {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(['error' => 'POST only'], 405);
    if (!str_contains($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')) out(['error' => 'JSON required'], 415);
    $j = json_decode(file_get_contents("php://input"), true);
    return is_array($j) ? $j : [];
}

// Role always comes from the database, never from the client.
// Idle sessions expire after 2 hours; absolute lifetime is 12 hours.
function user(): ?array {
    if (empty($_SESSION['uid'])) return null;
    $now = time();
    if (empty($_SESSION['started'])) $_SESSION['started'] = $now;
    if ($now - (int)($_SESSION['last_seen'] ?? $now) > 7200 || $now - (int)$_SESSION['started'] > 43200) {
        $_SESSION = [];
        return null;
    }
    $_SESSION['last_seen'] = $now;
    try {
        $s = db()->prepare('SELECT id, name, email, role, permanent_address, must_change_password FROM users WHERE id = ?');
        $s->execute([$_SESSION['uid']]);
        return $s->fetch() ?: null;
    } catch (PDOException $e) {
        // Keep existing installations usable until the profile-address migration is applied.
        $s = db()->prepare('SELECT id, name, email, role FROM users WHERE id = ?');
        $s->execute([$_SESSION['uid']]);
        $row = $s->fetch();
        if ($row) {
            $row['permanent_address'] = null;
            $row['must_change_password'] = 0;
        }
        return $row ?: null;
    }
}

function require_login(bool $allowPasswordChange = false): array {
    $u = user() ?? out(['error' => 'Not signed in'], 401);
    if (!$allowPasswordChange && !empty($u['must_change_password']))
        out(['error' => 'Change your initial password before continuing'], 428);
    return $u;
}

function require_admin(): array {
    $u = require_login();
    return $u['role'] === 'admin' ? $u : out(['error' => 'Forbidden'], 403);
}

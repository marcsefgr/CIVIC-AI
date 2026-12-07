<?php
require __DIR__ . '/../../src/auth.php';
$u = require_login(true);
require_csrf();
$d = input();
$current = (string)($d['current_password'] ?? '');
$next = (string)($d['new_password'] ?? '');
if (strlen($next) < 10 || !preg_match('/[a-z]/', $next) || !preg_match('/[A-Z]/', $next) ||
    !preg_match('/[0-9]/', $next) || !preg_match('/[^A-Za-z0-9]/', $next))
    out(['error' => 'Use at least 10 characters with uppercase and lowercase letters, a number, and a symbol'], 422);
$s = db()->prepare('SELECT password_hash FROM users WHERE id = ?');
$s->execute([$u['id']]);
$hash = $s->fetchColumn();
if (!is_string($hash) || !password_verify($current, $hash))
    out(['error' => 'Current password is incorrect'], 422);
if (password_verify($next, $hash)) out(['error' => 'Choose a new password'], 422);
db()->prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    ->execute([password_hash($next, PASSWORD_DEFAULT), $u['id']]);
$u = user();
$u['csrf_token'] = csrf_token();
out($u);

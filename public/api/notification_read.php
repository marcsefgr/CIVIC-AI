<?php
require __DIR__ . '/../../src/auth.php';
$u = require_login();
require_csrf();
$d = input();
$id = (int)($d['id'] ?? 0);
if ($id < 1) out(['error' => 'Notification not found'], 404);
db()->prepare('UPDATE notifications SET read_at = COALESCE(read_at, NOW()) WHERE id = ? AND user_id = ?')
    ->execute([$id, $u['id']]);
out(['ok' => true]);

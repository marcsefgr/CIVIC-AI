<?php
require __DIR__ . '/../../src/auth.php';
$u = require_login();
if ($_SERVER['REQUEST_METHOD'] !== 'GET') out(['error' => 'GET only'], 405);
$s = db()->prepare("SELECT id, report_id, title, message, created_at, read_at
    FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 100");
$s->execute([$u['id']]);
$items = $s->fetchAll();
$count = db()->prepare('SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL');
$count->execute([$u['id']]);
out(['items' => $items, 'unread_count' => (int)$count->fetchColumn()]);

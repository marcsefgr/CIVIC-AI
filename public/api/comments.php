<?php
require __DIR__ . '/../../src/auth.php';
$admin = require_admin();
require_csrf();
$d = input();
$id = (int)($d['report_id'] ?? 0);
$body = trim($d['body'] ?? '');
if ($id < 1 || $body === '' || mb_strlen($body) > 2000) out(['error' => 'Report and comment (max 2000) required'], 422);
$s = db()->prepare('SELECT id, user_id FROM reports WHERE id = ?');
$s->execute([$id]);
$report = $s->fetch();
if (!$report) out(['error' => 'Report not found'], 404);
 $pdo = db();
 $pdo->beginTransaction();
 try {
    $pdo->prepare('INSERT INTO comments (report_id, user_id, body) VALUES (?, ?, ?)')->execute([$id, $admin['id'], $body]);
    $commentId = (int)$pdo->lastInsertId();
    $pdo->prepare("INSERT IGNORE INTO notifications (user_id, event_key, report_id, title, message)
        VALUES (?, ?, ?, 'Staff update', ?)")
        ->execute([$report['user_id'], "report:$id:comment:$commentId", $id, sprintf('Staff added an update to R-%03d.', $id)]);
    $pdo->commit();
 } catch (Throwable $e) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    throw $e;
 }
out(['id' => $commentId], 201);

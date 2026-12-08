<?php
require __DIR__ . '/../../src/auth.php';
$admin = require_admin();
require_csrf();
$d = input();
$id = (int)($d['id'] ?? 0);
$comment = trim((string)($d['comment'] ?? ''));
if ($id < 1 || mb_strlen($comment) > 2000) out(['error' => 'A valid report and a comment of at most 2000 characters are required'], 422);
$allowed = [
    'status'   => ['Submitted', 'In Review', 'In Progress', 'Resolved', 'Rejected'],
    'category' => ['Infrastructure', 'Public Safety', 'Sanitation', 'Environment', 'Public Spaces', 'Other'],
    'priority' => ['Low', 'Medium', 'High', 'Urgent'],
];
$set = [];
foreach ($allowed as $field => $values) {
    if (!array_key_exists($field, $d)) continue;
    if (!in_array($d[$field], $values, true)) out(['error' => "Invalid $field"], 422);
    $set[$field] = $d[$field];
}
if (!$set && $comment === '') out(['error' => 'Nothing to update'], 422);

$pdo = db();
$pdo->beginTransaction();
$s = $pdo->prepare('SELECT status, category, priority, user_id FROM reports WHERE id = ? FOR UPDATE');
$s->execute([$id]);
$report = $s->fetch();
if (!$report) { $pdo->rollBack(); out(['error' => 'Not found'], 404); }
$old = $report['status'];
$hasCategory = array_key_exists('category', $set);
$hasPriority = array_key_exists('priority', $set);
$decisionLocked = $report['category'] !== null || $report['priority'] !== null;
if ($decisionLocked && ($hasCategory || $hasPriority)) {
    $pdo->rollBack();
    out(['error' => 'The final category and priority are locked after the initial Admin decision'], 409);
}
if (($hasCategory || $hasPriority) && !($hasCategory && $hasPriority)) {
    $pdo->rollBack();
    out(['error' => 'Set the initial final category and priority together'], 422);
}
$next = $set['status'] ?? $old;
if ($old === 'Submitted' && $next === 'Submitted' && ($hasCategory || $hasPriority || $comment !== '')) {
    $pdo->rollBack();
    out(['error' => 'Choose a report status before saving the initial Admin review'], 422);
}
if (isset($set['status']) && $set['status'] === 'Submitted' && $old !== 'Submitted') {
    $pdo->rollBack();
    out(['error' => 'Submitted is the initial status and cannot be restored after review begins'], 409);
}
if (isset($set['status']) && $next !== $old && $next !== 'Rejected') {
    $rank = ['Submitted' => 0, 'In Review' => 1, 'In Progress' => 2, 'Resolved' => 3, 'Rejected' => 3];
    if ($rank[$next] < $rank[$old]) {
        $pdo->rollBack();
        out(['error' => 'Report status cannot move backward'], 409);
    }
}
if (isset($set['status']) && $next !== $old) {
    $category = $report['category'] ?? $set['category'] ?? null;
    $priority = $report['priority'] ?? $set['priority'] ?? null;
    if ($category === null || $priority === null) {
        $pdo->rollBack();
        out(['error' => 'Choose a final category and priority before changing the report status'], 422);
    }
}
if (in_array($old, ['Resolved', 'Rejected'], true) && ($set || $comment !== '')) {
    $pdo->rollBack();
    out(['error' => 'Final admin values are locked for resolved and rejected reports'], 409);
}

$audit = [];
foreach (['category', 'priority'] as $field) {
    if (!array_key_exists($field, $set)) continue;
    $oldValue = $report[$field] ?? null;
    if ((string)$oldValue !== (string)$set[$field]) $audit[] = [$field, $oldValue, $set[$field]];
}
$cols = implode(', ', array_map(fn($f) => "$f = ?", array_keys($set))); // names come from the whitelist above
if ($set) $pdo->prepare("UPDATE reports SET $cols WHERE id = ?")->execute([...array_values($set), $id]);
if (isset($set['status']) && $set['status'] !== $old) {
    $pdo->prepare('INSERT INTO status_history (report_id, user_id, from_status, to_status) VALUES (?, ?, ?, ?)')
        ->execute([$id, $admin['id'], $old, $set['status']]);
    $pdo->prepare("INSERT IGNORE INTO notifications (user_id, event_key, report_id, title, message)
        VALUES (?, ?, ?, 'Report status updated', ?)")
        ->execute([$report['user_id'], "report:$id:status:" . rawurlencode($set['status']), $id,
            sprintf('R-%03d is now %s.', $id, $set['status'])]);
}
if ($audit && db()->query("SHOW TABLES LIKE 'report_audit'")->fetchColumn()) {
    $log = $pdo->prepare('INSERT INTO report_audit (report_id, user_id, field, old_value, new_value) VALUES (?, ?, ?, ?, ?)');
    foreach ($audit as [$field, $oldValue, $newValue])
        $log->execute([$id, $admin['id'], $field, $oldValue === null ? null : (string)$oldValue, $newValue === null ? null : (string)$newValue]);
}
$commentId = null;
if ($comment !== '') {
    $pdo->prepare('INSERT INTO comments (report_id, user_id, body) VALUES (?, ?, ?)')
        ->execute([$id, $admin['id'], $comment]);
    $commentId = (int)$pdo->lastInsertId();
    $pdo->prepare("INSERT IGNORE INTO notifications (user_id, event_key, report_id, title, message)
        VALUES (?, ?, ?, 'Staff update', ?)")
        ->execute([$report['user_id'], "report:$id:comment:$commentId", $id,
            sprintf('Staff added an update to R-%03d.', $id)]);
}
$pdo->commit();
out(['ok' => true, 'comment_id' => $commentId]);

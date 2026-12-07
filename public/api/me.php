<?php
require __DIR__ . '/../../src/auth.php';
$u = user() ?? out(['error' => 'Not signed in'], 401);
$u['csrf_token'] = csrf_token();
out($u);

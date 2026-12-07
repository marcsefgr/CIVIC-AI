<?php
require __DIR__ . '/../../src/auth.php';
require_login(true);
require_csrf();
input();
session_destroy();
out(['ok' => true]);

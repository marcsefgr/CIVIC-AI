<?php
require __DIR__ . '/../../src/auth.php';
require __DIR__ . '/../../src/address_options.php';
require_login();
if ($_SERVER['REQUEST_METHOD'] !== 'GET') out(['error' => 'GET only'], 405);
out(civicai_address_options());

<?php

function civicai_registration_code(): string
{
    $alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $code = '';
    for ($i = 0; $i < 6; $i++) $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    return $code;
}

function civicai_registration_code_hash(string $code): string
{
    return hash('sha256', strtoupper(trim($code)));
}

function civicai_normalize_resident_name(string $name): string
{
    return mb_strtolower(preg_replace('/\s+/u', ' ', trim($name)) ?? '', 'UTF-8');
}

function civicai_code_encryption_key(): string
{
    $hex = trim(env('REGISTRATION_CODE_ENCRYPTION_KEY'));
    if (!preg_match('/\A[a-f0-9]{64}\z/i', $hex))
        throw new RuntimeException('Registration-code encryption key is not configured.');
    $key = hex2bin($hex);
    if ($key === false || strlen($key) !== 32)
        throw new RuntimeException('Registration-code encryption key is invalid.');
    return $key;
}

function civicai_encrypt_registration_code(string $code, int $residentId): array
{
    $nonce = random_bytes(12);
    $tag = '';
    $ciphertext = openssl_encrypt(
        strtoupper($code), 'aes-256-gcm', civicai_code_encryption_key(),
        OPENSSL_RAW_DATA, $nonce, $tag, 'civicai:resident-code:' . $residentId
    );
    if ($ciphertext === false || strlen($tag) !== 16)
        throw new RuntimeException('Could not encrypt registration code.');
    return ['ciphertext' => $ciphertext, 'nonce' => $nonce, 'tag' => $tag];
}

function civicai_decrypt_registration_code(array $row): string
{
    foreach (['code_ciphertext', 'code_nonce', 'code_tag'] as $column)
        if (!isset($row[$column])) throw new RuntimeException('Registration code is unavailable.');
    $code = openssl_decrypt(
        $row['code_ciphertext'], 'aes-256-gcm', civicai_code_encryption_key(),
        OPENSSL_RAW_DATA, $row['code_nonce'], $row['code_tag'],
        'civicai:resident-code:' . (int)$row['resident_id']
    );
    if (!is_string($code) || !preg_match('/\A[A-HJ-NP-Z2-9]{6}\z/', $code))
        throw new RuntimeException('Registration code could not be verified.');
    return $code;
}

function civicai_issue_registration_code(PDO $pdo, int $residentId, ?int $issuerId, bool $replace = false): string
{
    for ($attempt = 0; $attempt < 12; $attempt++) {
        $code = civicai_registration_code();
        $encrypted = civicai_encrypt_registration_code($code, $residentId);
        try {
            if ($replace) {
                $s = $pdo->prepare("UPDATE resident_registration_codes SET code_hash = ?, code_ciphertext = ?,
                        code_nonce = ?, code_tag = ?, status = 'available', expires_at = DATE_ADD(NOW(), INTERVAL 7 DAY),
                        used_at = NULL, revoked_at = NULL, issued_by = ? WHERE resident_id = ?");
                $s->execute([civicai_registration_code_hash($code), $encrypted['ciphertext'], $encrypted['nonce'], $encrypted['tag'], $issuerId, $residentId]);
                if ($s->rowCount() === 1) return $code;
                throw new RuntimeException('Registration-code record was not found.');
            }
            $s = $pdo->prepare("INSERT INTO resident_registration_codes
                (resident_id, code_hash, code_ciphertext, code_nonce, code_tag, expires_at, issued_by)
                VALUES (?, ?, ?, ?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY), ?)");
            $s->execute([$residentId, civicai_registration_code_hash($code), $encrypted['ciphertext'], $encrypted['nonce'], $encrypted['tag'], $issuerId]);
            return $code;
        } catch (PDOException $e) {
            if ($e->getCode() !== '23000') throw $e;
            // The unique hash constraint makes even the vanishingly unlikely
            // collision safe; generate another code rather than reusing one.
        }
    }
    throw new RuntimeException('Could not generate a unique registration code.');
}

function civicai_profile_payload(array $data, array $addresses): array
{
    $given = trim((string)($data['given_name'] ?? ''));
    $middle = trim((string)($data['middle_name'] ?? ''));
    $last = trim((string)($data['last_name'] ?? ''));
    $dob = trim((string)($data['date_of_birth'] ?? ''));
    $sex = trim((string)($data['sex'] ?? ''));
    $civil = trim((string)($data['civil_status'] ?? ''));
    $phone = trim((string)($data['contact_number'] ?? ''));
    $email = strtolower(trim((string)($data['contact_email'] ?? '')));
    $purok = trim((string)($data['purok'] ?? ''));
    $address = trim((string)($data['permanent_address'] ?? ''));
    $name = trim(implode(' ', array_filter([$given, $middle, $last], fn($part) => $part !== '')));
    $dobParts = explode('-', $dob);
    $validDob = count($dobParts) === 3 && checkdate((int)$dobParts[1], (int)$dobParts[2], (int)$dobParts[0]);
    $validPhone = $phone === '' || preg_match('/\A(?:\+?63|0)9\d{9}\z/', $phone) || preg_match('/\A09XX-XXX-\d{4}\z/i', $phone);
    if (mb_strlen($given) < 2 || mb_strlen($given) > 60 || mb_strlen($middle) > 60 ||
        mb_strlen($last) < 2 || mb_strlen($last) > 60 || mb_strlen($name) > 100 ||
        !$validDob || $dob >= date('Y-m-d') ||
        !in_array($sex, ['Female', 'Male', 'Prefer not to say'], true) ||
        !in_array($civil, ['Single', 'Married', 'Widowed', 'Separated'], true) ||
        !$validPhone || mb_strlen($phone) > 32 ||
        ($email !== '' && (!filter_var($email, FILTER_VALIDATE_EMAIL) || mb_strlen($email) > 190)) ||
        mb_strlen($purok) < 2 || mb_strlen($purok) > 80 || !in_array($address, $addresses, true))
        throw new InvalidArgumentException('Check the resident name, birth date, contact details, and official address.');
    return [
        'name' => $name, 'given_name' => $given, 'middle_name' => $middle === '' ? null : $middle,
        'last_name' => $last, 'date_of_birth' => $dob, 'sex' => $sex, 'civil_status' => $civil,
        'contact_number' => $phone === '' ? null : $phone, 'contact_email' => $email === '' ? null : $email,
        'purok' => $purok, 'permanent_address' => $address,
    ];
}

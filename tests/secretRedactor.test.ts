import assert from 'node:assert/strict';
import test from 'node:test';
import {
  maskPreview,
  scrubSecretsPreFlight,
  shannonEntropy,
} from '../src/core/secretRedactor.ts';

test('shannonEntropy computes exact Shannon bits per character', () => {
  assert.equal(shannonEntropy(''), 0);
  assert.equal(shannonEntropy('aaaaaa'), 0);
  assert.equal(shannonEntropy('ababab'), 1);
  assert.equal(shannonEntropy('abcd'), 2);
  assert.ok(shannonEntropy('9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG') >= 3.6);
});

test('maskPreview abbreviates long secrets and never exposes short raw secrets', () => {
  assert.equal(maskPreview('sk_live_9876543210abcdef'), 'sk_l...cdef');
  assert.equal(maskPreview(''), '****');

  const shortSecret = 's3cr3t';
  const shortMasked = maskPreview(shortSecret);
  assert.equal(shortMasked.includes(shortSecret), false);

  const tinySecret = 'pass';
  const tinyMasked = maskPreview(tinySecret);
  assert.equal(tinyMasked.includes(tinySecret), false);
});

test('scrubSecretsPreFlight initializes all 5 stats categories to zero on clean input', () => {
  const result = scrubSecretsPreFlight('{"status": "ok", "count": 3}');
  assert.equal(result.scrubbedText, '{"status": "ok", "count": 3}');
  assert.deepEqual(result.redactions, []);
  assert.deepEqual(result.stats, {
    total: 0,
    byCategory: {
      header: 0,
      query: 0,
      'token-prefix': 0,
      'kv-secret': 0,
      entropy: 0,
    },
  });
});

test('scrubSecretsPreFlight masks sensitive headers while preserving header names and auth schemes', () => {
  const rawSecrets = [
    'sk_live_super_secret_987654',
    'dXNlcjpzdXBlcl9zZWNyZXRfcGFzcw==',
    'tok_custom_alpha_123456',
    'my-x-api-key-value-999',
    'api-key-header-secret-777',
    'auth-tok-header-value-555',
    'sec-key-header-value-333',
    'session_id=abc987def654; csrf=xyz123',
    'sid=cookie_val_999; HttpOnly',
  ];

  const input = [
    `curl -X POST "https://api.payflow.dev/v1/refunds" \\`,
    `  -H "Authorization: Bearer ${rawSecrets[0]}" \\`,
    `  -H "Proxy-Authorization: Basic ${rawSecrets[1]}" \\`,
    `  -H "Authorization: Token ${rawSecrets[2]}" \\`,
    `  -H "X-API-Key: ${rawSecrets[3]}" \\`,
    `  -H 'Api-Key: ${rawSecrets[4]}' \\`,
    `  -H "X-Auth-Token: ${rawSecrets[5]}" \\`,
    `  -H "X-Secret-Key: ${rawSecrets[6]}" \\`,
    `  -H "Cookie: ${rawSecrets[7]}" \\`,
    `  -H "Set-Cookie: ${rawSecrets[8]}"`,
  ].join('\n');

  const result = scrubSecretsPreFlight(input, 'local-parse');
  assert.equal(result.stats.byCategory.header, 9);
  assert.equal(result.stats.total, 9);

  assert.match(result.scrubbedText, /Authorization: Bearer <REDACTED_BEARER_1>/);
  assert.match(result.scrubbedText, /Proxy-Authorization: Basic <REDACTED_BASIC_2>/);
  assert.match(result.scrubbedText, /Authorization: Token <REDACTED_TOKEN_3>/);
  assert.match(result.scrubbedText, /X-API-Key: <REDACTED_API_KEY_4>/);
  assert.match(result.scrubbedText, /Api-Key: <REDACTED_API_KEY_5>/);
  assert.match(result.scrubbedText, /X-Auth-Token: <REDACTED_AUTH_TOKEN_6>/);
  assert.match(result.scrubbedText, /X-Secret-Key: <REDACTED_SECRET_KEY_7>/);
  assert.match(result.scrubbedText, /Cookie: <REDACTED_COOKIE_8>/);
  assert.match(result.scrubbedText, /Set-Cookie: <REDACTED_COOKIE_9>/);

  const serialized = JSON.stringify(result);
  for (const secret of rawSecrets) {
    assert.equal(serialized.includes(secret), false, `Raw secret leaked: ${secret}`);
  }
  assert.equal(result.redactions.every((r) => r.target === 'local-parse'), true);
  assert.equal(result.redactions.every((r) => r.category === 'header'), true);
});

test('scrubSecretsPreFlight masks URL user:pass and secret query parameters without masking benign params', () => {
  const secrets = [
    'svc_user:s3cr3tP4ssword!',
    'qry_api_key_123456',
    'qry_tok_987654',
    'qry_access_abc',
    'qry_secret_def',
    'qry_pass_ghi',
    'qry_auth_jkl',
    'qry_key_mno',
  ];

  const input =
    `https://${secrets[0]}@api.payflow.dev/v1/charges` +
    `?api_key=${secrets[1]}&dry_run=false&token=${secrets[2]}&author=ada` +
    `&access_token=${secrets[3]}&secret=${secrets[4]}&password=${secrets[5]}` +
    `&sort_key=created_at&auth=${secrets[6]}&key=${secrets[7]}`;

  const result = scrubSecretsPreFlight(input);
  assert.equal(result.stats.byCategory.query, 8);
  assert.match(result.scrubbedText, /^https:\/\/<REDACTED_URL_AUTH_1>@api\.payflow\.dev\/v1\/charges/);
  assert.match(result.scrubbedText, /dry_run=false/);
  assert.match(result.scrubbedText, /author=ada/);
  assert.match(result.scrubbedText, /sort_key=created_at/);
  assert.match(result.scrubbedText, /api_key=<REDACTED_QUERY_API_KEY_2>/);

  const serialized = JSON.stringify(result);
  for (const secret of secrets) {
    assert.equal(serialized.includes(secret), false, `URL/query secret leaked: ${secret}`);
  }
});

test('scrubSecretsPreFlight masks known token prefixes, JWTs, and PEM private keys', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c3JfMTIzNCIsImFkbWluIjp0cnVlfQ.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const pem = [
    '-----BEGIN RSA PRIVATE KEY-----',
    'MIIEowIBAAKCAQEA7V5f9qK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG9fK2mP8qR4vW7x',
    'Z1nB5cT3yL6hJ0dG9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG==',
    '-----END RSA PRIVATE KEY-----',
  ].join('\n');

  const tokens = [
    'sk_live_51H9xZ1nB5cT3yL6hJ0dG',
    'sk_test_42K8mP9qR1vW3xZ5',
    'rk_live_77P2mK9qR4vW7xZ1',
    'AIzaSyD9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG',
    'ghp_9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG',
    'gho_8xZ1nB5cT3yL6hJ0dG9fK2mP8qR4vW',
    'github_pat_11AAABBB09fK2mP8qR4vW7xZ1nB5cT3yL',
    'AKIAIOSFODNN7EXAMPLE',
    'xoxb-' + '1234567890-1234567890-aBcDeFgHiJkLmNoPqRsTuVwX',
    'xoxp-' + '9876543210-1234567890-zYxWvUtSrQpOnMlKjIhGfEdC',
    'sk-proj-9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG',
    'sk-9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG',
    jwt,
    pem,
  ];

  const input = tokens.map((t, idx) => `item_${idx}: ${t}`).join('\n');
  const result = scrubSecretsPreFlight(input);

  assert.equal(result.stats.byCategory['token-prefix'], tokens.length);
  assert.equal(result.stats.total, tokens.length);

  const serialized = JSON.stringify(result);
  for (const token of tokens) {
    assert.equal(serialized.includes(token), false, `Prefix/PEM token leaked: ${token.slice(0, 16)}`);
  }
  assert.match(result.scrubbedText, /<REDACTED_PRIVATE_KEY_\d+>/);
  assert.match(result.scrubbedText, /<REDACTED_JWT_\d+>/);
});

test('scrubSecretsPreFlight masks JSON and KV secret fields without corrupting nulls or placeholders', () => {
  const kvSecrets = [
    'raw_api_key_abc123',
    'raw_camel_apiKey_456',
    'raw_secret_val_789',
    'cs_live_secret_value_000',
    'hunter2_password_111',
    'acc_tok_value_222',
    'ref_tok_value_333',
    'priv_key_value_444',
  ];

  const input = JSON.stringify({
    api_key: kvSecrets[0],
    apiKey: kvSecrets[1],
    secret: kvSecrets[2],
    client_secret: kvSecrets[3],
    password: kvSecrets[4],
    access_token: kvSecrets[5],
    refresh_token: kvSecrets[6],
    private_key: kvSecrets[7],
    empty_secret: '',
    nullable_secret: null,
    password_nullable: null,
    already_redacted: '<REDACTED_CUSTOM_1>',
  }, null, 2);

  // Also ensure the secret key name `password` with `null` stays unmasked as `null`
  const inputWithNullSecretKey = input.replace('"nullable_secret": null', '"client_secret": null');
  const result = scrubSecretsPreFlight(inputWithNullSecretKey);

  assert.equal(result.stats.byCategory['kv-secret'], 8);
  assert.match(result.scrubbedText, /"client_secret": "<REDACTED_CLIENT_SECRET_\d+>"/);
  assert.match(result.scrubbedText, /"client_secret": null/);
  assert.match(result.scrubbedText, /"password_nullable": null/);
  assert.match(result.scrubbedText, /"already_redacted": "<REDACTED_CUSTOM_1>"/);

  const serialized = JSON.stringify(result);
  for (const secret of kvSecrets) {
    assert.equal(serialized.includes(secret), false, `KV secret leaked: ${secret}`);
  }
});

test('scrubSecretsPreFlight catches high-entropy tokens >= 20 chars and does NOT false-positive on UUIDs, ISO timestamps, URLs, or normal identifiers', () => {
  const highEntropySecret = '9fK2mP8qR4vW7xZ1nB5cT3yL6hJ0dG';
  const base64Token = 'dGhpcy1pcy1hLXJhbmRvbS1zZWNyZXQtdG9rZW4tOTg3NjU=';

  const safeUuid = '550e8400-e29b-41d4-a716-446655440000';
  const safeTimestamp = '2026-12-05T10:15:30Z';
  const safeOffsetTimestamp = '2026-12-05T10:15:30.123+05:30';
  const safeEndpointUrl = 'https://api.payflow.dev/v1/charges/ch_9821a4/refunds';
  const safeSnakeKey = 'customer_fulfillment_notification_enabled';
  const safeCamelKey = 'customerFulfillmentNotificationEnabled';
  const safeTaskSlug = 'task-manager-worker-v2-alpha';
  const safeJsonKeyWithDigits = 'x_custom_v2_signing_algorithm_name';

  const input = JSON.stringify(
    {
      request_id: safeUuid,
      created_at: safeTimestamp,
      updated_at: safeOffsetTimestamp,
      webhook_url: safeEndpointUrl,
      [safeSnakeKey]: true,
      [safeCamelKey]: 'enabled',
      [safeJsonKeyWithDigits]: 'hmac_sha256',
      worker_slug: safeTaskSlug,
      custom_token: highEntropySecret,
      signing_digest: base64Token,
    },
    null,
    2
  );

  const result = scrubSecretsPreFlight(input);

  // Only the two high-entropy secrets should be masked
  assert.equal(result.stats.byCategory.entropy, 2);
  assert.equal(result.stats.total, 2);

  // Safe values MUST remain completely intact
  assert.equal(result.scrubbedText.includes(safeUuid), true);
  assert.equal(result.scrubbedText.includes(safeTimestamp), true);
  assert.equal(result.scrubbedText.includes(safeOffsetTimestamp), true);
  assert.equal(result.scrubbedText.includes(safeEndpointUrl), true);
  assert.equal(result.scrubbedText.includes(safeSnakeKey), true);
  assert.equal(result.scrubbedText.includes(safeCamelKey), true);
  assert.equal(result.scrubbedText.includes(safeJsonKeyWithDigits), true);
  assert.equal(result.scrubbedText.includes(safeTaskSlug), true);

  // High-entropy values MUST be scrubbed and have entropyScore >= 3.6
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(highEntropySecret), false);
  assert.equal(serialized.includes(base64Token), false);
  assert.match(result.scrubbedText, /<REDACTED_ENTROPY_SECRET_1>/);
  assert.match(result.scrubbedText, /<REDACTED_ENTROPY_SECRET_2>/);
  assert.equal(
    result.redactions.every((r) => typeof r.entropyScore === 'number' && r.entropyScore >= 3.6),
    true
  );
});

test('scrubSecretsPreFlight masks multiple unquoted prose headers on the same line and curl -u basic credentials', () => {
  const prose = 'Send X-API-Key: key_inline_999, Cookie: session=abc_xyz_123';
  const proseResult = scrubSecretsPreFlight(prose);
  assert.equal(proseResult.stats.byCategory.header, 2);
  assert.match(proseResult.scrubbedText, /X-API-Key: <REDACTED_API_KEY_1>/);
  assert.match(proseResult.scrubbedText, /Cookie: <REDACTED_COOKIE_2>/);
  assert.equal(JSON.stringify(proseResult).includes('key_inline_999'), false);
  assert.equal(JSON.stringify(proseResult).includes('session=abc_xyz_123'), false);

  const curlBasic = 'curl -u svc_account:super_pass_42 https://api.payflow.dev/v1/charges';
  const basicResult = scrubSecretsPreFlight(curlBasic);
  assert.equal(basicResult.stats.byCategory.header, 1);
  assert.match(basicResult.scrubbedText, /curl -u <REDACTED_BASIC_1> https:\/\/api\.payflow\.dev\/v1\/charges/);
  assert.equal(JSON.stringify(basicResult).includes('super_pass_42'), false);

  const emptyBearer = '{"Authorization": "Bearer "}';
  const emptyBearerResult = scrubSecretsPreFlight(emptyBearer);
  assert.equal(emptyBearerResult.stats.total, 0);
  assert.equal(emptyBearerResult.scrubbedText, emptyBearer);
});

test('scrubSecretsPreFlight masks unquoted header keys with quoted values (YAML / JS / prose)', () => {
  const secrets = ['my_short_secret', 'api_val_short', 'session=abc123', 'custom_tok_short'];
  const input = [
    `Authorization: "Bearer ${secrets[0]}"`,
    `X-API-Key: "${secrets[1]}"`,
    `Cookie: '${secrets[2]}'`,
    `X-Auth-Token: \`${secrets[3]}\``,
  ].join('\n');

  const result = scrubSecretsPreFlight(input);
  assert.equal(result.stats.byCategory.header, 4);
  assert.equal(result.stats.total, 4);
  assert.match(result.scrubbedText, /Authorization: "Bearer <REDACTED_BEARER_1>"/);
  assert.match(result.scrubbedText, /X-API-Key: "<REDACTED_API_KEY_2>"/);
  assert.match(result.scrubbedText, /Cookie: '<REDACTED_COOKIE_3>'/);
  assert.match(result.scrubbedText, /X-Auth-Token: `<REDACTED_AUTH_TOKEN_4>`/);

  const serialized = JSON.stringify(result);
  for (const secret of secrets) {
    assert.equal(serialized.includes(secret), false, `Secret leaked: ${secret}`);
  }
});

test('scrubSecretsPreFlight preserves non-Bearer Authorization schemes and masks the full credential without leaking', () => {
  const input = [
    'Authorization: ApiKey custom_secret_token_value',
    'Authorization: Digest username="Mufasa", realm="testrealm@host.com", response="6629fae49393a05397450978507c4ef1"',
    'Authorization: HMAC hmac_sig_987654',
    'Authorization: OAuth oauth_tok_123456',
    'Authorization: Hawk id="dh37fgj492je", mac="aSev9fK2mP8qR4vW"',
    'Authorization: SSWS 00secret_okta_token',
    'Proxy-Authorization: Splunk my_splunk_tok',
    'Authorization: AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261206/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-date, Signature=short_sig_1234',
    'X-API-Key: Bearer my_short_api_secret',
  ].join('\n');

  const result = scrubSecretsPreFlight(input);
  assert.equal(result.stats.byCategory.header, 9);
  assert.match(result.scrubbedText, /Authorization: ApiKey <REDACTED_AUTH_1>/);
  assert.match(result.scrubbedText, /Authorization: Digest <REDACTED_AUTH_2>/);
  assert.match(result.scrubbedText, /Authorization: HMAC <REDACTED_AUTH_3>/);
  assert.match(result.scrubbedText, /Authorization: OAuth <REDACTED_AUTH_4>/);
  assert.match(result.scrubbedText, /Authorization: Hawk <REDACTED_AUTH_5>/);
  assert.match(result.scrubbedText, /Authorization: SSWS <REDACTED_AUTH_6>/);
  assert.match(result.scrubbedText, /Proxy-Authorization: Splunk <REDACTED_AUTH_7>/);
  assert.match(result.scrubbedText, /Authorization: AWS4-HMAC-SHA256 <REDACTED_AUTH_8>/);
  assert.match(result.scrubbedText, /X-API-Key: Bearer <REDACTED_API_KEY_9>/);

  const serialized = JSON.stringify(result);
  for (const leaked of [
    'custom_secret_token_value',
    '6629fae49393a05397450978507c4ef1',
    'hmac_sig_987654',
    'oauth_tok_123456',
    'dh37fgj492je',
    'aSev9fK2mP8qR4vW',
    '00secret_okta_token',
    'my_splunk_tok',
    'AKIAIOSFODNN7EXAMPLE',
    'x-amz-date',
    'short_sig_1234',
    'my_short_api_secret',
  ]) {
    assert.equal(serialized.includes(leaked), false, `Credential leaked: ${leaked}`);
  }

  const extraAuth = [
    '"Authorization": "SSWS 00quoted_okta"',
    '-H "Authorization: raw_single_secret"',
    'Authorization: SSWS <YOUR_OKTA_TOKEN>',
    'Pass Authorization: tok_inline_123 in the header',
    'Authorization: AWS4-HMAC-SHA256 Credential=abc/20261206/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-date, Signature=sig_xyz_99; X-API-Key: key_after_aws',
  ].join('\n');
  const extraResult = scrubSecretsPreFlight(extraAuth);
  assert.equal(extraResult.stats.byCategory.header, 5);
  assert.match(extraResult.scrubbedText, /"Authorization": "SSWS <REDACTED_AUTH_1>"/);
  assert.match(extraResult.scrubbedText, /-H "Authorization: <REDACTED_AUTH_2>"/);
  assert.match(extraResult.scrubbedText, /Authorization: SSWS <YOUR_OKTA_TOKEN>/);
  assert.match(extraResult.scrubbedText, /Pass Authorization: <REDACTED_AUTH_3> in the header/);
  assert.match(
    extraResult.scrubbedText,
    /Authorization: AWS4-HMAC-SHA256 <REDACTED_AUTH_4>; X-API-Key: <REDACTED_API_KEY_5>/
  );
  const extraSerialized = JSON.stringify(extraResult);
  for (const leaked of ['00quoted_okta', 'raw_single_secret', 'tok_inline_123', 'sig_xyz_99', 'key_after_aws']) {
    assert.equal(extraSerialized.includes(leaked), false, `Extra auth leaked: ${leaked}`);
  }
});

test('scrubSecretsPreFlight masks curl --user=user:pass syntax', () => {
  const input = 'curl --user=svc_account:super_pass_42 https://api.payflow.dev/v1/charges';
  const result = scrubSecretsPreFlight(input);
  assert.equal(result.stats.byCategory.header, 1);
  assert.match(result.scrubbedText, /curl --user=<REDACTED_BASIC_1> https:\/\/api\.payflow\.dev\/v1\/charges/);
  assert.equal(JSON.stringify(result).includes('super_pass_42'), false);
  assert.equal(JSON.stringify(result).includes('svc_account'), false);
});

test('scrubSecretsPreFlight bounds unquoted Cookie headers across commas, Expires dates, semicolons, brackets, and parens', () => {
  const reversed = 'Send Cookie: session=abc_xyz_123, X-API-Key: key_inline_999';
  const reversedResult = scrubSecretsPreFlight(reversed);
  assert.equal(reversedResult.stats.byCategory.header, 2);
  assert.match(
    reversedResult.scrubbedText,
    /Send Cookie: <REDACTED_COOKIE_1>, X-API-Key: <REDACTED_API_KEY_2>/
  );
  assert.equal(JSON.stringify(reversedResult).includes('session=abc_xyz_123'), false);
  assert.equal(JSON.stringify(reversedResult).includes('key_inline_999'), false);

  const semiHeaders = 'Cookie: session=abc_xyz_123; X-API-Key: key_inline_999';
  const semiResult = scrubSecretsPreFlight(semiHeaders);
  assert.equal(semiResult.stats.byCategory.header, 2);
  assert.equal(
    semiResult.scrubbedText,
    'Cookie: <REDACTED_COOKIE_1>; X-API-Key: <REDACTED_API_KEY_2>'
  );
  assert.equal(JSON.stringify(semiResult).includes('session=abc_xyz_123'), false);
  assert.equal(JSON.stringify(semiResult).includes('key_inline_999'), false);

  const expiresCookie =
    'Set-Cookie: pref=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT; sid=secret_tok_999';
  const expiresResult = scrubSecretsPreFlight(expiresCookie);
  assert.equal(expiresResult.stats.byCategory.header, 1);
  assert.equal(expiresResult.scrubbedText, 'Set-Cookie: <REDACTED_COOKIE_1>');
  assert.equal(JSON.stringify(expiresResult).includes('secret_tok_999'), false);

  const commaCookies = 'Cookie: a=secret1, b=secret2';
  const commaResult = scrubSecretsPreFlight(commaCookies);
  assert.equal(commaResult.stats.byCategory.header, 1);
  assert.equal(commaResult.scrubbedText, 'Cookie: <REDACTED_COOKIE_1>');
  assert.equal(JSON.stringify(commaResult).includes('secret1'), false);
  assert.equal(JSON.stringify(commaResult).includes('secret2'), false);

  const parens = 'Use (Cookie: session=abc123) in requests';
  const parensResult = scrubSecretsPreFlight(parens);
  assert.equal(parensResult.stats.byCategory.header, 1);
  assert.equal(parensResult.scrubbedText, 'Use (Cookie: <REDACTED_COOKIE_1>) in requests');

  const brackets = '[Cookie: session=abc123]';
  const bracketsResult = scrubSecretsPreFlight(brackets);
  assert.equal(bracketsResult.stats.byCategory.header, 1);
  assert.equal(bracketsResult.scrubbedText, '[Cookie: <REDACTED_COOKIE_1>]');
  assert.equal(JSON.stringify(bracketsResult).includes('session=abc123'), false);
});

test('scrubSecretsPreFlight preserves trailing form-urlencoded params after client_secret in -d payloads', () => {
  const curl =
    'curl -X POST https://api.payflow.dev/v1/oauth/token -d "client_secret=my_super_secret_99&client_id=app123&grant_type=client_credentials"';
  const result = scrubSecretsPreFlight(curl);
  assert.equal(result.stats.byCategory['kv-secret'], 1);
  assert.equal(result.stats.total, 1);
  assert.equal(
    result.scrubbedText,
    'curl -X POST https://api.payflow.dev/v1/oauth/token -d "client_secret=<REDACTED_CLIENT_SECRET_1>&client_id=app123&grant_type=client_credentials"'
  );
  assert.equal(JSON.stringify(result).includes('my_super_secret_99'), false);
});

test('scrubSecretsPreFlight does not false-positive mask error codes, numbered camelCase/dot-paths, or plain hostnames', () => {
  const safeTokens = [
    'UNAUTHORIZED_REQUEST',
    'PAYMENT_AUTHORIZATION',
    'HTTP_422_UNPROCESSABLE',
    'staging-api.payflow.internal',
    'webhooks.eu-west-1.acme.io',
    'api-v2.staging.payflow.dev',
    'customer.billing.address.line1',
    'oauth2RefreshTokenPolicy',
    'v2FulfillmentWebhookUrl',
    'createUserV2Endpoint',
  ];

  const input = safeTokens.join('\n');
  const result = scrubSecretsPreFlight(input);
  assert.equal(result.stats.total, 0);
  assert.deepEqual(result.redactions, []);
  for (const tok of safeTokens) {
    assert.equal(result.scrubbedText.includes(tok), true, `Falsely redacted: ${tok}`);
  }
});

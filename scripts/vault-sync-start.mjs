import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';

/**
 * Reusable zero-dependency boot sync helper for bdt-golf-feed.
 * - Fails open if AVAULT_TOKEN is unset or vault is temporarily unreachable.
 * - Uses ephemeral X25519 keypair to unseal scoped prod secrets in RAM.
 * - Auto-generates missing hex-32 admin/cron/backup tokens if absent in both panel & vault.
 * - Syncs panel env vars & service account credentials into ash10-vault idempotently.
 */
export async function runVaultSyncAndStart(appSpec) {
  const token = (process.env.AVAULT_TOKEN || '').trim();
  const vaultUrl = (process.env.AVAULT_URL || 'https://vault.ash10.dev').replace(/\/+$/, '');
  const environment = (process.env.AVAULT_ENV || 'prod').trim();

  if (!token) {
    return spawnTarget(appSpec.startCmd, process.env);
  }

  let mergedEnv = { ...process.env };
  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519', {
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'der' },
    });

    const leaseRes = await fetchWithTimeout(`${vaultUrl}/api/v1/agent/env-lease`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        projectSlug: appSpec.projectSlug,
        environment,
        ephemeralPublicKey: publicKey.toString('base64url'),
      }),
    });

    let vaultEnv = {};
    if (leaseRes.ok) {
      const leaseJson = await leaseRes.json();
      if (leaseJson?.sealed) {
        const unsealed = unsealTransport(leaseJson.sealed, privateKey);
        vaultEnv = unsealed?.env || {};
      }
    } else if (leaseRes.status !== 404) {
      console.warn(`[vault-sync] env-lease returned HTTP ${leaseRes.status}; falling back to process.env`);
    }

    const upsert = async (payload) => {
      const res = await fetchWithTimeout(`${vaultUrl}/api/v1/agent/secrets/upsert`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`upsert HTTP ${res.status}: ${text.slice(0, 120)}`);
      }
      return res.json();
    };

    for (const keyName of appSpec.autoGenerateHex32Keys || []) {
      const current = (vaultEnv[keyName] || mergedEnv[keyName] || '').trim();
      if (!current) {
        const generated = crypto.randomBytes(32).toString('hex');
        vaultEnv[keyName] = generated;
        await upsert({
          kind: 'env',
          projectSlug: appSpec.projectSlug,
          projectName: appSpec.projectName,
          environment,
          keyName,
          value: generated,
        });
        console.log(`[vault-sync] generated and stored ${appSpec.projectSlug}/${environment}/${keyName}`);
      }
    }

    for (const keyName of appSpec.syncKeys || []) {
      const panelVal = (mergedEnv[keyName] || '').trim();
      if (panelVal && !vaultEnv[keyName]) {
        await upsert({
          kind: 'env',
          projectSlug: appSpec.projectSlug,
          projectName: appSpec.projectName,
          environment,
          keyName,
          value: panelVal,
        });
        vaultEnv[keyName] = panelVal;
        console.log(`[vault-sync] synced ${appSpec.projectSlug}/${environment}/${keyName} -> vault`);
      }
    }

    mergedEnv = { ...mergedEnv, ...vaultEnv };

    for (const acct of appSpec.accountSyncs || []) {
      const secretVal = (mergedEnv[acct.envKey] || '').trim();
      if (!secretVal) continue;
      const hashKey = `__ACCT_HASH_${acct.accountSlug.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_${acct.fieldKey.toUpperCase()}`;
      const fp = crypto.createHash('sha256').update(secretVal).digest('hex').slice(0, 16);
      if (vaultEnv[hashKey] !== fp) {
        await upsert({
          kind: 'account',
          accountSlug: acct.accountSlug,
          serviceName: acct.serviceName,
          accountLabel: acct.accountLabel,
          loginUrl: acct.loginUrl,
          fieldKey: acct.fieldKey,
          fieldType: acct.fieldType || 'api_key',
          defaultAuthInjection: acct.defaultAuthInjection || { type: 'bearer', fieldKey: acct.fieldKey },
          value: secretVal,
        });
        await upsert({
          kind: 'env',
          projectSlug: appSpec.projectSlug,
          environment,
          keyName: hashKey,
          value: fp,
        });
        console.log(`[vault-sync] updated service account ${acct.accountSlug}/${acct.fieldKey}`);
      }
    }

    if (typeof appSpec.customBootstrap === 'function') {
      await appSpec.customBootstrap({ mergedEnv, vaultEnv, upsert, execFileSync });
    }
  } catch (err) {
    console.warn(`[vault-sync] sync warning (booting with panel env): ${err instanceof Error ? err.message : String(err)}`);
  }

  delete mergedEnv.AVAULT_TOKEN;
  delete mergedEnv.AVAULT_URL;
  for (const k of Object.keys(mergedEnv)) {
    if (k.startsWith('__ACCT_HASH_')) {
      delete mergedEnv[k];
    }
  }

  return spawnTarget(appSpec.startCmd, mergedEnv);
}

function unsealTransport(sealed, privateKeyDer) {
  const priv = crypto.createPrivateKey({ key: privateKeyDer, format: 'der', type: 'pkcs8' });
  const pub = crypto.createPublicKey({
    key: Buffer.from(sealed.serverPublicKey, 'base64url'),
    format: 'der',
    type: 'spki',
  });
  const shared = crypto.diffieHellman({ privateKey: priv, publicKey: pub });
  const aesKey = Buffer.from(
    crypto.hkdfSync('sha256', shared, Buffer.from(sealed.salt, 'base64url'), Buffer.from('ash10-vault-lease-v1', 'utf8'), 32),
  );
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(sealed.iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(sealed.authTag, 'base64url'));
    const pt = Buffer.concat([
      decipher.update(Buffer.from(sealed.ciphertext, 'base64url')),
      decipher.final(),
    ]);
    return JSON.parse(pt.toString('utf8'));
  } finally {
    shared.fill(0);
    aesKey.fill(0);
  }
}

async function fetchWithTimeout(url, init, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function spawnTarget(cmd, env) {
  if (process.env.AVAULT_DRY_RUN === '1') {
    return { env };
  }
  const child = spawn(cmd[0], cmd.slice(1), { env, stdio: 'inherit' });
  const forward = (sig) => {
    try {
      child.kill(sig);
    } catch {
      // ignore
    }
  };
  process.on('SIGTERM', () => forward('SIGTERM'));
  process.on('SIGINT', () => forward('SIGINT'));
  child.on('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 1);
  });
  return { child };
}

await runVaultSyncAndStart({
  projectSlug: 'bdt-golf-feed',
  projectName: 'BDT Golf Feed',
  autoGenerateHex32Keys: ['ADMIN_TOKEN', 'CRON_SECRET', 'BACKUP_TOKEN'],
  syncKeys: [
    'DATABASE_URL',
    'ADMIN_TOKEN',
    'GHIN_USERNAME',
    'GHIN_PASSWORD',
    'EMAIL_API_KEY',
    'EMAIL_FROM',
    'EMAIL_API_URL',
    'VAPID_PUBLIC_KEY',
    'VAPID_PRIVATE_KEY',
    'VAPID_SUBJECT',
    'CRON_SECRET',
    'BACKUP_TOKEN',
    'NEXT_PUBLIC_SITE_URL',
  ],
  accountSyncs: [
    {
      accountSlug: 'bdt-golf',
      serviceName: 'bdt-golf-feed',
      accountLabel: 'admin',
      loginUrl: 'https://bdt.ash10.dev/admin',
      envKey: 'ADMIN_TOKEN',
      fieldKey: 'api_key',
      fieldType: 'api_key',
      defaultAuthInjection: { type: 'bearer', fieldKey: 'api_key' },
    },
    {
      accountSlug: 'bdt-ghin',
      serviceName: 'ghin',
      accountLabel: 'bdt-sync',
      loginUrl: 'https://www.ghin.com',
      envKey: 'GHIN_USERNAME',
      fieldKey: 'username',
      fieldType: 'username',
      defaultAuthInjection: { type: 'none' },
    },
    {
      accountSlug: 'bdt-ghin',
      serviceName: 'ghin',
      accountLabel: 'bdt-sync',
      loginUrl: 'https://www.ghin.com',
      envKey: 'GHIN_PASSWORD',
      fieldKey: 'password',
      fieldType: 'password',
      defaultAuthInjection: { type: 'none' },
    },
  ],
  startCmd: ['node', 'scripts/start.mjs'],
});

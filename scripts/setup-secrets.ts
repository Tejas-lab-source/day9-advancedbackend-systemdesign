// Runs once, before anything else (the "setup" container).
// Creates random secrets in a private Docker volume, so none of them is ever in git.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.env.SECRETS_DIR ?? '/secrets';
mkdirSync(dir, { recursive: true });

const secrets = {
  // "whsec_" + base64 is the format of the Standard Webhooks specification
  webhook_secret: 'whsec_' + randomBytes(32).toString('base64'),
  db_password: randomBytes(24).toString('hex'),
};

for (const [name, value] of Object.entries(secrets)) {
  const file = join(dir, name);
  // Keep existing secrets: the database remembers the password from its first start
  if (existsSync(file)) {
    console.log(`[WEBHOOKS] SETUP    ${name}: already exists, kept`);
    continue;
  }
  writeFileSync(file, value, { mode: 0o444 }); // other containers read it as a non-root user
  console.log(`[WEBHOOKS] SETUP    ${name}: new random value created (not printed)`);
}

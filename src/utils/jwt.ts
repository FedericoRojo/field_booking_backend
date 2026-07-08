import crypto from 'crypto';
import jsonwebtoken from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

function getPrivateKey(): string {
  const rootPath = path.join(process.cwd(), 'id_rsa_priv.pem');
  const etcSecretsPath = '/etc/secrets/id_rsa_priv.pem';
  const localKeysPath = path.join(__dirname, "..", "../keys/id_rsa_priv.pem");

  if (fs.existsSync(rootPath)) {
    return fs.readFileSync(rootPath, 'utf8');
  }
  if (fs.existsSync(etcSecretsPath)) {
    return fs.readFileSync(etcSecretsPath, 'utf8');
  }
  return fs.readFileSync(localKeysPath, 'utf8');
}

const PRIV_KEY = getPrivateKey();

function normalizeTenant(input: string): string {
  return input.trim().toLowerCase().replace(/-/g, '_');
}


export async function validPassword(password: string, hash: string, salt: string) {
  var hashVerify = crypto
    .pbkdf2Sync(password, salt, 10000, 64, "sha512")
    .toString("hex");
  return hash === hashVerify;
}

export async function genPassword(password: string) {
  var salt = crypto.randomBytes(32).toString("hex");
  var genHash = crypto
    .pbkdf2Sync(password, salt, 10000, 64, "sha512")
    .toString("hex");
  return {
    salt: salt,
    hash: genHash,
  };
}

export function generateJWT(payload: { id: number; tenant: string }) {
  const expiresIn = "1d";

  const tenant = normalizeTenant(payload.tenant || '');
  if (!tenant) {
    throw new Error('Missing tenant while generating JWT');
  }

  const jwtPayload = {
    sub: payload.id,
    tenant,
  };

  const signedToken = jsonwebtoken.sign(jwtPayload, PRIV_KEY, {
    expiresIn: expiresIn,
    algorithm: "RS256",
  });

  return {
    token: "Bearer " + signedToken,
    expires: expiresIn,
  };
}

export function generateResetToken(userId: number, email: string, passwordHash: string) {
  const expiresIn = "15m";
  
  const jwtPayload = {
    sub: userId,
    email,
    purpose: 'password_reset',
  };

  const secret = crypto.createHash('sha256').update(PRIV_KEY + passwordHash).digest('hex');

  const signedToken = jsonwebtoken.sign(jwtPayload, secret, {
    expiresIn: expiresIn,
    algorithm: "HS256",
  });

  return signedToken;
}

export function verifyResetToken(token: string, passwordHash: string): any {
  const secret = crypto.createHash('sha256').update(PRIV_KEY + passwordHash).digest('hex');
  try {
    return jsonwebtoken.verify(token, secret, { algorithms: ["HS256"] });
  } catch (err) {
    return null;
  }
}

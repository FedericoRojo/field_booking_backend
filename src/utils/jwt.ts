import crypto from 'crypto';
import jsonwebtoken from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

const pathToKey = path.join(__dirname, "..", "../keys/id_rsa_priv.pem");
const PRIV_KEY = fs.readFileSync(pathToKey, "utf8");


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

export function generateJWT(payload: {id: number}) {
  const expiresIn = "1d";

  const jwtPayload = {
    sub: payload.id,
    iat: Date.now(),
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

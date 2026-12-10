const crypto = require('crypto');
const pool = require('../db');

// Short-lived single-use challenges keyed by `${purpose}:${userId}`
const challenges = new Map();
const CHALLENGE_TTL_MS = 2 * 60 * 1000;

const b64uToBuf = (str) => {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    return Buffer.from(String(str).replace(/-/g, '+').replace(/_/g, '/') + pad, 'base64');
};

const bufToB64u = (buf) =>
    Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Minimal CBOR decoder covering WebAuthn attestationObject & COSE keys
const decodeCbor = (buf, offset = 0) => {
    const b = buf[offset];
    const major = b >> 5;
    const info = b & 0x1f;
    let pos = offset + 1;

    const readLen = () => {
        if (info < 24) return info;
        if (info === 24) { pos += 1; return buf[pos - 1]; }
        if (info === 25) { pos += 2; return buf.readUInt16BE(pos - 2); }
        if (info === 26) { pos += 4; return buf.readUInt32BE(pos - 4); }
        throw new Error('Unsupported CBOR length');
    };

    if (major === 0) return [readLen(), pos];
    if (major === 1) return [-1 - readLen(), pos];
    if (major === 2) {
        const len = readLen();
        return [buf.subarray(pos, pos + len), pos + len];
    }
    if (major === 3) {
        const len = readLen();
        return [buf.subarray(pos, pos + len).toString('utf8'), pos + len];
    }
    if (major === 4) {
        const len = readLen();
        const arr = [];
        for (let i = 0; i < len; i++) {
            const [val, next] = decodeCbor(buf, pos);
            arr.push(val);
            pos = next;
        }
        return [arr, pos];
    }
    if (major === 5) {
        const len = readLen();
        const obj = {};
        for (let i = 0; i < len; i++) {
            const [k, p1] = decodeCbor(buf, pos);
            const [v, p2] = decodeCbor(buf, p1);
            obj[k] = v;
            pos = p2;
        }
        return [obj, pos];
    }
    if (major === 7) {
        if (info === 20) return [false, pos];
        if (info === 21) return [true, pos];
        if (info === 22) return [null, pos];
    }
    throw new Error(`Unsupported CBOR major type ${major}`);
};

// Convert COSE EC2 (P-256 / ES256) or RSA (RS256) key to PEM SPKI
const coseToPem = (cose) => {
    const kty = cose[1];
    if (kty === 2) {
        // EC2 P-256
        const x = Buffer.from(cose[-2]);
        const y = Buffer.from(cose[-3]);
        if (x.length !== 32 || y.length !== 32) throw new Error('Invalid EC2 coordinate length');
        const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y]);
        // ASN.1 SPKI header for P-256 (id-ecPublicKey + prime256v1)
        const spkiHeader = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d030107034200', 'hex');
        const der = Buffer.concat([spkiHeader, uncompressed]);
        return `-----BEGIN PUBLIC KEY-----\n${der.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END PUBLIC KEY-----`;
    }
    if (kty === 3) {
        // RSA
        const n = Buffer.from(cose[-1]);
        const e = Buffer.from(cose[-2]);
        const jwk = { kty: 'RSA', n: bufToB64u(n), e: bufToB64u(e) };
        return crypto.createPublicKey({ key: jwk, format: 'jwk' }).export({ type: 'spki', format: 'pem' });
    }
    throw new Error(`Unsupported COSE key type ${kty}`);
};

const encodeLength = (len) => {
    if (len < 128) return Buffer.from([len]);
    const bytes = [];
    let l = len;
    while (l > 0) { bytes.unshift(l & 0xff); l >>= 8; }
    return Buffer.from([0x80 | bytes.length, ...bytes]);
};

// Ensure DB schema supports WebAuthn credentials and biometric_status
const ensureTables = async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS webauthn_credentials (
            id INT NOT NULL AUTO_INCREMENT,
            user_id INT NOT NULL,
            credential_id VARCHAR(512) NOT NULL,
            public_key_pem TEXT NOT NULL,
            alg INT NOT NULL DEFAULT -7,
            sign_count INT NOT NULL DEFAULT 0,
            created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
            last_used_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY (id),
            UNIQUE KEY uq_user_cred (user_id, credential_id(255)),
            KEY idx_user_id (user_id),
            CONSTRAINT fk_webauthn_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);
    const [cols] = await pool.query("SHOW COLUMNS FROM users LIKE 'biometric_status'");
    if (cols.length === 0) {
        await pool.query("ALTER TABLE users ADD COLUMN biometric_status VARCHAR(24) NOT NULL DEFAULT 'unknown'");
    }
};

const issueChallenge = (purpose, userId) => {
    if (challenges.size > 5000) {
        const now = Date.now();
        for (const [k, v] of challenges) if (now - v.at > CHALLENGE_TTL_MS) challenges.delete(k);
    }
    const challenge = bufToB64u(crypto.randomBytes(32));
    challenges.set(`${purpose}:${userId}`, { challenge, at: Date.now() });
    return challenge;
};

const consumeChallenge = (purpose, userId, received) => {
    const key = `${purpose}:${userId}`;
    const entry = challenges.get(key);
    challenges.delete(key);
    if (!entry || Date.now() - entry.at > CHALLENGE_TTL_MS) return false;
    return entry.challenge === received;
};

const getRpId = (req) => {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(':')[0].toLowerCase();
    return host || 'localhost';
};

const verifyOrigin = (origin, req) => {
    if (!origin) return false;
    try {
        const u = new URL(origin);
        const rpId = getRpId(req);
        return u.hostname.toLowerCase() === rpId || (rpId === 'localhost' && u.hostname === '127.0.0.1');
    } catch (e) {
        return false;
    }
};

const verifyRegistration = async ({ userId, credential, req }) => {
    const { id, rawId, response } = credential || {};
    if (!id || !response || !response.clientDataJSON || !response.attestationObject) {
        throw new Error('Incomplete passkey registration payload');
    }

    const clientData = JSON.parse(b64uToBuf(response.clientDataJSON).toString('utf8'));
    if (clientData.type !== 'webauthn.create') throw new Error('Invalid WebAuthn ceremony type');
    if (!consumeChallenge('register', userId, clientData.challenge)) throw new Error('Registration challenge expired or invalid');
    if (!verifyOrigin(clientData.origin, req)) throw new Error('Origin mismatch');

    const [att] = decodeCbor(b64uToBuf(response.attestationObject));
    const authData = Buffer.from(att.authData);
    if (authData.length < 55) throw new Error('Invalid authenticator data');

    const rpIdHash = authData.subarray(0, 32);
    const expectedRpHash = crypto.createHash('sha256').update(getRpId(req)).digest();
    if (!rpIdHash.equals(expectedRpHash)) throw new Error('RP ID hash mismatch');

    const flags = authData[32];
    const userPresent = (flags & 0x01) !== 0;
    const attestedData = (flags & 0x40) !== 0;
    if (!userPresent || !attestedData) throw new Error('Authenticator did not provide attested credential');

    const signCount = authData.readUInt32BE(33);
    const credIdLen = authData.readUInt16BE(53);
    const credIdBuf = authData.subarray(55, 55 + credIdLen);
    const credIdB64u = bufToB64u(credIdBuf);
    const [cose] = decodeCbor(authData.subarray(55 + credIdLen));
    const publicKeyPem = coseToPem(cose);
    const alg = Number(cose[3] || -7);

    await pool.query(
        `INSERT INTO webauthn_credentials (user_id, credential_id, public_key_pem, alg, sign_count)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE public_key_pem = VALUES(public_key_pem), alg = VALUES(alg), sign_count = VALUES(sign_count)`,
        [userId, credIdB64u || rawId || id, publicKeyPem, alg, signCount]
    );
    await pool.query("UPDATE users SET biometric_status = 'registered' WHERE id = ?", [userId]);
    return { credentialId: credIdB64u };
};

const verifyAssertion = async ({ userId, assertion, req }) => {
    const { id, response } = assertion || {};
    if (!id || !response || !response.clientDataJSON || !response.authenticatorData || !response.signature) {
        throw new Error('Biometric verification payload is missing');
    }

    const clientDataBuf = b64uToBuf(response.clientDataJSON);
    const clientData = JSON.parse(clientDataBuf.toString('utf8'));
    if (clientData.type !== 'webauthn.get') throw new Error('Invalid WebAuthn assertion type');
    if (!consumeChallenge('assert', userId, clientData.challenge)) throw new Error('Biometric challenge expired. Try again.');
    if (!verifyOrigin(clientData.origin, req)) throw new Error('Origin mismatch');

    const [rows] = await pool.query(
        'SELECT id, public_key_pem, sign_count FROM webauthn_credentials WHERE user_id = ? AND credential_id = ?',
        [userId, id]
    );
    if (rows.length === 0) throw new Error('Passkey not registered for this account');
    const cred = rows[0];

    const authData = b64uToBuf(response.authenticatorData);
    if (authData.length < 37) throw new Error('Invalid authenticator data');

    const rpIdHash = authData.subarray(0, 32);
    const expectedRpHash = crypto.createHash('sha256').update(getRpId(req)).digest();
    if (!rpIdHash.equals(expectedRpHash)) throw new Error('RP ID hash mismatch');

    const flags = authData[32];
    if ((flags & 0x01) === 0 || (flags & 0x04) === 0) {
        throw new Error('Device user verification (fingerprint / FaceID / PIN) is required');
    }

    const newCount = authData.readUInt32BE(33);
    if (cred.sign_count > 0 && newCount > 0 && newCount <= cred.sign_count) {
        throw new Error('Passkey counter check failed');
    }

    const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signedData = Buffer.concat([authData, clientDataHash]);
    const sigBuf = b64uToBuf(response.signature);

    const ok = crypto.createVerify('SHA256').update(signedData).verify(cred.public_key_pem, sigBuf);
    if (!ok) throw new Error('Biometric signature invalid');

    await pool.query('UPDATE webauthn_credentials SET sign_count = ?, last_used_at = NOW() WHERE id = ?', [newCount, cred.id]);
    return true;
};

module.exports = {
    ensureTables,
    issueChallenge,
    getRpId,
    verifyRegistration,
    verifyAssertion,
    bufToB64u,
    b64uToBuf,
    encodeLength
};

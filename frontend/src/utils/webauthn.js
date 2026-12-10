const b64uToBytes = (str) => {
    const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
};

const bytesToB64u = (buf) => {
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const isPlatformBiometricAvailable = async () => {
    try {
        if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
        if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') return false;
        return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch (e) {
        return false;
    }
};

export const registerPlatformPasskey = async () => {
    const optRes = await fetch('/api/auth/webauthn/register-options', { method: 'POST' });
    const opts = await optRes.json();
    if (!optRes.ok) throw new Error(opts.error || 'Could not start passkey setup');

    const credential = await navigator.credentials.create({
        publicKey: {
            ...opts,
            challenge: b64uToBytes(opts.challenge),
            user: { ...opts.user, id: b64uToBytes(opts.user.id) },
            excludeCredentials: (opts.excludeCredentials || []).map((c) => ({ ...c, id: b64uToBytes(c.id) }))
        }
    });
    if (!credential) throw new Error('Passkey creation cancelled');

    const verifyRes = await fetch('/api/auth/webauthn/register-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            id: credential.id,
            rawId: bytesToB64u(credential.rawId),
            type: credential.type,
            response: {
                clientDataJSON: bytesToB64u(credential.response.clientDataJSON),
                attestationObject: bytesToB64u(credential.response.attestationObject)
            }
        })
    });
    const verifyData = await verifyRes.json();
    if (!verifyRes.ok) throw new Error(verifyData.error || 'Passkey verification failed');
    return verifyData;
};

export const getPasskeyAssertionIfRequired = async () => {
    const optRes = await fetch('/api/auth/webauthn/assert-options', { method: 'POST' });
    const opts = await optRes.json();
    if (!optRes.ok) throw new Error(opts.error || 'Could not prepare biometric check');
    if (!opts.required) return null;

    const assertion = await navigator.credentials.get({
        publicKey: {
            challenge: b64uToBytes(opts.challenge),
            rpId: opts.rpId,
            timeout: opts.timeout || 60000,
            userVerification: 'required',
            allowCredentials: (opts.allowCredentials || []).map((c) => ({ ...c, id: b64uToBytes(c.id) }))
        }
    });
    if (!assertion) throw new Error('Biometric verification cancelled');

    return {
        id: assertion.id,
        rawId: bytesToB64u(assertion.rawId),
        type: assertion.type,
        response: {
            clientDataJSON: bytesToB64u(assertion.response.clientDataJSON),
            authenticatorData: bytesToB64u(assertion.response.authenticatorData),
            signature: bytesToB64u(assertion.response.signature),
            userHandle: assertion.response.userHandle ? bytesToB64u(assertion.response.userHandle) : null
        }
    };
};

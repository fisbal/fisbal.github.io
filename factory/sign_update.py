"""Signs an app's update.json with the app's own private key (apps.json "signSecret").

An installed app downloads its new version by itself. For an app with a private key, HTTPS alone is not enough: the
copy on Windows and Mac also checks this signature against the public key it carries (update-key.pem in the app's
folder), then the fingerprint of the downloaded file. Android checks its own signature on the APK.
The result is verified against that public key before anything is published: a wrong key must stop the release,
not lock every installed copy out of its next update."""
import base64, hashlib, os, subprocess, sys, tempfile

FILES = ("apk", "exe", "dmg")


def payload(info):
    """The exact bytes that are signed; factory/electron/updater.js builds the same."""
    return "\n".join(["martinb-update-1", info["id"], str(info["build"]), info["version"]] + [info[k + "Sha256"] for k in FILES]).encode()


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def sign(info, paths, secret, public_key):
    """paths: {"apk": file, "exe": file, "dmg": file}; secret: "password:base64 of the PKCS12 file". Adds the fingerprints and "sig"."""
    pw, _, key = secret.strip().partition(":")
    if not key:
        sys.exit(f"{info['id']}: the signing key is missing, update.json cannot be signed")
    for k in FILES:
        info[k + "Sha256"] = sha256(paths[k])
    env = dict(os.environ, SIGN_PW=pw)
    with tempfile.TemporaryDirectory() as d:  # private to this user, erased at once
        p12, pem, msg, sig = (os.path.join(d, n) for n in ("k.p12", "k.pem", "msg", "sig"))
        with open(p12, "wb") as f:
            f.write(base64.b64decode(key))
        with open(msg, "wb") as f:
            f.write(payload(info))
        subprocess.run(["openssl", "pkcs12", "-in", p12, "-nocerts", "-nodes", "-passin", "env:SIGN_PW", "-out", pem], check=True, env=env, stderr=subprocess.DEVNULL)
        subprocess.run(["openssl", "dgst", "-sha256", "-sign", pem, "-out", sig, msg], check=True)
        if subprocess.run(["openssl", "dgst", "-sha256", "-verify", public_key, "-signature", sig, msg], stdout=subprocess.DEVNULL).returncode:
            sys.exit(f"{info['id']}: the signature does not match {public_key}; nothing published")
        with open(sig, "rb") as f:
            info["sig"] = base64.b64encode(f.read()).decode()
    return info


if __name__ == "__main__":  # sign_update.py update.json public.pem apk=… exe=… dmg=…   (key in $SIGN_KEY)
    import json
    with open(sys.argv[1]) as f:
        data = json.load(f)
    sign(data, dict(a.split("=", 1) for a in sys.argv[3:]), os.environ.get("SIGN_KEY", ""), sys.argv[2])
    with open(sys.argv[1], "w") as f:
        json.dump(data, f, indent=1)

"""Signs a finished APK with the private family key (repository secret FAMILY_KEY).

The first family key is public, so anybody could build an update that phones accept. Android 9 and later let an app
change its key: the old key vouches for the new one (a "lineage", made again at each build from both keys). The app then installs over the old version and keeps its data, and from there the phone takes only the new key.
Android 7 and 8 don't know lineages: for them the old key stays, inside the same APK.

  python3 factory/sign_apk.py <in.apk> <out.apk>     FAMILY_KEY = "password:base64 of the PKCS12 file", alias "family"

factory/android/keys/family.sha256 holds the fingerprint of the private key's certificate (not a secret): any other key stops
the build, because phones that have the right one would refuse the app.
"""
import base64, glob, hashlib, os, re, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
KEYS = os.path.join(HERE, "android", "keys")


def tool():
    home = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or ""
    found = sorted(glob.glob(os.path.join(home, "build-tools", "*", "apksigner")), key=lambda p: [int(x) for x in re.findall(r"\d+", p.split(os.sep)[-2])])
    return os.environ.get("APKSIGNER") or (found[-1] if found else "apksigner")


def old_password():
    return re.search(r'"mbStorePass",\s*"([^"]+)"', open(os.path.join(HERE, "android", "app", "build.gradle.kts")).read()).group(1)


def digests(apk, sdk):
    out = subprocess.run([tool(), "verify", "--print-certs", "--min-sdk-version", str(sdk), "--max-sdk-version", str(sdk), apk], capture_output=True, text=True, check=True).stdout
    return re.findall(r"certificate SHA-256 digest: ([0-9a-f]{64})", out)


def sign(src, dst, secret, expected=None):
    pw, _, key = secret.strip().partition(":")
    if not key:
        # never fall back to the old key alone: phones that already have the new one would refuse every update
        sys.exit("The repository secret FAMILY_KEY is missing: this APK can't be signed.")
    env = dict(os.environ, NEW_PW=pw, OLD_PW=old_password())
    with tempfile.TemporaryDirectory() as d:
        p12 = os.path.join(d, "k.p12")
        with open(p12, "wb") as f:
            f.write(base64.b64decode(key))
        lineage = os.path.join(d, "lineage")
        subprocess.run([tool(), "rotate", "--out", lineage, "--old-signer", "--ks", os.path.join(KEYS, "martinb.jks"), "--ks-key-alias", "martinb", "--ks-pass", "env:OLD_PW",
                        "--new-signer", "--ks", p12, "--ks-key-alias", "family", "--ks-pass", "env:NEW_PW"], check=True, env=env)
        subprocess.run([tool(), "sign", "--ks", os.path.join(KEYS, "martinb.jks"), "--ks-key-alias", "martinb", "--ks-pass", "env:OLD_PW", "--key-pass", "env:OLD_PW",
                        "--next-signer", "--ks", p12, "--ks-key-alias", "family", "--ks-pass", "env:NEW_PW", "--key-pass", "env:NEW_PW",
                        "--lineage", lineage, "--rotation-min-sdk-version", "28", "--out", dst, src], check=True, env=env)
        cert = subprocess.run(["keytool", "-exportcert", "-keystore", p12, "-storepass:env", "NEW_PW", "-alias", "family"], check=True, env=env, capture_output=True).stdout
    new = hashlib.sha256(cert).hexdigest()
    if new != (expected or open(os.path.join(KEYS, "family.sha256")).read().strip()):
        sys.exit("FAMILY_KEY is not the family's private key: phones would refuse this app.")
    if digests(dst, 34)[:1] != [new] or digests(dst, 26)[:1] == [new]:
        sys.exit("The signed APK does not carry the keys it should.")
    print("signed with the private family key", new[:16])


if __name__ == "__main__":
    sign(sys.argv[1], sys.argv[2], os.environ.get("FAMILY_KEY", ""))

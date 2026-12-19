"""Build Juggling Studio as an offline Android app, without Gradle.

The web build goes into the APK's assets and android/ wraps it in a WebView (see
android/src/com/jugglingstudio/MainActivity.java).

Steps: vite build -> launcher icons -> aapt2 compile/link (with the web build as assets)
-> javac -> d8 -> zipalign -> apksigner.

    python scripts/build_apk.py                      # build android/build/juggling_studio.apk
    python scripts/build_apk.py --skip-web           # reuse the last web build
    python scripts/build_apk.py --install SERIAL...  # ...and install + launch on those phones

Requirements:
- Python 3 + Pillow (`pip install pillow`)
- JDK 11+ (`JAVA_HOME` or `javac` on PATH)
- Android SDK (`ANDROID_SDK_ROOT` or `ANDROID_HOME`) with build-tools and platform android-34
- `adb` on PATH (or `ADB` env var) if using `--install`

Optional local overrides (for machine-specific tool paths) can be placed in the gitignored
file `local_assets/build_apk.json` with keys `sdk`, `jdk`, `build_tools`, `adb`, `logo`.

The signing key is created on first build in android/keystore/ (gitignored). Keep it: an
update signed with a different key cannot install over an existing build without uninstalling.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "android"
OUT = APP / "build"

KEYSTORE = APP / "keystore" / "juggling_studio.jks"
KS_PASS = "jugglingstudio"  # local self-signed key, for sideloading only
PACKAGE = "com.jugglingstudio"
MIN_SDK = "29"  # Android 10: saving to Downloads through MediaStore
TARGET_SDK = "34"


def _load_local_overrides() -> dict[str, str]:
    override_path = ROOT / "local_assets" / "build_apk.json"
    if override_path.exists():
        return json.loads(override_path.read_text(encoding="utf-8"))
    return {}


OVERRIDES = _load_local_overrides()


def _resolve_web_build() -> Path:
    cf_assets = ROOT / ".cloudflare" / "output" / "v1" / "workers" / "default" / "assets"
    if (cf_assets / "index.html").exists():
        return cf_assets
    return ROOT / "dist"


def _resolve_logo() -> Path:
    candidates = [
        Path(OVERRIDES["logo"]) if "logo" in OVERRIDES else None,
        ROOT / "branding" / "juggling_studio_logo.png",
        ROOT / "public" / "favicon.png",
    ]
    for candidate in candidates:
        if candidate and candidate.exists():
            return candidate
    sys.exit("No app icon found (expected branding/juggling_studio_logo.png or public/favicon.png)")


def _resolve_sdk() -> Path:
    raw = OVERRIDES.get("sdk") or os.environ.get("ANDROID_SDK_ROOT") or os.environ.get("ANDROID_HOME")
    if raw:
        return Path(raw)
    for guess in (
        Path(os.environ.get("LOCALAPPDATA", "")) / "Android" / "Sdk",
        Path.home() / "Android" / "Sdk",
        Path.home() / "Library" / "Android" / "sdk",
    ):
        if guess.exists():
            return guess
    sys.exit("Android SDK not found. Set ANDROID_SDK_ROOT or ANDROID_HOME (or local_assets/build_apk.json).")


def _resolve_build_tools(sdk: Path) -> Path:
    if "build_tools" in OVERRIDES:
        return Path(OVERRIDES["build_tools"])
    bt_root = sdk / "build-tools"
    if bt_root.exists():
        versions = sorted((p for p in bt_root.iterdir() if p.is_dir()), reverse=True)
        if versions:
            return versions[0]
    sys.exit(f"No Android SDK build-tools found under {bt_root}")


def _resolve_jdk() -> Path:
    raw = OVERRIDES.get("jdk") or os.environ.get("JAVA_HOME")
    if raw:
        return Path(raw)
    javac = shutil.which("javac")
    if javac:
        return Path(javac).resolve().parent.parent
    sys.exit("JDK not found. Set JAVA_HOME or ensure javac is on PATH (or local_assets/build_apk.json).")


def _resolve_adb(sdk: Path) -> Path:
    raw = OVERRIDES.get("adb") or os.environ.get("ADB")
    if raw:
        return Path(raw)
    on_path = shutil.which("adb")
    if on_path:
        return Path(on_path)
    for name in ("adb.exe", "adb"):
        candidate = sdk / "platform-tools" / name
        if candidate.exists():
            return candidate
    sys.exit("adb not found. Add Android platform-tools to PATH or set the ADB environment variable.")


def run(*cmd, **kw):
    cmd = [str(c) for c in cmd]
    print("  $", " ".join([Path(cmd[0]).name, *cmd[1:]])[:160])
    subprocess.run(cmd, check=True, **kw)


def sdk_tool(build_tools: Path, name: str) -> Path:
    for ext in (".exe", ".bat", ""):
        p = build_tools / f"{name}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(f"{name} not found in {build_tools}")


def jdk_tool(jdk: Path, name: str) -> Path:
    for ext in (".exe", ""):
        p = jdk / "bin" / f"{name}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(f"{name} not found in {jdk / 'bin'}")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()


def make_icons(res: Path, logo_path: Path) -> None:
    """Launcher icons from the logo, on white so it shows on any launcher background."""
    logo = Image.open(logo_path).convert("RGBA")
    square = Image.new("RGBA", logo.size, "white")
    square.alpha_composite(logo)
    for density, px in (("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)):
        dst = res / f"mipmap-{density}" / "ic_launcher.png"
        dst.parent.mkdir(parents=True, exist_ok=True)
        square.resize((px, px), Image.LANCZOS).save(dst)


def ensure_keystore(jdk: Path) -> None:
    if KEYSTORE.exists():
        return
    KEYSTORE.parent.mkdir(parents=True, exist_ok=True)
    run(jdk_tool(jdk, "keytool"), "-genkeypair", "-keystore", KEYSTORE, "-alias", "jugglingstudio",
        "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000",
        "-storepass", KS_PASS, "-keypass", KS_PASS, "-dname", "CN=Juggling Studio sideload")


def build(skip_web: bool) -> Path:
    sdk = _resolve_sdk()
    build_tools = _resolve_build_tools(sdk)
    android_jar = sdk / "platforms" / f"android-{TARGET_SDK}" / "android.jar"
    if not android_jar.exists():
        sys.exit(f"Android platform jar not found at {android_jar}")
    jdk = _resolve_jdk()
    # d8 and apksigner find Java through JAVA_HOME and PATH.
    os.environ["JAVA_HOME"] = str(jdk)
    os.environ["PATH"] = f"{jdk / 'bin'}{os.pathsep}{os.environ['PATH']}"

    if not skip_web:
        print("Building the web app")
        run("node", ROOT / "node_modules" / "vite" / "bin" / "vite.js", "build", cwd=ROOT)
    web_build = _resolve_web_build()
    if not (web_build / "index.html").exists():
        sys.exit(f"No web build found in {web_build}")

    # Empty the output directory in place so synced folders do not lock on directory removal.
    OUT.mkdir(parents=True, exist_ok=True)
    for child in OUT.iterdir():
        shutil.rmtree(child, ignore_errors=True) if child.is_dir() else child.unlink(missing_ok=True)

    print("Staging the web build")
    assets = OUT / "assets"
    shutil.copytree(web_build, assets / "web")
    shutil.copy2(APP / "android-bridge.js", assets / "web" / "android-bridge.js")

    print("Compiling resources")
    gen_res = OUT / "gen_res"
    make_icons(gen_res, _resolve_logo())
    (OUT / "flat").mkdir()
    for res_dir in (APP / "res", gen_res):
        run(sdk_tool(build_tools, "aapt2"), "compile", "--dir", res_dir, "-o", OUT / "flat" / f"{res_dir.name}.zip")

    # The app's version, as its stats panel shows it: commit count and commit.
    version_code = git("rev-list", "--count", "HEAD")
    version_name = f"0.{version_code} {git('rev-parse', '--short', 'HEAD')}"
    if git("status", "--porcelain", "--untracked-files=no"):
        version_name += "+"
    print(f"  version {version_name} (code {version_code})")

    print("Linking")
    (OUT / "gen").mkdir()
    unsigned = OUT / "unsigned.apk"
    # Audio and pre-compressed files gain nothing from zip compression; stored, they read faster.
    run(sdk_tool(build_tools, "aapt2"), "link", "-I", android_jar, "--manifest", APP / "AndroidManifest.xml",
        "--min-sdk-version", MIN_SDK, "--target-sdk-version", TARGET_SDK,
        "--version-code", version_code, "--version-name", version_name,
        "--java", OUT / "gen", "-A", assets, "-0", "gz", "-0", "wav", "-0", "png", "-0", "jpg",
        "-o", unsigned, OUT / "flat" / "res.zip", OUT / "flat" / "gen_res.zip")

    print("Compiling Java")
    sources = [str(p) for p in (APP / "src").rglob("*.java")] + [str(p) for p in (OUT / "gen").rglob("*.java")]
    (OUT / "classes").mkdir()
    run(jdk_tool(jdk, "javac"), "-encoding", "UTF-8", "--release", "11", "-nowarn",
        "-classpath", android_jar, "-d", OUT / "classes", *sources)

    print("Dexing")
    (OUT / "dex").mkdir()
    classes = [str(p) for p in (OUT / "classes").rglob("*.class")]
    run(sdk_tool(build_tools, "d8"), "--release", "--min-api", MIN_SDK, "--lib", android_jar,
        "--output", OUT / "dex", *classes)
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as z:
        for dex in sorted((OUT / "dex").glob("classes*.dex")):
            z.write(dex, dex.name)

    print("Aligning and signing")
    aligned = OUT / "aligned.apk"
    run(sdk_tool(build_tools, "zipalign"), "-f", "-p", "4", unsigned, aligned)
    ensure_keystore(jdk)
    final = OUT / "juggling_studio.apk"
    run(sdk_tool(build_tools, "apksigner"), "sign", "--ks", KEYSTORE, "--ks-pass", f"pass:{KS_PASS}",
        "--out", final, aligned)
    print(f"\nBuilt {final.relative_to(ROOT)} ({final.stat().st_size / 1e6:.1f} MB), version {version_name}")
    return final


def install(apk: Path, serials: list[str]) -> None:
    adb = _resolve_adb(_resolve_sdk())
    for serial in serials:
        print(f"Installing on {serial}")
        run(adb, "-s", serial, "install", "-r", apk)
        run(adb, "-s", serial, "shell", "am", "start", "-n", f"{PACKAGE}/.MainActivity")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--skip-web", action="store_true", help="reuse the last web build")
    parser.add_argument("--install", nargs="+", metavar="SERIAL", help="adb serials to install on")
    args = parser.parse_args()
    apk = build(args.skip_web)
    if args.install:
        install(apk, args.install)
    return 0


if __name__ == "__main__":
    sys.exit(main())

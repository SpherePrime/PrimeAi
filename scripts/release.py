import hashlib
import json
import os
import subprocess
import tomllib
from pathlib import Path
from zipfile import ZipFile


def build(target, plugin, permissions):
    artifact = Path(f"{plugin['id']}-{plugin['version']}-{target}.astraplugin")
    env = {**os.environ, "PRIMEAI_TARGET": target}
    digests = set()
    for _ in range(2):
        subprocess.run(["astra-plugin", "build", ".", "--target", target, "--reproducible"], env=env, check=True)
        digests.add(hashlib.sha256(artifact.read_bytes()).digest())
    if len(digests) != 1:
        raise ValueError(f"Not reproducible: {artifact}")
    subprocess.run(["astra-plugin", "verify", str(artifact)], check=True)
    with ZipFile(artifact) as bundle:
        manifest = json.loads(bundle.read("MANIFEST.json"))
        if manifest["permissions"] != permissions or "speak" not in permissions:
            raise ValueError(f"Incorrect permissions in {artifact}")
        if bundle.read("dist/THIRD_PARTY_NOTICES.txt") != Path("THIRD_PARTY_NOTICES.txt").read_bytes():
            raise ValueError(f"Incorrect notices in {artifact}")
        helper = "dist/primeai-live.exe"
        if target == "windows-x64":
            if bundle.read(helper) != Path("native/live-helper/target/release/primeai-live.exe").read_bytes():
                raise ValueError(f"Incorrect Live helper in {artifact}")
        elif helper in bundle.namelist():
            raise ValueError(f"Unexpected Live helper in {artifact}")


def main():
    manifest = tomllib.loads(Path("plugin.toml").read_text(encoding="utf-8"))
    plugin = manifest["plugin"]
    if os.environ.get("GITHUB_ACTIONS") == "true" and os.environ.get("GITHUB_REF_NAME") != f"v{plugin['version']}":
        raise ValueError("Release tag does not match plugin version")
    subprocess.run(["astra-plugin", "check", "--strict", "."], check=True)
    for target in ("linux-x64", "macos-arm64", "windows-x64"):
        build(target, plugin, manifest["permissions"])


if __name__ == "__main__":
    main()

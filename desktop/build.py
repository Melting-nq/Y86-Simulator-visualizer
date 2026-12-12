"""Build release archives from pinned vendor bundles, with an explicit app manifest."""
import argparse
import hashlib
from pathlib import Path, PurePosixPath
import platform
import shutil
import stat
import struct
import subprocess
import tarfile
import tempfile
from urllib.request import urlopen
import zipfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "3.0"
PYTHON_RELEASE = "20261208"
PYTHON_VERSION = "3.14.11"
ELECTRON = "45.7.0"
TARGETS = {
    "mac-arm64": ("aarch64-apple-darwin", "a69f847675d178c7569555ba9d5972eacbc35c537a9dae8cfe659aace7bff657"),
    "mac-x64": ("x86_64-apple-darwin", "7edb3fba65467e121e3f95e33312b2b22ec4d4e9fdcd8b97ecb4e3ef4f03c486"),
    "win-x64": ("x86_64-pc-windows-msvc", "aade01f9a22fdc7a96afed11132b89334676f0e5ce4f57554b3d4bff6080e6a2"),
}
ELECTRON_HASH = "911cf1d9f6f0af55971f53a3e316b5c22706eaba6c54095f976446932c3cfd82"
STATIC = ("app.js", "index.html", "icons.svg", "lesson.js", "loops.js", "style.css", "timeline.js")
COURSE_FILES = (
    "abs-asum-cmov", "abs-asum-jmp", "asum", "asumi", "asumr", "cjr", "j-cc",
    "poptest", "prog1", "prog2", "prog3", "prog4", "prog5", "prog6", "prog7", "prog8",
    "prog9", "prog10", "pushquestion", "pushtest", "ret-hazard",
)


def checked(path, url, digest):
    if not path.exists():
        with urlopen(url, timeout=60) as response, path.open("xb") as out:
            shutil.copyfileobj(response, out)
    with path.open("rb") as handle:
        h = hashlib.sha256()
        for chunk in iter(lambda: handle.read(2**20), b""):
            h.update(chunk)
    if h.hexdigest() != digest:
        raise SystemExit("校验失败，请移除下载缓存中的 " + path.name + " 后重试。")
    return path


def verified_path(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or not path.parts or "\\" in name or ":" in name:
        raise ValueError("Unexpected archive path")
    return path


def unpack_runtime(archive, destination):
    with tarfile.open(archive, "r:gz") as src:
        for item in src:
            path = verified_path(item.name)
            if path.parts[0] != "python" or not (item.isdir() or item.isfile() or item.issym()):
                raise ValueError("Unexpected runtime entry")
            if "__pycache__" in path.parts or path.suffix == ".pyc":
                continue
            out = destination.joinpath(*path.parts[1:])
            if out.is_symlink() or not out.parent.resolve().is_relative_to(destination.parent.resolve()):
                raise ValueError("Invalid archive link")
            out.parent.mkdir(parents=True, exist_ok=True)
            if item.isdir():
                out.mkdir(exist_ok=True)
            elif item.issym():
                verified_path(item.linkname)
                out.symlink_to(item.linkname)
            else:
                with src.extractfile(item) as stream, out.open("xb") as target:
                    shutil.copyfileobj(stream, target)
                out.chmod(0o755 if item.mode & 0o111 else 0o644)


def copy_application(destination):
    files = ["cpu.py", "LICENSE", "COURSE-NOTICE.md", "visualizer/examples/simple.yo"]
    files.extend("visualizer/" + name for name in ("collector.py", "examples.py", "server.py"))
    files.extend("visualizer/static/" + name for name in STATIC)
    files.extend("test/" + name + ".yo" for name in COURSE_FILES)
    for name in files:
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / name, target)
    shutil.copyfile(ROOT / "desktop/launch.py", destination / "launch.py")


def mac_icon(resources, temporary):
    original = temporary / "icon.png"
    subprocess.run(["swift", "-module-cache-path", str(temporary / "swift-modules"), "desktop/icon.swift", str(original)],
                   check=True, cwd=ROOT)
    chunks = []
    for kind, size in ((b"icp4", 16), (b"icp5", 32), (b"icp6", 64), (b"ic07", 128),
                       (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024)):
        scaled = temporary / f"icon-{size}.png"
        subprocess.run(["sips", "-z", str(size), str(size), str(original), "--out", str(scaled)],
                       check=True, stdout=subprocess.DEVNULL)
        data = scaled.read_bytes()
        chunks.append(kind + struct.pack(">I", len(data) + 8) + data)
    body = b"".join(chunks)
    (resources / "Y86Lab.icns").write_bytes(b"icns" + struct.pack(">I", len(body) + 8) + body)


def mac_build(target, runtime, output, temporary):
    if platform.system() != "Darwin":
        raise SystemExit("macOS 构建需要 macOS 和 Xcode Command Line Tools。")
    app = temporary / "Y86 Lab.app"
    resources = app / "Contents/Resources"
    macos = app / "Contents/MacOS"
    resources.mkdir(parents=True)
    macos.mkdir()
    shutil.copyfile(ROOT / "desktop/Info.plist", app / "Contents/Info.plist")
    copy_application(resources / "application")
    unpack_runtime(runtime, resources / "runtime")
    mac_icon(resources, temporary)
    arch = "arm64" if target.endswith("arm64") else "x86_64"
    subprocess.run(["swiftc", "-O", "-module-cache-path", str(temporary / "swift-modules"),
                    "-file-prefix-map", str(ROOT)+"=.", "-target", arch+"-apple-macos12.3", "desktop/main.swift",
                    "-o", str(macos / "Y86Lab")], check=True, cwd=ROOT)
    subprocess.run(["codesign", "--force", "--sign", "-", "--deep", str(app)], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
    archive = output / f"Y86-Lab-v{VERSION}-macOS-{arch}.zip"
    subprocess.run(["ditto", "-c", "-k", "--norsrc", "--noextattr", "--keepParent", str(app), str(archive)], check=True)
    return archive


def windows_icon():
    # An ICO can contain compressed PNG bytes. Use only the existing chip geometry.
    import zlib
    import struct as pack
    size = 64
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            inside = 4 <= x <= 59 and 4 <= y <= 59 and (
                14 <= x <= 49 or 14 <= y <= 49 or
                (x - (14 if x < 14 else 49)) ** 2 + (y - (14 if y < 14 else 49)) ** 2 <= 100)
            contour = 20 <= x <= 43 and 20 <= y <= 43 and (x <= 22 or x >= 41 or y <= 22 or y >= 41)
            pins = ((x in (27, 28, 35, 36) and (15 <= y <= 19 or 44 <= y <= 48)) or
                    (y in (27, 28, 35, 36) and (15 <= x <= 19 or 44 <= x <= 48)))
            pulse = (25 <= x <= 31 and y in (33, 34) or 31 <= x <= 34 and abs(x+y-64)<=1 or
                     34 <= x <= 38 and y in (29, 30))
            row.extend((255,255,255,255) if contour or pins or pulse else (0,47,167,255) if inside else (0,0,0,0))
        rows.append(row)
    def chunk(kind, data):
        return pack.pack(">I",len(data)) + kind + data + pack.pack(">I",zlib.crc32(kind+data))
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", pack.pack(">IIBBBBB",size,size,8,6,0,0,0))
    png += chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b"")
    return struct.pack("<HHHBBBBHHII",0,1,1,size,size,0,0,1,32,len(png),22) + png


def windows_build(runtime, electron, output):
    folder = output / "Y86-Lab-v3.0-Windows-x64"
    folder.mkdir()
    with zipfile.ZipFile(electron) as archive:
        for item in archive.infolist():
            name = verified_path(item.filename)
            if stat.S_ISLNK(item.external_attr >> 16):
                raise ValueError("Unexpected Electron link")
            archive.extract(item, folder)
    (folder / "electron.exe").rename(folder / "Y86Lab.exe")
    resources = folder / "resources"
    (resources / "default_app.asar").unlink(missing_ok=True)
    (resources / "app").mkdir()
    for name in ("main.cjs", "package.json"):
        shutil.copyfile(ROOT / "desktop" / name, resources / "app" / name)
    (resources / "app/icon.ico").write_bytes(windows_icon())
    copy_application(resources / "application")
    unpack_runtime(runtime, resources / "runtime")
    (folder / "打开说明.txt").write_text("解压整个目录，然后双击 Y86Lab.exe。\n", encoding="utf-8")
    path = output / (folder.name + ".zip")
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=5) as result:
        for file in sorted(folder.rglob("*")):
            if file.is_file():
                result.write(file, file.relative_to(output).as_posix())
    return path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("target", choices=TARGETS)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--cache", required=True, type=Path)
    args = parser.parse_args()
    output = args.out.resolve()
    output.mkdir(parents=True, exist_ok=True)
    cache = args.cache.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    platform_id, python_hash = TARGETS[args.target]
    name = f"cpython-{PYTHON_VERSION}%2B{PYTHON_RELEASE}-{platform_id}-install_only_stripped.tar.gz"
    runtime = checked(cache / (args.target+".tar.gz"),
        f"https://github.com/astral-sh/python-build-standalone/releases/download/{PYTHON_RELEASE}/{name}", python_hash)
    if args.target.startswith("mac-"):
        with tempfile.TemporaryDirectory() as temporary:
            archive = mac_build(args.target, runtime, output, Path(temporary))
    else:
        electron = checked(cache / "electron-win-x64.zip",
            f"https://github.com/electron/electron/releases/download/v{ELECTRON}/electron-v{ELECTRON}-win32-x64.zip", ELECTRON_HASH)
        archive = windows_build(runtime, electron, output)
    print(archive)


if __name__ == "__main__":
    main()

"""Build a reproducible Chrome Web Store upload ZIP."""

import argparse
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_STORED, ZipFile, ZipInfo


def package(output: Path) -> None:
    root = Path(__file__).resolve().parents[1]
    lane = os.environ.get("NAMEFI_EXTENSION_CHANNEL") or "prod"
    env = {**os.environ, "NAMEFI_EXTENSION_CHANNEL": lane}
    output.parent.mkdir(parents=True, exist_ok=True)

    with TemporaryDirectory(dir=output.parent.resolve()) as directory:
        build = Path(directory) / "dist"
        archive = Path(directory) / "extension.zip"
        subprocess.run(["bun", "run", "build", str(build)], cwd=root, env=env, check=True)
        with ZipFile(archive, "w", compression=ZIP_STORED) as zip_file:
            for path in sorted(build.rglob("*")):
                if path.is_file():
                    # Strip filesystem dates and permissions from the upload.
                    info = ZipInfo(path.relative_to(build).as_posix())
                    info.create_system = 3  # Unix file attributes
                    info.external_attr = 0o100644 << 16
                    zip_file.writestr(info, path.read_bytes())
        with ZipFile(archive) as zip_file:
            corrupt_entry = zip_file.testzip()
            if corrupt_entry:
                raise ValueError(f"Invalid ZIP entry: {corrupt_entry}")
        archive.replace(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Path to the output ZIP")
    package(parser.parse_args().output)

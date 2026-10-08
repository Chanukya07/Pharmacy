"""Build an offline source distribution; never include the live database."""

from pathlib import Path
import zipfile


ROOT = Path(__file__).resolve().parents[1]


def main():
    output = ROOT / "dist" / "Pharmacy-Desk-Offline.zip"
    output.parent.mkdir(exist_ok=True)
    files = [ROOT / name for name in (
        "app.py", "VERSION", "README.md", "COUNCIL_TODO.md", "start-pharmacy.sh", "start-pharmacy.bat",
        "scripts/launch.py",
    ) if (ROOT / name).exists()]
    files += sorted((ROOT / "static").glob("*"))
    files += sorted((ROOT / "seed").glob("*"))
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            if path.is_file():
                archive.write(path, "Pharmacy-Desk/" + path.relative_to(ROOT).as_posix())
    print(output)
    print(f"{len(files)} files. Includes imported catalog; live database and backups excluded.")


if __name__ == "__main__":
    main()
